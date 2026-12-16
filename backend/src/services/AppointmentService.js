import AppointmentRepository from '../repositories/AppointmentRepository.js';
import BranchRepository from '../repositories/BranchRepository.js';
import UserRepository from '../repositories/UserRepository.js';
import ServiceRepository from '../repositories/ServiceRepository.js';
import LuckyWheelRepository from '../repositories/LuckyWheelRepository.js';
import PromoCodeService from './PromoCodeService.js';
import * as SettingService from './settingService.js';
import inventoryService from './InventoryService.js';
import AuditService from './AuditService.js';
import { ApiError } from '../utils/ApiError.js';
import EmailService from './EmailService.js';
import NotificationService from './NotificationService.js';
import axios from 'axios';
import prisma from '../config/prismaClient.js';
import { BRAND_NAME, BAG_PRIZE_NAME } from '../config/brand.js'

const VALID_STATUSES = ['pending_approval', 'approved', 'rider_dispatched', 'picked_up', 'in_progress', 'out_for_delivery', 'delivered', 'archived'];

const isTaguigAddress = (addr) => {
  if (!addr) return false;
  const text = typeof addr === 'string' ? addr : [addr.line1, addr.line2].filter(Boolean).join(' ');
  return /taguig/i.test(text);
};

const computeDeliveryFee = (basketCount) =>
  basketCount > 0 ? 30 + 20 * (basketCount - 1) : 0;

const computeTripFee = (basketCount, intakeMethod, fulfillmentMethod) => {
  const trips = (intakeMethod === 'RIDER_PICKUP' ? 1 : 0) + (fulfillmentMethod === 'DELIVERY' ? 1 : 0);
  return basketCount > 0 && trips > 0 ? (15 + 10 * (basketCount - 1)) * trips : 0;
};

const toUserSnapshot = (u) => u ? { id: u.id, name: u.name, email: u.email, phone: u.phone, image: u.image } : null;

const APPROVE_WINDOW_HOURS = 24;

export const assertApprovable = (appointment) => {
  if (appointment.bookingSource === 'WALK_IN') return;
  const pickupAt = new Date(`${appointment.slotDate}T${appointment.slotTime}:00+08:00`);
  if (isNaN(pickupAt.getTime())) return;
  const unlockAt = pickupAt.getTime() - APPROVE_WINDOW_HOURS * 60 * 60 * 1000;
  if (Date.now() < unlockAt)
    throw new ApiError(400, 'This booking can only be approved within 24 hours of its pickup time');
};

const RESCHEDULE_SLOTS = ['08:00', '10:00', '12:00', '14:00', '16:00'];

class AppointmentService {

