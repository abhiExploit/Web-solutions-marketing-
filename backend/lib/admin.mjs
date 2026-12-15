export function isAdmin(user) {
  if (user?.role === 'admin') return true
  const configuredEmails = [
    process.env.ADMIN_EMAIL,
    ...(process.env.ADMIN_EMAILS ?? '').split(','),
  ]
    .map((email) => email?.trim().toLowerCase())
    .filter(Boolean)
  return configuredEmails.includes(user?.email?.toLowerCase())
}
