import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { HttpError } from '../lib/http-error.mjs'

export const SESSION_COOKIE = 'websolutions_session'
export const CSRF_COOKIE = 'websolutions_csrf'

export function cookieValue(req, name) {
  return (req.get('cookie') ?? '')
    .split(';')
    .map((item) => item.trim())
    .find((item) => item.startsWith(`${name}=`))
    ?.slice(name.length + 1)
}

export function setSessionCookie(res, token) {
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 30 * 24 * 60 * 60 * 1000,
  })
}

export function clearSessionCookie(res) {
  res.clearCookie(SESSION_COOKIE, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
  })
}

export function csrfProtection(req, _res, next) {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next()
  const csrfCookie = cookieValue(req, CSRF_COOKIE)
  const sessionCookie = cookieValue(req, SESSION_COOKIE)
  if (!csrfCookie && !sessionCookie) return next()
  const header = req.get('x-csrf-token') ?? ''
  const cookieBuffer = Buffer.from(csrfCookie ?? '')
  const headerBuffer = Buffer.from(header)
  if (!csrfCookie || cookieBuffer.length !== headerBuffer.length || !timingSafeEqual(cookieBuffer, headerBuffer)) {
    return next(new HttpError(403, 'CSRF_INVALID', 'The security token is missing or invalid. Refresh the page and try again.'))
  }
  return next()
}

export function requireAuth(store) {
  return async (req, _res, next) => {
    try {
      const authorization = req.get('authorization') ?? ''
      const match = /^Bearer ([0-9a-f-]{36})$/i.exec(authorization)
      const sessionCookie = cookieValue(req, SESSION_COOKIE)
      const token = sessionCookie ?? match?.[1]
      if (!token || !/^[0-9a-f-]{36}$/i.test(token)) {
        throw new HttpError(401, 'UNAUTHORIZED', 'A valid session is required.')
      }

      const session = typeof store.findSession === 'function'
        ? await store.findSession(token)
        : (await store.read('sessions')).find((item) =>
          item.tokenHash === createHash('sha256').update(token).digest('hex') || item.token === token,
        )
      const [user] = (await store.read('users')).filter((item) => item.id === session?.userId)
      if (!session || !user || (session.expiresAt && Date.parse(session.expiresAt) <= Date.now())) {
        throw new HttpError(401, 'UNAUTHORIZED', 'A valid session is required.')
      }
      req.authToken = token
      req.authFromCookie = Boolean(sessionCookie)
      req.user = { id: user.id, name: user.name, email: user.email, role: user.role ?? 'user' }
      next()
    } catch (error) {
      next(error)
    }
  }
}