  async bookAppointment(userId, branchId, slotDate, slotTime, servicesInput, extraDetails = {}, promoCode = null, addOns = [], actor = null) {
    const branch = await BranchRepository.findById(branchId);
    if (!branch) throw new ApiError(404, 'Branch not found');
    if (!branch.available) throw new ApiError(400, 'Branch not available');

    const intakeMethod = extraDetails.intakeMethod || 'RIDER_PICKUP';
    const fulfillmentMethod = extraDetails.fulfillmentMethod || 'DELIVERY';
    if (!['RIDER_PICKUP', 'SELF_DROPOFF'].includes(intakeMethod))
      throw new ApiError(400, 'Invalid drop-off option');
    if (!['DELIVERY', 'SELF_PICKUP'].includes(fulfillmentMethod))
      throw new ApiError(400, 'Invalid pick-up option');

    if (intakeMethod === 'RIDER_PICKUP' && !isTaguigAddress(extraDetails.pickupAddress))
      throw new ApiError(400, 'Pickup address must be within Taguig City');
    if (fulfillmentMethod === 'DELIVERY' && intakeMethod === 'SELF_DROPOFF' && !extraDetails.deliveryAddress)
      throw new ApiError(400, 'Delivery address is required');
    if (fulfillmentMethod === 'DELIVERY' && extraDetails.deliveryAddress && !isTaguigAddress(extraDetails.deliveryAddress))
      throw new ApiError(400, 'Delivery address must be within Taguig City');

    const slotDateTime = new Date(`${slotDate}T${slotTime}`);
    if (isNaN(slotDateTime.getTime()))
      throw new ApiError(400, 'Invalid slot date or time format');

    const MAX_ADVANCE_DAYS = 7;
    const maxBookingDate = new Date();
    maxBookingDate.setDate(maxBookingDate.getDate() + MAX_ADVANCE_DAYS + 1);
    if (slotDate > maxBookingDate.toISOString().split('T')[0])
      throw new ApiError(400, `Bookings can only be made up to ${MAX_ADVANCE_DAYS} days in advance`);


    const deliveryFee = computeTripFee(servicesInput?.length || 0, intakeMethod, fulfillmentMethod);

    if (!servicesInput || servicesInput.length === 0)
      throw new ApiError(400, 'At least one service is required');
    if (servicesInput.length > 10)
      throw new ApiError(400, 'Maximum of 10 baskets (70 kg) per booking');

    const enrichedServices = [];
    let servicesTotal = 0;

    for (const item of servicesInput) {
      const { serviceId, kg } = item;
      if (!kg || kg < 1 || kg > 7)
        throw new ApiError(400, `KG must be between 1 and 7 (got ${kg})`);

      const service = await ServiceRepository.findById(serviceId);
      if (!service) throw new ApiError(400, `Service not found: ${serviceId}`);

      enrichedServices.push({
        serviceId: service.id,
        name: service.name,
        price: service.price,
        kg,
        actualKg: null,
      });

      servicesTotal += service.price;
    }

    addOns = addOns.map((a) => {
      const idx = a.basketIndex;
      if (idx === undefined || idx === null) return { ...a, basketIndex: null };
      if (!Number.isInteger(idx) || idx < 0 || idx >= servicesInput.length)
        throw new ApiError(400, `Invalid basket for add-on "${a.name}"`);
      return { ...a, basketIndex: idx };
    });

    const addOnsTotal = addOns.reduce((sum, a) => sum + a.price * a.quantity, 0);
    const subtotal = servicesTotal + addOnsTotal;

    let promoCodeId = null;
    let promoCodeStr = null;
    let discountType = null;
    let discountValue = 0;
    let discountAmount = 0;
    let validatedPromo = null;

    if (promoCode) {
      validatedPromo = await PromoCodeService.validateAndReservePromoCode(promoCode, servicesTotal, userId);
      promoCodeId = validatedPromo.promoCodeId;
      promoCodeStr = validatedPromo.code;
      discountType = validatedPromo.discountType;
      discountValue = validatedPromo.discountValue;
      discountAmount = validatedPromo.discountAmount;
    }

    let luckySpin = null;
    let luckyPrizeType = null;
    let luckyPrizeLabel = null;
    let luckyClaimed = false;
    const heldSpins = await LuckyWheelRepository.getUserSpins(userId, true);
    const discountSpin = heldSpins.find((s) => s.prizeType === 'FREE_DISCOUNT');
    const bagSpin = heldSpins.find((s) => s.prizeType === 'FREE_BAG');

    if (discountSpin) {
      const wheelSetup = await LuckyWheelRepository.getSetup();
      const wheelDiscountAmount = wheelSetup?.discountAmount ?? 50;
      const room = Math.max(0, subtotal - discountAmount);
      const luckyOff = Math.min(wheelDiscountAmount, room);
      if (luckyOff > 0) {
        luckySpin = discountSpin;
        luckyPrizeType = 'FREE_DISCOUNT';
        luckyPrizeLabel = `Lucky Wheel: ₱${wheelDiscountAmount} OFF`;
        discountAmount += luckyOff;
      }
    } else if (bagSpin) {
      luckySpin = bagSpin;
      luckyPrizeType = 'FREE_BAG';
      luckyPrizeLabel = bagSpin.bagPrizeName || BAG_PRIZE_NAME;
    }

    let vatRate = 0;
    let vatAmount = 0;
    let finalAmount;

    try {
      const discountedBase = subtotal + deliveryFee - discountAmount;
      vatRate = await SettingService.getVatRate();
      finalAmount = parseFloat(discountedBase.toFixed(2));
      vatAmount = parseFloat((finalAmount - finalAmount / (1 + vatRate)).toFixed(2));
    } catch (err) {
      if (promoCodeId) await PromoCodeService.releasePromoCode(promoCodeId);
      throw err;
    }

    let appointmentCreated = false;
    let milestoneClaimed = false;
    try {
      const user = await UserRepository.findById(userId);
      const { preferredPaymentMethod = 'cash', email, promoCode: _ignoredPromoCode, address: _ignoredAddress, ...otherDetails } = extraDetails;

      if (luckySpin) {
        luckyClaimed = await LuckyWheelRepository.claimSpin(luckySpin.id);
        if (!luckyClaimed) {
          throw new ApiError(400, 'Your Lucky Wheel prize was already used');
        }
      }

      if (validatedPromo?.assignedMilestone) {
        milestoneClaimed = await UserRepository.claimMilestone(userId, validatedPromo.assignedMilestone);
        if (!milestoneClaimed) {
          throw new ApiError(400, 'You have already claimed this reward, or you have not unlocked it yet');
        }
      }

      const appointment = await AppointmentRepository.createWithCapacityCheck(
        branchId,
        slotDate,
        {
          userId,
          luckyWheelSpinId: luckySpin ? luckySpin.id : null,
          luckyWheelPrizeType: luckySpin ? luckyPrizeType : null,
          luckyWheelPrizeLabel: luckySpin ? luckyPrizeLabel : null,
          branchData: branch,
          userData: toUserSnapshot(user),
          services: enrichedServices,
          clothingTypes: [],
          addOns,
          servicesTotal,
          addOnsTotal,
          deliveryFee,
          totalAmount: subtotal + deliveryFee - discountAmount,
          vatRate,
          vatAmount,
          promoCodeId,
          promoCode: promoCodeStr,
          assignedMilestone: validatedPromo?.assignedMilestone || null,
          discountType,
          discountValue,
          discountAmount,
          finalAmount,
          slotTime,
          date: BigInt(Date.now()),
          deliveryStatus: 'pending_approval',
          paymentStatus: 'unpaid',
          preferredPaymentMethod,
          ...otherDetails,
        }
      );
      appointmentCreated = true;

      if (luckySpin && luckyClaimed) {
        await LuckyWheelRepository.linkSpinToAppointment(luckySpin.id, appointment.id);
      }

      const slotsBooked = branch.slotsBooked || {};
      if (!slotsBooked[slotDate]) slotsBooked[slotDate] = [];
      slotsBooked[slotDate].push(slotTime);
      await BranchRepository.updateSlotsBooked(branchId, slotsBooked);

      await AuditService.logAppointmentCreated(
        actor ?? { name: 'Client', role: 'client', userId },
        appointment
      );

      return appointment;
    } catch (err) {
      if (!appointmentCreated) {
        if (milestoneClaimed) {
          await UserRepository.unclaimMilestone(userId, validatedPromo.assignedMilestone);
        }
        if (luckyClaimed) {
          await LuckyWheelRepository.unclaimSpin(luckySpin.id);
        }
        if (promoCodeId) await PromoCodeService.releasePromoCode(promoCodeId);
      }
      throw err;
    }
  }

  async confirmActualWeight(appointmentId, branchId, actualServices, actor = null) {
    const appointment = await AppointmentRepository.findById(appointmentId);
    if (!appointment) throw new ApiError(404, 'Appointment not found');
    if (appointment.branchId !== branchId)
      throw new ApiError(403, 'Unauthorized');
    if (appointment.cancelled)
      throw new ApiError(400, 'Cannot update a cancelled appointment');

    for (const { serviceIndex, actualKg } of actualServices) {
      if (actualKg === null || actualKg === undefined || actualKg === '')
        throw new ApiError(400, `Basket ${serviceIndex + 1}: actual weight is required`);

      const parsed = Number(actualKg);
      if (isNaN(parsed) || !isFinite(parsed))
        throw new ApiError(400, `Basket ${serviceIndex + 1}: actual weight must be a valid number`);
      if (parsed <= 0)
        throw new ApiError(400, `Basket ${serviceIndex + 1}: actual weight must be greater than 0`);
      if (parsed > 70)
        throw new ApiError(400, `Basket ${serviceIndex + 1}: actual weight of ${parsed}kg seems unrealistic (max 70kg per basket)`);
    }

    const kgByIndex = new Map();
    appointment.services.forEach((s, i) => kgByIndex.set(i, Number(s.actualKg ?? s.kg ?? 0)));
    for (const { serviceIndex, actualKg } of actualServices) {
      kgByIndex.set(serviceIndex, Number(actualKg));
    }
    let basketsAfterSplit = 0;
    for (const kg of kgByIndex.values()) {
      basketsAfterSplit += Math.max(1, Math.ceil(parseFloat(kg.toFixed(2)) / 7));
    }
    if (basketsAfterSplit > 10)
      throw new ApiError(400, `Total would be ${basketsAfterSplit} baskets after splitting (max 10). Please reduce the weight.`);

    const beforeSnapshot = appointment.services.map((s) => ({
      serviceId: s.serviceId,
      name: s.name,
      actualKg: s.actualKg,
    }));

    let totalExcessKg = 0;
    for (const { actualKg } of actualServices) {
      const parsed = parseFloat(Number(actualKg).toFixed(2));
      if (parsed > 7) totalExcessKg += parseFloat((parsed - 7).toFixed(2));
    }
    const isOverweight = totalExcessKg > 0;

    for (const { serviceIndex, actualKg } of actualServices) {
      const svc = appointment.services[serviceIndex];
      if (!svc) throw new ApiError(400, `No service at index ${serviceIndex}`);

      const parsed = parseFloat(Number(actualKg).toFixed(2));
      await AppointmentRepository.updateServiceActualKg(svc.id, parsed);
    }

    let updates;
    if (isOverweight) {
      const deadline = new Date();
      deadline.setHours(17, 0, 0, 0);

      updates = {
        weightConfirmedAt: new Date(),
        weightConfirmedBy: branchId,
        overweightStatus: 'pending_decision',
        overweightExcessKg: totalExcessKg,
        overweightNotifiedAt: new Date(),
        overweightDeadline: deadline,
      };
    } else {
      updates = {
        weightConfirmedAt: new Date(),
        weightConfirmedBy: branchId,
        paymentStatus: 'pending_payment',
      };
    }

    const updated = await AppointmentRepository.updateById(appointmentId, updates);

    await AuditService.logWeightConfirmed(
      actor ?? { name: 'Branch', role: 'branchadmin', userId: branchId },
      appointment,
      { services: beforeSnapshot, paymentStatus: appointment.paymentStatus },
      {
        services: updated.services.map((s) => ({
          serviceId: s.serviceId,
          name: s.name,
          actualKg: s.actualKg,
        })),
        finalAmount: updated.finalAmount,
        paymentStatus: updated.paymentStatus,
        overweightStatus: updated.overweightStatus,
      }
    );

    return updated;
  }

