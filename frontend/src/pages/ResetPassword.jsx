import { useState } from 'react'
import { isStrongPassword, PASSWORD_MESSAGE } from '../utils/passwordRule'
import { useParams, useNavigate, Link } from 'react-router-dom'
import axios from 'axios'
import { toast } from 'react-toastify'

// ─── Max length for password fields ─────────────────────────────────
const MAX_PASSWORD = 100

// ─── Sanitizer: just enforces length cap ────────────────────────────
const sanitizePassword = (v) => String(v || '').slice(0, MAX_PASSWORD)

// Eye icons (same as Login)
const EyeOpen = () => (
  <svg xmlns='http://www.w3.org/2000/svg' width='16' height='16' viewBox='0 0 24 24' fill='none'
    stroke='currentColor' strokeWidth='2' strokeLinecap='round' strokeLinejoin='round'>
    <path d='M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z' />
    <circle cx='12' cy='12' r='3' />
  </svg>
)
const EyeClosed = () => (
  <svg xmlns='http://www.w3.org/2000/svg' width='16' height='16' viewBox='0 0 24 24' fill='none'
    stroke='currentColor' strokeWidth='2' strokeLinecap='round' strokeLinejoin='round'>
    <path d='M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94' />
    <path d='M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19' />
    <line x1='1' y1='1' x2='23' y2='23' />
  </svg>
)

const inputCls = 'w-full px-4 py-3 border border-blue-100 font-sans text-sm text-neutral-700 placeholder-neutral-300 focus:outline-none focus:border-blue-400 transition-colors bg-white'

const PasswordInput = ({ value, onChange, placeholder, max }) => {
  const [show, setShow] = useState(false)
  return (
    <div className='relative'>
      <input
        className={inputCls}
        type={show ? 'text' : 'password'}
        value={value}
        onChange={onChange}
        placeholder={placeholder}
        maxLength={max}
        onDrop={e => e.preventDefault()}
        style={{ paddingRight: '2.75rem' }}
        autoComplete='new-password'
        required
      />
      <button
        type='button'
        onClick={() => setShow(s => !s)}
        className='absolute right-3 top-1/2 -translate-y-1/2 text-blue-300 hover:text-blue-500 transition-colors focus:outline-none'
        tabIndex={-1}
      >
        {show ? <EyeOpen /> : <EyeClosed />}
      </button>
    </div>
  )
}

