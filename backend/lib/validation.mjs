import { invalid } from './http-error.mjs'

export function bodyObject(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw invalid('Request body must be a JSON object.')
  }
  return body
}

export function rejectUnknownFields(body, allowedFields) {
  const unknown = Object.keys(body).find((field) => !allowedFields.includes(field))
  if (unknown) throw invalid(`Field "${unknown}" is not allowed.`)
}

export function requiredString(value, field, { min = 1, max = 200 } = {}) {
  if (typeof value !== 'string') throw invalid(`${field} must be a string.`)
  const result = value.trim()
  if (result.length < min || result.length > max) {
    throw invalid(`${field} must be between ${min} and ${max} characters.`)
  }
  return result
}

export function emailAddress(value) {
  const email = requiredString(value, 'email', { max: 254 }).toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw invalid('email must be a valid email address.')
  return email
}

export function positiveAmount(value, field = 'amount', { allowZero = false } = {}) {
  if (typeof value !== 'number' || !Number.isFinite(value) || (allowZero ? value < 0 : value <= 0)) {
    throw invalid(`${field} must be a ${allowZero ? 'non-negative' : 'positive'} number.`)
  }
  return value
}

export function routeId(value, field = 'id') {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9 _-]{0,79}$/.test(value)) {
    throw invalid(`${field} is invalid.`)
  }
  return value
}

export function optionalQueryString(value, field, max = 100) {
  if (value === undefined) return ''
  return requiredString(value, field, { min: 0, max })
}