  async resolveOverweight(appointmentId, userId, resolution, actor = null) {
    if (!['split', 'trim'].includes(resolution))
      throw new ApiError(400, 'Resolution must be "split" or "trim"');

    const appointment = await AppointmentRepository.findById(appointmentId);
    if (!appointment) throw new ApiError(404, 'Appointment not found');
    if (appointment.userId !== userId)
      throw new ApiError(403, 'Unauthorized');
    if (appointment.overweightStatus !== 'pending_decision')
      throw new ApiError(400, 'No pending overweight decision for this appointment');

    const before = {
      overweightStatus: appointment.overweightStatus,
      services: appointment.services.map((s) => ({ id: s.id, actualKg: s.actualKg })),
    };

    if (resolution === 'trim') {
      for (const svc of appointment.services) {
        if (svc.actualKg != null && svc.actualKg > 7) {
          await AppointmentRepository.updateServiceActualKg(svc.id, 7);
        }
      }
    } else {
      let addedPriceTotal = 0;
      let addedBaskets = 0;
      for (const svc of appointment.services) {
        if (svc.actualKg != null && svc.actualKg > 7) {
          const excessKg = parseFloat((svc.actualKg - 7).toFixed(2));

          let remainingKg = excessKg;
          while (remainingKg >= 0.01) {
            const basketKg = parseFloat(Math.min(7, remainingKg).toFixed(2));
            addedBaskets += 1;
            await AppointmentRepository.addSplitLoad(appointmentId, {
              serviceId: svc.serviceId,
              name: svc.name,
              price: svc.price,
              kg: basketKg,
            });
            addedPriceTotal += svc.price ?? 0;
            remainingKg = parseFloat((remainingKg - basketKg).toFixed(2));
          }

          await AppointmentRepository.updateServiceActualKg(svc.id, 7);
        }
      }

      if (addedPriceTotal > 0) {
        const newServicesTotal = appointment.servicesTotal + addedPriceTotal;
        const newDeliveryFee = (appointment.deliveryFee ?? 0) > 0
          ? computeTripFee(appointment.services.length + addedBaskets, appointment.intakeMethod, appointment.fulfillmentMethod)
          : 0;
        const newSubtotal = newServicesTotal + appointment.addOnsTotal + newDeliveryFee - appointment.discountAmount;
        const newFinalAmount = parseFloat(newSubtotal.toFixed(2));
        const newVatAmount = parseFloat((newFinalAmount - newFinalAmount / (1 + appointment.vatRate)).toFixed(2));

        await AppointmentRepository.updateById(appointmentId, {
          servicesTotal: newServicesTotal,
          deliveryFee: newDeliveryFee,
          totalAmount: newSubtotal,
          vatAmount: newVatAmount,
          finalAmount: newFinalAmount,
        });
      }
    }

    const updated = await AppointmentRepository.updateById(appointmentId, {
      overweightStatus: 'resolved',
      overweightResolution: resolution,
      overweightResolvedAt: new Date(),
      paymentStatus: 'pending_payment',
    });

    await AuditService.logWeightConfirmed(
      actor ?? { name: 'Client', role: 'client', userId },
      appointment,
      before,
      {
        overweightStatus: 'resolved',
        overweightResolution: resolution,
        services: updated.services.map((s) => ({ id: s.id, actualKg: s.actualKg })),
      }
    );

    return updated;
  }

  async autoCancelExpiredOverweightDecisions() {
    const expired = await AppointmentRepository.findPendingOverweightPastDeadline();
    for (const appointment of expired) {
      await AppointmentRepository.cancelById(appointment.id);
      await AppointmentRepository.updateById(appointment.id, {
        overweightStatus: 'resolved',
      });

      await AuditService.logAppointmentCancelled(
        { name: 'System', role: 'system' },
        appointment,
        'Auto-cancelled: no overweight decision received by deadline'
      );
    }
    if (expired.length > 0)
      console.log(`[AutoCancel] Cancelled ${expired.length} appointment(s) with expired overweight decisions.`);
    return expired.length;
  }

  async confirmPayment(appointmentId, paymentMethod, actor = null) {
    const appointment = await AppointmentRepository.findById(appointmentId);
    if (!appointment) throw new ApiError(404, 'Appointment not found');

    if (!['cash', 'online'].includes(paymentMethod))
      throw new ApiError(400, 'Payment method must be cash or online');

    const paymentStatus = paymentMethod === 'cash' ? 'paid_cash' : 'paid_online';

    const before = {
      paymentStatus: appointment.paymentStatus,
      paymentMethod: appointment.paymentMethod ?? null,
    };

    const updated = await AppointmentRepository.updateById(appointmentId, {
      payment: true,
      paymentStatus,
      paymentMethod,
      paymentPaidAt: new Date(),
    });

    await AuditService.logPaymentUpdated(
      actor ?? { name: 'System', role: 'system' },
      appointment,
      before,
      { paymentStatus, paymentMethod, paymentPaidAt: new Date() }
    );

    return updated;
  }