export default function ResetPassword() {
  const { token }   = useParams()
  const navigate    = useNavigate()
  const [password,  setPassword]  = useState('')
  const [confirm,   setConfirm]   = useState('')
  const [loading,   setLoading]   = useState(false)
  const [done,      setDone]      = useState(false)

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (!password.trim())               return toast.error('Please enter a new password.')
    if (password.length > MAX_PASSWORD) return toast.error(`Password cannot exceed ${MAX_PASSWORD} characters.`)
    if (!confirm.trim())                return toast.error('Please confirm your password.')
    if (password !== confirm)           return toast.error('Passwords do not match.')
    if (!isStrongPassword(password))            return toast.error(PASSWORD_MESSAGE)

    setLoading(true)
    try {
      const isAdmin = new URLSearchParams(window.location.search).get('type') === 'admin'
      await axios.post(`/api/${isAdmin ? 'admin' : 'user'}/reset-password/${token}`, { password })
      setDone(true)
      toast.success('Password reset! Redirecting to login...')
      setTimeout(() => navigate('/login'), 2500)
    } catch (err) {
      toast.error(err.response?.data?.message || 'Link is invalid or has expired.')
    } finally {
      setLoading(false)
    }
  }

  const counterCls = (len) =>
    `ml-1 ${len >= MAX_PASSWORD ? 'text-amber-500 font-semibold' : 'text-blue-300/60 font-normal'}`

  return (
    <div
      style={{ fontFamily: "'Georgia', serif" }}
      className='bg-white min-h-[80vh] flex items-center justify-center px-4 py-14'
    >
      <div className='w-full max-w-sm mx-auto'>

        {/* Header */}
        <div className='mb-8 text-center'>
          <span className='uppercase tracking-[0.35em] text-[10px] text-blue-400 font-sans block mb-3 font-bold'>
            {done ? 'Success' : ''}
          </span>
          <div className='h-px bg-blue-100 mb-7' />
          <h1
            className='leading-none text-blue-900'
            style={{ fontSize: 'clamp(28px, 4vw, 44px)', fontWeight: 700, letterSpacing: '-0.03em' }}
          >
            {done ? 'Password Reset.' : 'Set New Password.'}
          </h1>
          <p className='font-sans text-sm text-neutral-400 mt-3'>
            {done
              ? 'Redirecting you to login...'
              : `Enter and confirm your new password (max ${MAX_PASSWORD}).`}
          </p>
        </div>

        {/* Card */}
        <div className='bg-white border border-blue-100 shadow-sm p-8'>

          {!done && (
            <form onSubmit={handleSubmit} className='flex flex-col gap-5'>
              <div className='flex flex-col gap-1.5'>
                <label className='uppercase tracking-[0.35em] text-[10px] text-blue-400 font-sans flex items-center justify-between'>
                  <span>New Password</span>
                  <span className={counterCls(password.length)}>({password.length}/{MAX_PASSWORD})</span>
                </label>
                <PasswordInput
                  value={password}
                  onChange={e => setPassword(sanitizePassword(e.target.value))}
                  placeholder='Min. 8 characters'
                  max={MAX_PASSWORD}
                />
              </div>

              <div className='flex flex-col gap-1.5'>
                <label className='uppercase tracking-[0.35em] text-[10px] text-blue-400 font-sans flex items-center justify-between'>
                  <span>Confirm Password</span>
                  <span className={counterCls(confirm.length)}>({confirm.length}/{MAX_PASSWORD})</span>
                </label>
                <PasswordInput
                  value={confirm}
                  onChange={e => setConfirm(sanitizePassword(e.target.value))}
                  placeholder='Repeat your password'
                  max={MAX_PASSWORD}
                />
                {confirm && confirm !== password && (
                  <p className='font-sans text-[10px] text-red-400 uppercase tracking-widest'>Passwords do not match</p>
                )}
                {confirm && confirm === password && (
                  <p className='font-sans text-[10px] text-green-500 uppercase tracking-widest'>Passwords match ✓</p>
                )}
              </div>

              <button
                type='submit'
                disabled={loading}
                className='group relative overflow-hidden bg-blue-600 text-white mt-2 py-3.5 font-sans text-xs tracking-widest uppercase font-bold inline-flex items-center justify-center gap-3 disabled:opacity-60'
                style={{ clipPath: 'polygon(0 0, calc(100% - 10px) 0, 100% 10px, 100% 100%, 0 100%)' }}
              >
                <span className='relative z-10'>{loading ? 'Saving...' : 'Reset Password'}</span>
                {!loading && <span className='relative z-10 group-hover:translate-x-1 transition-transform duration-300'>→</span>}
                <div className='absolute inset-0 bg-blue-800 translate-x-full group-hover:translate-x-0 transition-transform duration-300 ease-out' />
              </button>
            </form>
          )}

          {done && (
            <div className='text-center py-4'>
              <div className='inline-flex items-center justify-center w-14 h-14 rounded-full bg-green-50 border border-green-200 mb-5'>
                <svg xmlns='http://www.w3.org/2000/svg' className='w-7 h-7 text-green-500' fill='none' viewBox='0 0 24 24' stroke='currentColor' strokeWidth={2.5}>
                  <path strokeLinecap='round' strokeLinejoin='round' d='M5 13l4 4L19 7' />
                </svg>
              </div>
              <p className='font-sans text-sm text-neutral-500 mb-6'>
                Your password has been updated successfully.
              </p>
              <Link
                to='/login'
                className='inline-block bg-blue-600 text-white py-3 px-6 font-sans text-xs tracking-widest uppercase font-bold hover:bg-blue-700 transition-colors'
                style={{ clipPath: 'polygon(0 0, calc(100% - 10px) 0, 100% 10px, 100% 100%, 0 100%)' }}
              >
                Back to Login
              </Link>
            </div>
          )}

          {!done && (
            <>
              <div className='h-px bg-blue-100 my-6' />
              <p className='font-sans text-sm text-neutral-400 text-center'>
                Remembered your password?{' '}
                <Link to='/login' className='text-blue-500 hover:text-blue-700 cursor-pointer transition-colors'>
                  Back to Login
                </Link>
              </p>
            </>
          )}

        </div>

      </div>
    </div>
  )
}