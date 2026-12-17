import { useContext, useState } from 'react'
import { AdminContext } from '../../context/AdminContext'
import axios from 'axios'

const inputClass = 'border border-blue-200 px-3 py-2 text-sm outline-none focus:border-blue-500'

const ChangeEmailForm = () => {
  const { aToken, backendUrl } = useContext(AdminContext)
  const [newEmail, setNewEmail] = useState('')
  const [currentPassword, setCurrentPassword] = useState('')
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [loading, setLoading] = useState(false)

  const submit = async (e) => {
    e.preventDefault()
    setError('')
    setSuccess('')
    if (!newEmail || !currentPassword) {
      setError('Please fill in all fields')
      return
    }
    setLoading(true)
    try {
      const { data } = await axios.patch(
        `${backendUrl}/api/admin/change-email`,
        { newEmail, currentPassword },
        { headers: { Authorization: `Bearer ${aToken}` } }
      )
      setSuccess(data?.message || 'Email changed successfully')
      setNewEmail('')
      setCurrentPassword('')
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to change email')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className='mt-8'>
      <h2 className='font-sans font-black text-neutral-800 text-lg mb-1'>Change Email</h2>
      <p className='text-sm text-neutral-500 mb-6'>Update the Super Admin login email.</p>

      <form onSubmit={submit} className='bg-white border border-blue-100 p-6 flex flex-col gap-4'>
        <div className='flex flex-col gap-1'>
          <label className='text-xs font-semibold text-neutral-600'>New email</label>
          <input type='email' value={newEmail} maxLength={100} autoComplete='email'
            onChange={(e) => setNewEmail(e.target.value)} className={inputClass} />
        </div>
        <div className='flex flex-col gap-1'>
          <label className='text-xs font-semibold text-neutral-600'>Current password</label>
          <input type='password' value={currentPassword} maxLength={100} autoComplete='current-password'
            onChange={(e) => setCurrentPassword(e.target.value)} className={inputClass} />
        </div>

        {error && <p className='text-sm text-red-600 bg-red-50 border border-red-200 px-3 py-2'>{error}</p>}
        {success && <p className='text-sm text-green-700 bg-green-50 border border-green-200 px-3 py-2'>{success}</p>}

        <div className='flex justify-end pt-1'>
          <button type='submit' disabled={loading}
            className='bg-blue-600 text-white text-xs font-bold uppercase tracking-widest px-5 py-2.5 disabled:opacity-60'>
            {loading ? 'Saving...' : 'Save'}
          </button>
        </div>
      </form>
    </div>
  )
}

export default ChangeEmailForm