  async generateWalkInQrPayment(appointmentId) {
    const appointment = await AppointmentRepository.findById(appointmentId);
    if (!appointment) throw new ApiError(404, 'Appointment not found');
    if (appointment.payment) throw new ApiError(400, 'Appointment is already paid');

    const rawAmount = appointment.finalAmount ?? appointment.totalAmount ?? 0;
    if (!rawAmount || rawAmount <= 0)
      throw new ApiError(400, 'Appointment has no valid amount for payment');

    const secretAuth = `Basic ${Buffer.from(process.env.PAYMONGO_SECRET_KEY + ':').toString('base64')}`;
    const publicAuth = `Basic ${Buffer.from(process.env.PAYMONGO_PUBLIC_KEY + ':').toString('base64')}`;

    try {
      const intentRes = await axios.post(
        'https://api.paymongo.com/v1/payment_intents',
        {
          data: {
            attributes: {
              amount: Math.round(rawAmount * 100),
              currency: 'PHP',
              payment_method_allowed: ['qrph'],
              description: `Walk-in appointment ${appointmentId}`,
              metadata: { appointmentId },
            },
          },
        },
        { headers: { Authorization: secretAuth, 'Content-Type': 'application/json' } }
      );

      const paymentIntentId = intentRes.data.data.id;
      const clientKey = intentRes.data.data.attributes.client_key;

      const methodRes = await axios.post(
        'https://api.paymongo.com/v1/payment_methods',
        { data: { attributes: { type: 'qrph' } } },
        { headers: { Authorization: publicAuth, 'Content-Type': 'application/json' } }
      );

      const paymentMethodId = methodRes.data.data.id;

      const attachRes = await axios.post(
        `https://api.paymongo.com/v1/payment_intents/${paymentIntentId}/attach`,
        { data: { attributes: { payment_method: paymentMethodId, client_key: clientKey } } },
        { headers: { Authorization: publicAuth, 'Content-Type': 'application/json' } }
      );

      const qrImageUrl = attachRes.data.data.attributes.next_action?.code?.image_url;
      if (!qrImageUrl) throw new ApiError(500, 'QR code was not returned by PayMongo');

      await AppointmentRepository.saveQrPaymentIntentId(appointmentId, paymentIntentId);

      return { qrImageUrl, paymentIntentId };
    } catch (err) {
      console.error('PayMongo QRPH error:', JSON.stringify(err.response?.data, null, 2) || err.message);
      throw new ApiError(500, err.response?.data?.errors?.[0]?.detail ?? 'QR code generation failed');
    }
  }

  async checkQrPaymentStatus(appointmentId) {
    const appointment = await AppointmentRepository.findById(appointmentId);
    if (!appointment) throw new ApiError(404, 'Appointment not found');
    if (appointment.payment) return { paid: true };

    const paymentIntentId = appointment.qrPaymentIntentId;
    if (!paymentIntentId) throw new ApiError(400, 'No QR payment session found for this appointment');

    const secretAuth = `Basic ${Buffer.from(process.env.PAYMONGO_SECRET_KEY + ':').toString('base64')}`;

    const response = await axios.get(
      `https://api.paymongo.com/v1/payment_intents/${paymentIntentId}`,
      { headers: { Authorization: secretAuth } }
    );

    const status = response.data.data.attributes.status;

    if (status === 'succeeded') {
      await AppointmentRepository.updateById(appointmentId, {
        payment: true,
        paymentStatus: 'paid_online',
        paymentMethod: 'online',
        paymentPaidAt: new Date(),
      });
      return { paid: true };
    }

    return { paid: false, status };
  }

  async cancelAppointment(appointmentId, cancelledBy, actorId, actor = null) {
    const appointment = await AppointmentRepository.findById(appointmentId);
    if (!appointment) throw new ApiError(404, 'Appointment not found');

    if (cancelledBy === 'user' && appointment.userId !== actorId)
      throw new ApiError(403, 'Unauthorized');
    if (cancelledBy === 'branch' && appointment.branchId !== actorId)
      throw new ApiError(403, 'Unauthorized');

    if (cancelledBy === 'user' && appointment.deliveryStatus !== 'pending_approval')
      throw new ApiError(400, 'Cancellation is no longer allowed once your appointment has been approved by the branch');

    if (appointment.assignedMilestone) {
      try {
        await UserRepository.unclaimMilestone(appointment.userId, appointment.assignedMilestone);
      } catch (err) {
        console.warn(`[Cancel] Failed to unclaim milestone: ${err.message}`);
      }
    }

    if (appointment.promoCodeId) {
      try {
        await PromoCodeService.releasePromoCode(appointment.promoCodeId);
      } catch (err) {
        console.warn(`[Cancel] Failed to release promo code: ${err.message}`);
      }
    }

    if (appointment.luckyWheelSpinId) {
      try {
        await LuckyWheelRepository.unclaimSpin(appointment.luckyWheelSpinId);
      } catch (err) {
        console.warn(`[Cancel] Failed to unclaim lucky wheel spin: ${err.message}`);
      }
    }

    await AppointmentRepository.cancelById(appointmentId);

    const branch = await BranchRepository.findById(appointment.branchId);
    if (branch) {
      const slotsBooked = branch.slotsBooked || {};
      if (slotsBooked[appointment.slotDate]) {
        const idx = slotsBooked[appointment.slotDate].indexOf(appointment.slotTime);
        if (idx > -1) slotsBooked[appointment.slotDate].splice(idx, 1);
        await BranchRepository.updateSlotsBooked(appointment.branchId, slotsBooked);
      }
    }

    await AuditService.logAppointmentCancelled(
      actor ?? { name: cancelledBy, role: cancelledBy },
      appointment,
      `Cancelled by ${cancelledBy}`
    );

    return true;
  }

    async rescheduleAppointment(appointmentId, userId, newDate, newTime) {
    const appointment = await AppointmentRepository.findById(appointmentId);
    if (!appointment) throw new ApiError(404, 'Appointment not found');
    if (appointment.userId !== userId) throw new ApiError(403, 'Unauthorized');
    if (appointment.bookingSource === 'WALK_IN')
      throw new ApiError(400, 'Walk-in appointments cannot be changed');
    if (appointment.cancelled)
      throw new ApiError(400, 'Cannot change a cancelled appointment');
    if (appointment.deliveryStatus !== 'pending_approval')
      throw new ApiError(400, 'Rescheduling is only allowed while your booking is pending approval');

    if (!/^\d{4}-\d{2}-\d{2}$/.test(newDate || '') || !RESCHEDULE_SLOTS.includes(newTime))
      throw new ApiError(400, 'Invalid date or time. Pick 8:00, 10:00, 12:00, 2:00 or 4:00.');
    if (newDate === appointment.slotDate && newTime === appointment.slotTime)
      throw new ApiError(400, 'That is already your current schedule');

    const newPickupAt = new Date(`${newDate}T${newTime}:00+08:00`);
    if (isNaN(newPickupAt.getTime()))
      throw new ApiError(400, 'Invalid slot date or time format');
    if (newPickupAt.getTime() < Date.now() + 30 * 60 * 1000)
      throw new ApiError(400, 'Please pick a time at least 30 minutes from now');

    const MAX_ADVANCE_DAYS = 7;
    const maxBookingDate = new Date();
    maxBookingDate.setDate(maxBookingDate.getDate() + MAX_ADVANCE_DAYS + 1);
    if (newDate > maxBookingDate.toISOString().split('T')[0])
      throw new ApiError(400, `Bookings can only be made up to ${MAX_ADVANCE_DAYS} days in advance`);

    return await AppointmentRepository.rescheduleAtomic({
      appointmentId,
      branchId: appointment.branchId,
      oldDate: appointment.slotDate,
      oldTime: appointment.slotTime,
      newDate,
      newTime,
    });
  }

