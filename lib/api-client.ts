const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api'
const TOKEN_KEY = 'websolutions-token'
const USER_KEY = 'websolutions-user'
let csrfToken: string | null = null

export type AuthUser = { name: string; email: string; avatarUrl?: string; role?: 'user' | 'admin' }

export function apiUrl(path: string) {
  return `${API_BASE_URL}${path}`
}

export type ApiErrorResponse = {
  error?: {
    code?: string
    message?: string
  }
}

export function getAuthToken() {
  return typeof window === 'undefined' ? null : window.localStorage.getItem(TOKEN_KEY)
}

export function setAuthToken(token: string | null) {
  if (typeof window === 'undefined') return
  if (token) window.localStorage.setItem(TOKEN_KEY, token)
  else window.localStorage.removeItem(TOKEN_KEY)
}

export function getAuthUser() {
  if (typeof window === 'undefined') return null
  const value = window.localStorage.getItem(USER_KEY)
  if (!value) return null
  try {
    return JSON.parse(value) as AuthUser
  } catch {
    return null
  }
}

export function setAuthUser(user: AuthUser | null) {
  if (typeof window === 'undefined') return
  if (user) window.localStorage.setItem(USER_KEY, JSON.stringify(user))
  else window.localStorage.removeItem(USER_KEY)
}

export type ServerEvent = {
  type: string
  conversationId?: string
  orderId?: string
  message?: {
    id: string
    from: 'me' | 'them'
    text: string
    time: string
    attachment?: { name: string; size: number; url: string }
  }
}

export async function streamServerEvents(onEvent: (event: ServerEvent) => void, signal: AbortSignal, onOpen?: () => void) {
  const headers = new Headers()
  const token = getAuthToken()
  if (token) headers.set('authorization', `Bearer ${token}`)

  const response = await fetch(apiUrl('/events'), { headers, credentials: 'include', signal })
  if (!response.ok) {
    const data = await response.json().catch(() => null) as ApiErrorResponse | null
    throw new Error(data?.error?.message ?? `Live updates failed (${response.status}).`)
  }
  if (!response.body) throw new Error('The server does not support live updates.')
  onOpen?.()

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) return
      buffer += decoder.decode(value, { stream: true })
      const frames = buffer.split(/\r?\n\r?\n/)
      buffer = frames.pop() ?? ''
      for (const frame of frames) {
        const data = frame.split(/\r?\n/)
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5).trimStart())
          .join('\n')
        if (data) onEvent(JSON.parse(data) as ServerEvent)
      }
    }
  } finally {
    reader.releaseLock()
  }
}

export async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers)
  const token = getAuthToken()
  const method = (init.method ?? 'GET').toUpperCase()
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) && typeof window !== 'undefined') {
    csrfToken = await getCsrfToken()
    headers.set('x-csrf-token', csrfToken)
  }
  if (token) headers.set('authorization', `Bearer ${token}`)
  if (init.body && !(init.body instanceof FormData) && !headers.has('content-type')) {
    headers.set('content-type', 'application/json')
  }

  let response: Response
  try {
    response = await fetch(apiUrl(path), { ...init, headers, credentials: 'include' })
  } catch {
    throw new Error('Could not reach the API. Make sure the backend is running.')
  }

  const data = await response.json().catch(() => null) as T | ApiErrorResponse | null
  if (!response.ok) {
    const errorData = data as ApiErrorResponse | null
    throw new Error(errorData?.error?.message ?? `Request failed (${response.status}).`)
  }
  return data as T
}

export async function apiDownload(path: string) {
  const headers = new Headers()
  const token = getAuthToken()
  if (token) headers.set('authorization', `Bearer ${token}`)

  const response = await fetch(apiUrl(path), { headers, credentials: 'include' })
  if (!response.ok) {
    const data = await response.json().catch(() => null) as ApiErrorResponse | null
    throw new Error(data?.error?.message ?? `Download failed (${response.status}).`)
  }
  const disposition = response.headers.get('content-disposition') ?? ''
  const filename = /filename="([^"]+)"/i.exec(disposition)?.[1]
  return { blob: await response.blob(), filename }
}

async function getCsrfToken() {
  if (csrfToken) return csrfToken
  let response: Response
  try {
    response = await fetch(apiUrl('/auth/csrf'), { credentials: 'include', cache: 'no-store' })
  } catch {
    throw new Error('Could not reach the API. Make sure the backend is running.')
  }
  const data = await response.json() as { token?: string }
  if (!response.ok || !data.token) throw new Error('Could not initialize the security token. Refresh the page and try again.')
  return data.token
}

export function jsonBody(value: unknown) {
  return JSON.stringify(value)
}
