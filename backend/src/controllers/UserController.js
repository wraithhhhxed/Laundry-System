import { asyncHandler } from '../utils/asyncHandler.js'
import { isStrongPassword, PASSWORD_MESSAGE } from '../utils/passwordRule.js'
import { ApiResponse } from '../utils/ApiResponse.js'
import userService from '../services/UserService.js'
import appointmentService from '../services/AppointmentService.js'
import serviceService from '../services/ServiceService.js'
import clothingTypeService from '../services/ClothingTypeService.js'
import kgRateService from '../services/KgRateService.js'
import AuditService from '../services/AuditService.js'
import NotificationService from '../services/NotificationService.js'
import PromoCodeService from '../services/PromoCodeService.js'
import { ApiError } from '../utils/ApiError.js'

const registerUser = asyncHandler(async (req, res) => {
  const { name, email, password, phone, address } = req.body
  const token = await userService.register(name, email, password, phone, address)
  res.json(new ApiResponse(201, { token }, 'Registration successful'))
})

const loginUser = asyncHandler(async (req, res) => {
  const { email, password } = req.body
  const token = await userService.login(email, password)
  const user  = await userService.getProfileByEmail(email)

  await AuditService.logLogin(
    { userId: user._id, name: user.name, role: 'client' },
    { ip: req.ip, userAgent: req.headers['user-agent'] }
  )

  res.json(new ApiResponse(200, { token }, 'Login successful'))
})

const logoutUser = asyncHandler(async (req, res) => {
  const user = await userService.getProfile(req.user.id)

  await AuditService.logLogout(
    { userId: user._id, name: user.name, role: 'client' }
  )

  res.json(new ApiResponse(200, {}, 'Logged out successfully'))
})

const getUserProfile = asyncHandler(async (req, res) => {
  const userData = await userService.getProfile(req.user.id)
  res.json(new ApiResponse(200, { userData }))
})

const updateUserProfile = asyncHandler(async (req, res) => {
  const userData = await userService.updateProfile(req.user.id, req.body, req.file)
  res.json(new ApiResponse(200, { userData }, 'Profile updated'))
})


// bookings
const bookAppointment = asyncHandler(async (req, res) => {
  const {
    branchId, slotDate, slotTime,
    services, addOns,
      specialInstructions, pickupAddress, deliveryAddress,
      promoCode, preferredPaymentMethod,
      intakeMethod, fulfillmentMethod,
    } = req.body

  const user  = await userService.getProfile(req.user.id)
  const actor = { userId: user._id, name: user.name, role: 'client' }

  await appointmentService.bookAppointment(
    req.user.id,
    branchId,
    slotDate,
    slotTime,
    services || [],
    {
      specialInstructions,
      pickupAddress,
      deliveryAddress,
        preferredPaymentMethod: preferredPaymentMethod || 'cash',
        intakeMethod: intakeMethod || 'RIDER_PICKUP',
        fulfillmentMethod: fulfillmentMethod || 'DELIVERY',
      },
    promoCode || null,
    addOns    || [],
    actor
  )

  res.json(new ApiResponse(201, {}, 'Appointment booked successfully'))
})

const listAppointments = asyncHandler(async (req, res) => {
  const appointments = await appointmentService.getAppointmentsByUser(req.user.id)
  res.json(new ApiResponse(200, { appointments }))
})

const cancelAppointment = asyncHandler(async (req, res) => {
  const user  = await userService.getProfile(req.user.id)
  const actor = { userId: user._id, name: user.name, role: 'client' }
  await appointmentService.cancelAppointment(
    req.body.appointmentId, 'user', req.user.id, actor
  )
  res.json(new ApiResponse(200, {}, 'Appointment cancelled'))
})

const rescheduleAppointment = asyncHandler(async (req, res) => {
  const { appointmentId, slotDate, slotTime } = req.body
  if (!appointmentId || !slotDate || !slotTime)
    throw new ApiError(400, 'appointmentId, slotDate and slotTime are required')

  const appointment = await appointmentService.rescheduleAppointment(
    appointmentId, req.user.id, slotDate, slotTime
  )
  res.json(new ApiResponse(200, { appointment }, 'Appointment rescheduled successfully'))
})

const updateAppointmentAddress = asyncHandler(async (req, res) => {
  const { appointmentId, pickupAddress, deliveryAddress } = req.body
  if (!appointmentId)
    throw new ApiError(400, 'appointmentId is required')

  const appointment = await appointmentService.updateAddress(
    appointmentId, req.user.id, pickupAddress, deliveryAddress
  )
  res.json(new ApiResponse(200, { appointment }, 'Address updated successfully'))
})