   async updateAddress(appointmentId, userId, pickupAddress, deliveryAddress) {
    const appointment = await AppointmentRepository.findById(appointmentId);
    if (!appointment) throw new ApiError(404, 'Appointment not found');
    if (appointment.userId !== userId) throw new ApiError(403, 'Unauthorized');
    if (appointment.bookingSource === 'WALK_IN')
      throw new ApiError(400, 'Walk-in appointments cannot be changed');
    if (appointment.cancelled)
      throw new ApiError(400, 'Cannot change a cancelled appointment');
    if (appointment.deliveryStatus !== 'pending_approval')
      throw new ApiError(400, 'Address can only be changed while your booking is pending approval');

    const data = {};
    if (pickupAddress) {
      if (!isTaguigAddress(pickupAddress))
        throw new ApiError(400, 'Pickup address must be within Taguig City');
      data.pickupAddress = pickupAddress;
    }
    if (deliveryAddress) {
      if (!isTaguigAddress(deliveryAddress))
        throw new ApiError(400, 'Delivery address must be within Taguig City');
      data.deliveryAddress = deliveryAddress;
    }
    if (Object.keys(data).length === 0)
      throw new ApiError(400, 'Please provide an address to update');

    const result = await prisma.appointment.updateMany({
      where: { id: appointmentId, deliveryStatus: 'pending_approval', cancelled: false },
      data,
    });
    if (result.count === 0)
      throw new ApiError(400, 'This appointment can no longer be changed');

    return await AppointmentRepository.findById(appointmentId);
  }

  async completeAppointment(appointmentId, branchId, actor = null) {
    const appointment = await AppointmentRepository.findById(appointmentId);
    if (!appointment) throw new ApiError(404, 'Appointment not found');
    if (appointment.branchId !== branchId)
      throw new ApiError(403, 'Unauthorized');
    return await AppointmentRepository.markCompleted(appointmentId);
  }

  async emailReceipt(appointmentId, branchId) {
    const appointment = await AppointmentRepository.findById(appointmentId);
    if (!appointment) throw new ApiError(404, 'Appointment not found');
    if (appointment.branchId !== branchId)
      throw new ApiError(403, 'Unauthorized');

    if (appointment.bookingSource !== 'ONLINE')
      return { sent: false, reason: 'walk_in' };
    if (!appointment.weightConfirmedAt)
      throw new ApiError(400, 'Confirm the actual weight before sending the receipt');
    if (appointment.receiptEmailSentAt)
      return { sent: false, reason: 'already_sent' };

    const userEmail = appointment.userData?.email;
    if (!userEmail) return { sent: false, reason: 'no_email' };

    const claim = await prisma.appointment.updateMany({
      where: { id: appointmentId, receiptEmailSentAt: null },
      data: { receiptEmailSentAt: new Date() },
    });
    if (claim.count === 0) return { sent: false, reason: 'already_sent' };

    try {
      await EmailService.sendReceiptEmail(userEmail, appointment);
      return { sent: true };
    } catch (err) {
      await prisma.appointment.update({
        where: { id: appointmentId },
        data: { receiptEmailSentAt: null },
      });
      console.warn(`[Email] Receipt email failed: ${err.message}`);
      throw new ApiError(500, 'Receipt email failed to send');
    }
  }

