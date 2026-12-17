// frontend/src/pages/admin/ChangePassword.jsx
import { useContext, useState } from 'react'
import { isStrongPassword, PASSWORD_MESSAGE } from '../../utils/passwordRule'
import { AdminContext } from '../../context/AdminContext'
import axios from 'axios'
import ChangeEmailForm from '../../components/admin/ChangeEmailForm'

// ─── Max length for password fields ─────────────────────────────────
const MAX_PASSWORD_LENGTH = 100

// ─── Sanitizer: just enforces the length cap ────────────────────────
const sanitizePassword = (v) => String(v ?? '').slice(0, MAX_PASSWORD_LENGTH)

const ChangePassword = () => {
  const { aToken, backendUrl } = useContext(AdminContext)

  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPw, setShowPw] = useState(false)
  const [pwError, setPwError] = useState('')
  const [pwSuccess, setPwSuccess] = useState('')
  const [pwLoading, setPwLoading] = useState(false)

  const submitPassword = async (e) => {
    e.preventDefault()
    setPwError('')
    setPwSuccess('')

    if (!currentPassword || !newPassword || !confirmPassword) {
      setPwError('Please fill in all fields')
      return
    }
    if (currentPassword.length > MAX_PASSWORD_LENGTH ||
        newPassword.length > MAX_PASSWORD_LENGTH ||
        confirmPassword.length > MAX_PASSWORD_LENGTH) {
      setPwError(`Password cannot exceed ${MAX_PASSWORD_LENGTH} characters`)
      return
    }
    if (!isStrongPassword(newPassword)) {
      setPwError(PASSWORD_MESSAGE)
      return
    }
    if (newPassword !== confirmPassword) {
      setPwError('New password and confirmation do not match')
      return
    }
    if (newPassword === currentPassword) {
      setPwError('New password must be different from the current password')
      return
    }

    setPwLoading(true)
    try {
      const { data } = await axios.patch(
        `${backendUrl}/api/admin/change-password`,
        { currentPassword, newPassword },
        { headers: { Authorization: `Bearer ${aToken}` } }
      )
      setPwSuccess(data?.message || 'Password changed successfully')
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
    } catch (error) {
      setPwError(error.response?.data?.message || 'Failed to change password')
    } finally {
      setPwLoading(false)
    }
  }

  // ─── Change handlers with length cap ──────────────────────────────
  const handleCurrentChange = (e) => {
    setCurrentPassword(sanitizePassword(e.target.value))
    if (pwError) setPwError('')
    if (pwSuccess) setPwSuccess('')
  }
  const handleNewChange = (e) => {
    setNewPassword(sanitizePassword(e.target.value))
    if (pwError) setPwError('')
    if (pwSuccess) setPwSuccess('')
  }
  const handleConfirmChange = (e) => {
    setConfirmPassword(sanitizePassword(e.target.value))
    if (pwError) setPwError('')
    if (pwSuccess) setPwSuccess('')
  }

  // ─── Live counter helper ─────────────────────────────────────────
  const counterClass = (len) =>
    `font-normal ml-1 ${len >= MAX_PASSWORD_LENGTH ? 'text-amber-500 font-semibold' : 'text-neutral-300'}`

  return (
    <div className='w-full p-6'>
      <div className='max-w-md'>
        <h1 className='font-sans font-black text-neutral-800 text-lg mb-1'>Change Password</h1>
        <p className='text-sm text-neutral-500 mb-6'>
          Update the Super Admin password. Use 8+ characters with uppercase, lowercase, number, and symbol (max {MAX_PASSWORD_LENGTH}).
        </p>

        <form onSubmit={submitPassword} className='bg-white border border-blue-100 p-6 flex flex-col gap-4'>
          <div className='flex flex-col gap-1'>
            <label className='text-xs font-semibold text-neutral-600'>
              Current password
              <span className={counterClass(currentPassword.length)}>
                ({currentPassword.length}/{MAX_PASSWORD_LENGTH})
              </span>
            </label>
            <input
              type={showPw ? 'text' : 'password'}
              value={currentPassword}
              maxLength={MAX_PASSWORD_LENGTH}
              onChange={handleCurrentChange}
              onDrop={e => e.preventDefault()}
              autoComplete='current-password'
              className='border border-blue-200 px-3 py-2 text-sm outline-none focus:border-blue-500'
            />
          </div>

          <div className='flex flex-col gap-1'>
            <label className='text-xs font-semibold text-neutral-600'>
              New password (min. 8 characters)
              <span className={counterClass(newPassword.length)}>
                ({newPassword.length}/{MAX_PASSWORD_LENGTH})
              </span>
            </label>
            <input
              type={showPw ? 'text' : 'password'}
              value={newPassword}
              maxLength={MAX_PASSWORD_LENGTH}
              onChange={handleNewChange}
              onDrop={e => e.preventDefault()}
              autoComplete='new-password'
              className='border border-blue-200 px-3 py-2 text-sm outline-none focus:border-blue-500'
            />
          </div>

          <div className='flex flex-col gap-1'>
            <label className='text-xs font-semibold text-neutral-600'>
              Confirm new password
              <span className={counterClass(confirmPassword.length)}>
                ({confirmPassword.length}/{MAX_PASSWORD_LENGTH})
              </span>
            </label>
            <input
              type={showPw ? 'text' : 'password'}
              value={confirmPassword}
              maxLength={MAX_PASSWORD_LENGTH}
              onChange={handleConfirmChange}
              onDrop={e => e.preventDefault()}
              autoComplete='new-password'
              className='border border-blue-200 px-3 py-2 text-sm outline-none focus:border-blue-500'
            />
            {confirmPassword.length > 0 && confirmPassword !== newPassword && (
              <p className='text-[10px] text-red-400 uppercase tracking-widest mt-0.5'>Passwords do not match</p>
            )}
            {confirmPassword.length > 0 && confirmPassword === newPassword && (
              <p className='text-[10px] text-green-500 uppercase tracking-widest mt-0.5'>Passwords match</p>
            )}
          </div>

          <label className='flex items-center gap-2 text-xs text-neutral-600 cursor-pointer select-none'>
            <input
              type='checkbox'
              checked={showPw}
              onChange={(e) => setShowPw(e.target.checked)}
            />
            Show passwords
          </label>

          {pwError && (
            <p className='text-sm text-red-600 bg-red-50 border border-red-200 px-3 py-2'>{pwError}</p>
          )}
          {pwSuccess && (
            <p className='text-sm text-green-700 bg-green-50 border border-green-200 px-3 py-2'>{pwSuccess}</p>
          )}

          <div className='flex justify-end pt-1'>
            <button
              type='submit'
              disabled={pwLoading}
              className='bg-blue-600 text-white text-xs font-bold uppercase tracking-widest px-5 py-2.5 disabled:opacity-60'
            >
              {pwLoading ? 'Saving...' : 'Save'}
            </button>
          </div>
        </form>
        <ChangeEmailForm />
      </div>
    </div>
  )
}

export default ChangePassword