export const PASSWORD_MESSAGE = 'Password must be 8+ characters with uppercase, lowercase, number, and special character'

export const isStrongPassword = (pw) =>
  typeof pw === 'string' && pw.length >= 8 && pw.length <= 100 &&
  /[A-Z]/.test(pw) && /[a-z]/.test(pw) && /[0-9]/.test(pw) && /[^A-Za-z0-9\s]/.test(pw)