   async updateDeliveryStatus(appointmentId, branchId, newStatus, actor = null, machineNumber = null) {
    if (!VALID_STATUSES.includes(newStatus)) throw new ApiError(400, 'Invalid status');

    const appointment = await AppointmentRepository.findById(appointmentId);
    if (!appointment) throw new ApiError(404, 'Appointment not found');
    if (appointment.branchId !== branchId)
      throw new ApiError(403, 'Unauthorized');

        const fromStatus = appointment.deliveryStatus;

        if (newStatus === 'approved' && fromStatus === 'pending_approval') {
      assertApprovable(appointment);
    }

    if (newStatus === 'rider_dispatched' && appointment.bookingSource !== 'WALK_IN') {
      const unlockAt = new Date(`${appointment.slotDate}T${appointment.slotTime}:00+08:00`);
      if (!isNaN(unlockAt.getTime()) && Date.now() < unlockAt.getTime())
        throw new ApiError(400, 'Rider can only be dispatched at or after the scheduled pickup time');
    }

    if (appointment.bookingSource === 'ONLINE') {
      if (appointment.intakeMethod === 'SELF_DROPOFF' && ['rider_dispatched', 'picked_up'].includes(newStatus))
        throw new ApiError(400, 'This booking is a self drop-off, so no rider pickup is needed');
      if (appointment.fulfillmentMethod === 'SELF_PICKUP' && newStatus === 'out_for_delivery')
        throw new ApiError(400, 'This booking is for self pick-up at the branch, so it cannot go out for delivery');
    }

    const updates = { deliveryStatus: newStatus };
    if (newStatus === 'delivered') updates.isCompleted = true;

    if (newStatus === 'rider_dispatched') {
      try {
        const userEmail = appointment.userData?.email;
        if (userEmail) {
          await EmailService.sendRiderDispatchedEmail(userEmail, appointment);
        }
      } catch (err) {
        console.warn(`[Email] Rider dispatched email failed: ${err.message}`);
      }

      await NotificationService.create(
        appointment.userId,
        'rider_dispatched',
        'Rider Dispatched',
        'A rider has been dispatched to pick up your laundry.'
      );
    }

    if (newStatus === 'picked_up') {
      try {
        const userEmail = appointment.userData?.email;
        if (userEmail) {
          await EmailService.sendPickupReadyEmail(userEmail, appointment);
        }
      } catch (err) {
        console.warn(`[Email] Pickup email failed: ${err.message}`);
      }

      await NotificationService.create(
        appointment.userId,
        'picked_up',
        'Order Picked Up',
        'Your laundry has been picked up and is on its way to the branch.'
      );
    }

    if (newStatus === 'picked_up' && Array.isArray(appointment.addOns) && appointment.addOns.length > 0) {
      for (const addOn of appointment.addOns) {
        try {
          await inventoryService.deduct(appointment.branchId, addOn.productId, addOn.quantity);
        } catch (err) {
          console.warn(`[Inventory] Failed to deduct: ${err.message}`);
        }
      }
    }

    if (newStatus === 'delivered') {
      try {
        const userEmail = appointment.userData?.email;
        if (userEmail) {
          if (appointment.bookingSource === 'ONLINE' && appointment.fulfillmentMethod === 'SELF_PICKUP') {
            await EmailService.sendReceiptEmail(userEmail, appointment);
          } else {
            await EmailService.sendDeliveryCompletedEmail(userEmail, appointment);
          }
        }
      } catch (err) {
        console.warn(`[Email] Delivery email failed: ${err.message}`);
      }

      await NotificationService.create(
        appointment.userId,
        'delivered',
        'Order Delivered',
        'Your laundry has been delivered. Thank you for choosing ' + BRAND_NAME + '!'
      );

      try {
        const updatedUser = await UserRepository.incrementLoyaltyStamps(appointment.userId);
        const newStampCount = updatedUser.stampAdded ? updatedUser.loyaltyStamps : null;

        if (newStampCount === 4) {
          await NotificationService.create(
            appointment.userId,
            'stamp_milestone_5',
            'Reward Unlocked!',
            'You now have 4 stamps — your 5th order gets 10% OFF!'
          );
        } else if (newStampCount === 9) {
          await NotificationService.create(
            appointment.userId,
            'stamp_milestone_10',
            'Reward Unlocked!',
            'You now have 9 stamps — your 10th order gets 50% OFF!'
          );
        } else if (newStampCount === 20) {
          await NotificationService.create(
            appointment.userId,
            'stamp_milestone_20',
            'LUCKY WHEEL READY!',
            'You\'ve earned your 20th stamp! Spin the Lucky Wheel for amazing prizes!'
          );

          const heldSpins = await LuckyWheelRepository.getUserSpins(appointment.userId, true);
          if (heldSpins.length === 0) {
            await UserRepository.resetLoyaltyCycle(appointment.userId);
          }
        }
      } catch (err) {
        console.warn(`[Loyalty] Stamp increment failed: ${err.message}`);
      }
    }

    let updated;
    if (newStatus === 'in_progress') {
      const machineCount = appointment.branchData?.machineCount ?? 10;
      const m = Number(machineNumber);
      if (!Number.isInteger(m) || m < 1 || m > machineCount)
        throw new ApiError(400, `Please choose a machine from 1 to ${machineCount}`);
      updated = await AppointmentRepository.claimMachineAtomic({
        appointmentId,
        branchId,
        machineNumber: m,
        machineCount,
        fromStatus,
        extraUpdates: updates,
      });
    } else {
      updated = await AppointmentRepository.updateById(appointmentId, updates);
    }

    // ── Notification moved here so it only fires AFTER the status is actually saved.
    //    This prevents "Laundry in Progress" being sent when the machine claim fails.
    if (newStatus === 'in_progress') {
      await NotificationService.create(
        appointment.userId,
        'in_progress',
        'Laundry in Progress',
        'Your laundry is currently being processed.'
      );

      // Self drop-off orders never reach "Picked Up", so add-on stock is deducted here instead.
      if (appointment.bookingSource === 'ONLINE' && appointment.intakeMethod === 'SELF_DROPOFF'
          && Array.isArray(appointment.addOns) && appointment.addOns.length > 0) {
        for (const addOn of appointment.addOns) {
          try {
            await inventoryService.deduct(appointment.branchId, addOn.productId, addOn.quantity);
          } catch (err) {
            console.warn(`[Inventory] Failed to deduct: ${err.message}`);
          }
        }
      }
    }

    await AuditService.logStatusChange(
      actor ?? { name: 'Branch', role: 'branchadmin', userId: branchId },
      appointment,
      fromStatus,
      newStatus
    );

    return updated;
  }

  async releaseMachine(appointmentId, branchId) {
    const appointment = await AppointmentRepository.findById(appointmentId);
    if (!appointment) throw new ApiError(404, 'Appointment not found');
    if (appointment.branchId !== branchId) throw new ApiError(403, 'Unauthorized');
    return await AppointmentRepository.releaseMachine(appointmentId, branchId);
  }

