import express from 'express'
import upload from '../middlewares/multer.js'
import { protect } from '../middlewares/auth.middleware.js'
import {
  logoutBranch,
  getBranchProfile,
  updateBranchProfile,
  getBranchAppointments,
  cancelAppointment,
  completeAppointment,
  getBranchDashboard,
  changeBranchAvailability,
  updateDeliveryStatus,
  releaseMachine,
  emailReceipt,
  confirmActualWeight,
  confirmPayment,
  createWalkInAppointment,
  lookupPhone,
  archiveAppointment,
  addStaff,
  getBranchStaff,
  deleteStaff,
  generateQrPayment,
  getQrPaymentStatus,
} from '../controllers/BranchController.js'
import {
  getAllPromoCodes,
  getPromoCodeById,
} from '../controllers/promoCodeController.js'
import {
  spinWheelForCustomer,
  getWheelSetup,
} from '../controllers/LuckyWheelController.js'

const branchRouter = express.Router()

// Public

// Protected
branchRouter.get('/profile',                 protect('branch'), getBranchProfile)
branchRouter.post('/update-profile',         protect('branch'), upload.single('image'), updateBranchProfile)
branchRouter.get('/appointments',            protect('branch'), getBranchAppointments)
branchRouter.post('/complete-appointment',   protect('branch'), completeAppointment)
branchRouter.post('/cancel-appointment',     protect('branch'), cancelAppointment)
branchRouter.get('/dashboard',               protect('branch'), getBranchDashboard)
branchRouter.post('/release-machine', protect('branch'), releaseMachine)
branchRouter.post('/update-delivery-status', protect('branch'), updateDeliveryStatus)
branchRouter.post('/email-receipt', protect('branch'), emailReceipt)
branchRouter.post('/change-availability',    protect('branch'), changeBranchAvailability)
branchRouter.post('/logout',                 protect('branch'), logoutBranch)
branchRouter.post('/create-walk-in',         protect('branch'), createWalkInAppointment)

// Staff Management
const branchAdminOnly = (req, res, next) => {
  if (req.user?.staffRole !== 'BRANCH_ADMIN')
    return res.status(403).json({ success: false, message: 'Only the Branch Admin can manage staff' })
  next()
}
branchRouter.post('/staff',    protect('branch'), branchAdminOnly, addStaff)
branchRouter.get('/staff',     protect('branch'), branchAdminOnly, getBranchStaff)
branchRouter.delete('/staff/:id', protect('branch'), branchAdminOnly, deleteStaff)

// Actual weight + payment
branchRouter.post('/confirm-actual-weight',  protect('branch'), confirmActualWeight)
branchRouter.post('/confirm-payment',        protect('branch'), confirmPayment)

// QR PAYMENT (WALK-IN)
branchRouter.post('/appointments/:appointmentId/qr-payment',        protect('branch'), generateQrPayment)
branchRouter.get('/appointments/:appointmentId/qr-payment/status',  protect('branch'), getQrPaymentStatus)

// Walk-in Phone Lookup
branchRouter.get('/lookup-phone/:phone',     protect('branch'), lookupPhone)

// ARCHIVE APPOINTMENT ROUTE
branchRouter.post('/archive-appointment',    protect('branch'), archiveAppointment)

// Lucky Wheel (walk-in staff spin)
branchRouter.get('/lucky-wheel/setup', protect('branch'), getWheelSetup)
branchRouter.post('/lucky-wheel/spin', protect('branch'), spinWheelForCustomer)

// Promo Codes (read-only)
branchRouter.get('/promo-codes',     protect('branch'), getAllPromoCodes)
branchRouter.get('/promo-codes/:id', protect('branch'), getPromoCodeById)

export default branchRouter