const requestRefund = asyncHandler(async (req, res) => {
  const { appointmentId, reason, note } = req.body
  await appointmentService.requestRefund(appointmentId, req.user.id, reason, note)
  res.json(new ApiResponse(200, {}, 'Refund request submitted successfully'))
})

const resolveOverweight = asyncHandler(async (req, res) => {
  const { appointmentId, resolution } = req.body
  if (!appointmentId || !resolution)
    throw new ApiError(400, 'appointmentId and resolution are required')

  const user  = await userService.getProfile(req.user.id)
  const actor = { userId: user._id, name: user.name, role: 'client' }

  const appointment = await appointmentService.resolveOverweight(
    appointmentId, req.user.id, resolution, actor
  )

  res.json(new ApiResponse(200, { appointment }, 'Overweight decision recorded'))
})

const createPaymentLink = asyncHandler(async (req, res) => {
  const { checkoutUrl, sessionId } = await userService.createPaymentLink(req.body.appointmentId)
  res.json(new ApiResponse(200, { checkoutUrl, sessionId }))
})

const verifyPayment = asyncHandler(async (req, res) => {
  const { appointmentId } = req.body
  const paid = await userService.verifyPayment(appointmentId)
  res.json(new ApiResponse(200, { paid }, paid ? 'Payment verified' : 'Payment pending'))
})

const getActiveServices = asyncHandler(async (req, res) => {
  const services = await serviceService.getActiveServices()
  res.json(new ApiResponse(200, { services }))
})

const getActiveClothingTypes = asyncHandler(async (req, res) => {
  const clothingTypes = await clothingTypeService.getActiveClothingTypes()
  res.json(new ApiResponse(200, { clothingTypes }))
})

const getActiveKgRates = asyncHandler(async (req, res) => {
  const kgRates = await kgRateService.getActiveKgRates()
  res.json(new ApiResponse(200, { kgRates }))
})

const googleAuthUser = asyncHandler(async (req, res) => {
  const { idToken } = req.body
  const token = await userService.googleAuth(idToken)
  res.json(new ApiResponse(200, { token }, 'Google login successful'))
})

const changePassword = asyncHandler(async (req, res) => {
  const { oldPassword, newPassword } = req.body
  await userService.changePassword(req.user.id, oldPassword, newPassword)
  res.json(new ApiResponse(200, {}, 'Password changed successfully'))
})

const setPassword = asyncHandler(async (req, res) => {
  const { newPassword } = req.body
  await userService.setPassword(req.user.id, newPassword)
  res.json(new ApiResponse(200, {}, 'Password set successfully'))
})

const forgotPassword = asyncHandler(async (req, res) => {
  const { email } = req.body
  if (!email) throw new ApiError(400, 'Email is required.')
  await userService.forgotPassword(email)
  res.json(new ApiResponse(200, {}, 'Reset link sent to your email.'))
})

const resetPassword = asyncHandler(async (req, res) => {
  const { token }    = req.params
  const { password } = req.body
  if (!password)          throw new ApiError(400, 'New password is required.')
  if (!isStrongPassword(password)) throw new ApiError(400, PASSWORD_MESSAGE)
  await userService.resetPassword(token, password)
  res.json(new ApiResponse(200, {}, 'Password reset successfully.'))
})

// ─── NOTIFICATIONS ────────────────────────────────────────────────
const getNotifications = asyncHandler(async (req, res) => {
  const notifications = await NotificationService.getForUser(req.user.id)
  res.json(new ApiResponse(200, { notifications }))
})

const markNotificationAsRead = asyncHandler(async (req, res) => {
  const { id } = req.params
  await NotificationService.markAsRead(id, req.user.id)
  res.json(new ApiResponse(200, {}, 'Notification marked as read'))
})

const clearAllNotifications = asyncHandler(async (req, res) => {
  await NotificationService.clearAll(req.user.id)
  res.json(new ApiResponse(200, {}, 'All notifications cleared'))
})

// ─── LOYALTY ──────────────────────────────────────────────────────
const getLoyaltyStatus = asyncHandler(async (req, res) => {
  const user = await userService.getProfile(req.user.id)
  const status = await PromoCodeService.getLoyaltyStatus(user)
  res.json(new ApiResponse(200, status))
})

export {
  forgotPassword, resetPassword,
  registerUser, loginUser, logoutUser,
  getUserProfile, updateUserProfile,
  bookAppointment, listAppointments,
    cancelAppointment, rescheduleAppointment, updateAppointmentAddress, requestRefund, resolveOverweight,
  createPaymentLink, verifyPayment,
  getActiveServices, getActiveClothingTypes, getActiveKgRates,
  googleAuthUser,
  changePassword, setPassword,
  getNotifications, markNotificationAsRead, clearAllNotifications,
  getLoyaltyStatus,
}