  async createWalkInAppointment(phone, guestName, branchId, slotTime, servicesInput, overweightResolution = null, extraDetails = {}, addOns = [], actor = null, fulfillmentMethod = 'SELF_PICKUP') {
    if (fulfillmentMethod === 'DELIVERY' && !isTaguigAddress(extraDetails.address))
      throw new ApiError(400, 'Delivery address must be within Taguig City');

    let user = await UserRepository.findByPhone(phone);
    if (!user) {
      const newUserData = {
        name: guestName || `Guest-${phone}`,
        email: `guest-${Date.now()}-${phone.slice(-4)}@walkin.local`,
        phone,
        password: null,
      };
      user = await UserRepository.create(newUserData);
    }

    const branch = await BranchRepository.findById(branchId);
    if (!branch) throw new ApiError(404, 'Branch not found');
    if (!branch.available) throw new ApiError(400, 'Branch not available');

    const slotDate = new Date().toISOString().split('T')[0];

    const deliveryFee = fulfillmentMethod === 'DELIVERY' ? computeDeliveryFee(servicesInput?.length || 0) : 0;

    if (!servicesInput || servicesInput.length === 0)
      throw new ApiError(400, 'At least one service is required');
    if (servicesInput.length > 10)
      throw new ApiError(400, 'Maximum of 10 baskets (70 kg) per booking');

    const enrichedServices = [];
    let servicesTotal = 0;

    for (const item of servicesInput) {
      const { serviceId, actualKg } = item;
      if (!actualKg || actualKg < 1 || actualKg > 70)
        throw new ApiError(400, `Actual weight must be between 1 and 70kg (got ${actualKg})`);

      const service = await ServiceRepository.findById(serviceId);
      if (!service) throw new ApiError(400, `Service not found: ${serviceId}`);

      enrichedServices.push({
        serviceId: service.id,
        name: service.name,
        price: service.price,
        kg: actualKg,
        actualKg,
      });

      servicesTotal += service.price;
    }

    // Max 10 baskets AFTER split (trim does not add baskets)
    if (overweightResolution !== 'trim') {
      let basketsAfterSplit = 0;
      for (const s of enrichedServices) {
        basketsAfterSplit += Math.max(1, Math.ceil(parseFloat(Number(s.actualKg).toFixed(2)) / 7));
      }
      if (basketsAfterSplit > 10)
        throw new ApiError(400, `Total would be ${basketsAfterSplit} baskets after splitting (max 10). Please reduce the weight or choose Trim.`);
    }

    addOns = addOns.map((a) => {
      const idx = a.basketIndex;
      if (idx === undefined || idx === null) return { ...a, basketIndex: null };
      if (!Number.isInteger(idx) || idx < 0 || idx >= servicesInput.length)
        throw new ApiError(400, `Invalid basket for add-on "${a.name}"`);
      return { ...a, basketIndex: idx };
    });

    let totalExcessKg = 0;
    let hasOverweight = false;

    for (const svc of enrichedServices) {
      if (svc.actualKg > 7) {
        totalExcessKg += parseFloat((svc.actualKg - 7).toFixed(2));
        hasOverweight = true;
      }
    }

    const addOnsTotal = addOns.reduce((sum, a) => sum + a.price * a.quantity, 0);
    const subtotal = servicesTotal + addOnsTotal;

    let promoCodeId = null;
    let promoCodeStr = null;
    let discountType = null;
    let discountValue = 0;
    let discountAmount = 0;
    let validatedPromo = null;

    if (extraDetails.promoCode) {
      validatedPromo = await PromoCodeService.validateAndReservePromoCode(extraDetails.promoCode, servicesTotal, user.id);
      promoCodeId = validatedPromo.promoCodeId;
      promoCodeStr = validatedPromo.code;
      discountType = validatedPromo.discountType;
      discountValue = validatedPromo.discountValue;
      discountAmount = validatedPromo.discountAmount;
    }

    let luckySpin = null;
    let luckyPrizeType = null;
    let luckyPrizeLabel = null;
    let luckyClaimed = false;
    const heldSpins = await LuckyWheelRepository.getUserSpins(user.id, true);
    const discountSpin = heldSpins.find((s) => s.prizeType === 'FREE_DISCOUNT');
    const bagSpin = heldSpins.find((s) => s.prizeType === 'FREE_BAG');

    if (discountSpin) {
      const wheelSetup = await LuckyWheelRepository.getSetup();
      const wheelDiscountAmount = wheelSetup?.discountAmount ?? 50;
      const room = Math.max(0, subtotal - discountAmount);
      const luckyOff = Math.min(wheelDiscountAmount, room);
      if (luckyOff > 0) {
        luckySpin = discountSpin;
        luckyPrizeType = 'FREE_DISCOUNT';
        luckyPrizeLabel = `Lucky Wheel: ₱${wheelDiscountAmount} OFF`;
        discountAmount += luckyOff;
      }
    } else if (bagSpin) {
      luckySpin = bagSpin;
      luckyPrizeType = 'FREE_BAG';
      luckyPrizeLabel = bagSpin.bagPrizeName || BAG_PRIZE_NAME;
    }

    let vatRate = 0;
    let vatAmount = 0;
    let finalAmount;

    try {
      const discountedBase = subtotal + deliveryFee - discountAmount;
      vatRate = await SettingService.getVatRate();
      finalAmount = parseFloat(discountedBase.toFixed(2));
      vatAmount = parseFloat((finalAmount - finalAmount / (1 + vatRate)).toFixed(2));
    } catch (err) {
      if (promoCodeId) await PromoCodeService.releasePromoCode(promoCodeId);
      throw err;
    }

    let appointmentCreated = false;
    let milestoneClaimed = false;
    try {
      const { preferredPaymentMethod = 'cash', email, promoCode: _ignoredPromoCode, address: _ignoredAddress, ...otherDetails } = extraDetails;

      const userEmail = email || user.email;

      if (luckySpin) {
        luckyClaimed = await LuckyWheelRepository.claimSpin(luckySpin.id);
        if (!luckyClaimed) {
          throw new ApiError(400, 'Your Lucky Wheel prize was already used');
        }
      }

      if (validatedPromo?.assignedMilestone) {
        milestoneClaimed = await UserRepository.claimMilestone(user.id, validatedPromo.assignedMilestone);
        if (!milestoneClaimed) {
          throw new ApiError(400, 'You have already claimed this reward, or you have not unlocked it yet');
        }
      }

      const appointment = await AppointmentRepository.createWithCapacityCheck(
        branchId,
        slotDate,
        {
          userId: user.id,
          bookingSource: 'WALK_IN',
          guestName: guestName || null,
          guestContact: phone,
          fulfillmentMethod,
          deliveryAddress: fulfillmentMethod === 'DELIVERY' ? _ignoredAddress : null,
          luckyWheelSpinId: luckySpin ? luckySpin.id : null,
          luckyWheelPrizeType: luckySpin ? luckyPrizeType : null,
          luckyWheelPrizeLabel: luckySpin ? luckyPrizeLabel : null,
          branchData: branch,
          userData: toUserSnapshot(user),
          services: enrichedServices,
          clothingTypes: [],
          addOns,
          servicesTotal,
          addOnsTotal,
          deliveryFee,
          totalAmount: subtotal + deliveryFee - discountAmount,
          vatRate,
          vatAmount,
          promoCodeId,
          promoCode: promoCodeStr,
          assignedMilestone: validatedPromo?.assignedMilestone || null,
          discountType,
          discountValue,
          discountAmount,
          finalAmount,
          slotTime: slotTime || 'walk_in',
          date: BigInt(Date.now()),
          weightConfirmedAt: new Date(),
          weightConfirmedBy: branchId,
          deliveryStatus: 'approved',
          paymentStatus: 'pending_payment',
          preferredPaymentMethod,
          ...otherDetails,
        }
      );
      appointmentCreated = true;

      if (luckySpin && luckyClaimed) {
        await LuckyWheelRepository.linkSpinToAppointment(luckySpin.id, appointment.id);

        const remainingSpins = await LuckyWheelRepository.getUserSpins(user.id, true);
        if (remainingSpins.length === 0) {
          await UserRepository.resetLoyaltyCycle(user.id);
        }
      }

      if (preferredPaymentMethod === 'online' && userEmail) {
        try {
          console.log(`[PayMongo] Would send payment link to ${userEmail} for appointment ${appointment.id}`);
        } catch (err) {
          console.warn(`[PayMongo] Failed to send payment link: ${err.message}`);
        }
      }

      if (hasOverweight && overweightResolution) {
        if (!['split', 'trim'].includes(overweightResolution))
          throw new ApiError(400, 'Resolution must be "split" or "trim"');

        if (overweightResolution === 'split') {
          let addedPriceTotal = 0;
          let addedBaskets = 0;
          for (const svc of appointment.services) {
            if (svc.actualKg != null && svc.actualKg > 7) {
              const excessKg = parseFloat((svc.actualKg - 7).toFixed(2));

              let remainingKg = excessKg;
              while (remainingKg >= 0.01) {
                const basketKg = parseFloat(Math.min(7, remainingKg).toFixed(2));
                addedBaskets += 1;
                await AppointmentRepository.addSplitLoad(appointment.id, {
                  serviceId: svc.serviceId,
                  name: svc.name,
                  price: svc.price,
                  kg: basketKg,
                });
                addedPriceTotal += svc.price ?? 0;
                remainingKg = parseFloat((remainingKg - basketKg).toFixed(2));
              }

              await AppointmentRepository.updateServiceActualKg(svc.id, 7);
            }
          }

          if (addedPriceTotal > 0) {
            const newServicesTotal = appointment.servicesTotal + addedPriceTotal;
            const newDeliveryFee = fulfillmentMethod === 'DELIVERY'
              ? computeDeliveryFee(appointment.services.length + addedBaskets)
              : 0;
            const newSubtotal = newServicesTotal + appointment.addOnsTotal + newDeliveryFee - appointment.discountAmount;
            const newFinalAmount = parseFloat(newSubtotal.toFixed(2));
            const newVatAmount = parseFloat((newFinalAmount - newFinalAmount / (1 + appointment.vatRate)).toFixed(2));

            await AppointmentRepository.updateById(appointment.id, {
              servicesTotal: newServicesTotal,
              deliveryFee: newDeliveryFee,
              totalAmount: newSubtotal,
              vatAmount: newVatAmount,
              finalAmount: newFinalAmount,
              overweightStatus: 'resolved',
              overweightResolution: 'split',
              overweightResolvedAt: new Date(),
            });
          }
        } else if (overweightResolution === 'trim') {
          for (const svc of appointment.services) {
            if (svc.actualKg != null && svc.actualKg > 7) {
              await AppointmentRepository.updateServiceActualKg(svc.id, 7);
            }
          }

          await AppointmentRepository.updateById(appointment.id, {
            overweightStatus: 'resolved',
            overweightResolution: 'trim',
            overweightResolvedAt: new Date(),
          });
        }
      } else if (hasOverweight && !overweightResolution) {
        const deadline = new Date();
        deadline.setHours(17, 0, 0, 0);

        await AppointmentRepository.updateById(appointment.id, {
          overweightStatus: 'pending_decision',
          overweightExcessKg: totalExcessKg,
          overweightNotifiedAt: new Date(),
          overweightDeadline: deadline,
          paymentStatus: 'unpaid',
        });
      }

      await AuditService.logAppointmentCreated(
        actor ?? { name: 'Walk-in', role: 'branchadmin', userId: branchId },
        appointment
      );

      return await AppointmentRepository.findById(appointment.id);
    } catch (err) {
      if (!appointmentCreated) {
        if (milestoneClaimed) {
          await UserRepository.unclaimMilestone(user.id, validatedPromo.assignedMilestone);
        }
        if (luckyClaimed) {
          await LuckyWheelRepository.unclaimSpin(luckySpin.id);
        }
        if (promoCodeId) await PromoCodeService.releasePromoCode(promoCodeId);
      }
      throw err;
    }
  }

  async lookupUserByPhone(phone) {
    const user = await UserRepository.findByPhone(phone);
    if (!user) return null;

    const { fifthStampReward, tenthStampReward, fifteenthStampReward } =
      await PromoCodeService.getLoyaltyStatus(user);

    let addressString = null;
    if (user.address) {
      if (typeof user.address === 'string') {
        addressString = user.address;
      } else if (typeof user.address === 'object') {
        addressString = [user.address.line1, user.address.line2]
          .filter(Boolean)
          .join(', ');
      }
    }

    let unredeemedSpins = [];
    try {
      unredeemedSpins = await LuckyWheelRepository.getUserSpins(user.id, true);
    } catch (err) {
      console.warn(`[LuckyWheel] Failed to fetch unredeemed spins: ${err.message}`);
    }

    return {
      id: user.id,
      name: user.name,
      phone: user.phone,
      email: user.email,
      address: addressString,
      loyaltyStamps: user.loyaltyStamps,
      fifthStampRedeemedAt: user.fifthStampRedeemedAt,
      tenthStampRedeemedAt: user.tenthStampRedeemedAt,
      fifteenthStampRedeemedAt: user.fifteenthStampRedeemedAt,
      fifthStampReward,
      tenthStampReward,
      fifteenthStampReward,
      unredeemedSpins,
    };
  }

  async getAppointmentsByUser(userId) {
    return await AppointmentRepository.findByUserId(userId);
  }

  async getAppointmentsByBranch(branchId) {
    return await AppointmentRepository.findByBranchId(branchId);
  }

  async getAllAppointments() {
    return await AppointmentRepository.findAll();
  }

  async deleteAllAppointments(actor = null) {
    const result = await AppointmentRepository.deleteAllAppointments();
    console.log(`[Maintenance] Deleted ${result.count} appointment(s) and their related records.`);
    return { deletedCount: result.count };
  }

  async getDashboardData() {
    const [appointments, totalBranches, totalCustomers] = await Promise.all([
      AppointmentRepository.findAll(),
      BranchRepository.findAll().then((b) => b.length),
      UserRepository.findAll ? UserRepository.findAll().then((u) => u.length) : 0,
    ]);
    return this._buildDashboard(appointments, { totalBranches, totalCustomers, includeCounts: true });
  }

  async getBranchDashboardData(branchId) {
    const appointments = await AppointmentRepository.findByBranchId(branchId);
    return this._buildDashboard(appointments, { includeCounts: false });
  }

  _buildDashboard(appointments, { totalBranches, totalCustomers, includeCounts }) {
    const statusCounts = {
      completed: appointments.filter((a) => a.isCompleted).length,
      cancelled: appointments.filter((a) => a.cancelled).length,
      pending: appointments.filter((a) => !a.isCompleted && !a.cancelled).length,
    };

    const totalEarnings = appointments
      .filter((a) => a.isCompleted)
      .reduce((sum, a) => sum + (a.finalAmount ?? a.totalAmount ?? 0), 0);

    const monthlyMap = {};
    const now = new Date();
    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const key = d.toLocaleString('default', { month: 'short', year: '2-digit' });
      monthlyMap[key] = 0;
    }
    appointments
      .filter((a) => a.isCompleted)
      .forEach((a) => {
        const key = new Date(Number(a.date)).toLocaleString('default', { month: 'short', year: '2-digit' });
        if (monthlyMap[key] !== undefined)
          monthlyMap[key] += a.finalAmount ?? a.totalAmount ?? 0;
      });

    const earningsByMonth = Object.entries(monthlyMap).map(([month, earnings]) => ({ month, earnings }));
    const latestAppointments = [...appointments]
      .sort((a, b) => Number(b.date) - Number(a.date))
      .slice(0, 5);

    const serviceMap = {};
    appointments.forEach((a) => {
      const serviceList = Array.isArray(a.services) ? a.services : [];
      serviceList.forEach((s) => {
        const name = s?.name || 'Unknown';
        serviceMap[name] = (serviceMap[name] || 0) + 1;
      });
    });
    const appointmentsByService = Object.entries(serviceMap)
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count);

    return {
      totalEarnings,
      totalAppointments: appointments.length,
      statusCounts,
      earningsByMonth,
      latestAppointments,
      appointmentsByService,
      ...(includeCounts && { totalBranches, totalCustomers }),
    };
  }

  async archiveAppointment(appointmentId, branchId, actor) {
    const result = await this.updateDeliveryStatus(appointmentId, branchId, 'archived', actor);

    await AppointmentRepository.updateById(appointmentId, {
      archived: true,
      archivedAt: new Date(),
      archivedBy: actor?.userId || branchId,
    });

    return await AppointmentRepository.findById(appointmentId);
  }
}

export default new AppointmentService();