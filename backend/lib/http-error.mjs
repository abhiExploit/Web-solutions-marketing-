export class HttpError extends Error {
  constructor(status, code, message) {
    super(message)
    this.status = status
    this.code = code
  }
}

export function notFound(message = 'Resource not found.') {
  return new HttpError(404, 'NOT_FOUND', message)
}

export function invalid(message) {
  return new HttpError(400, 'INVALID_INPUT', message)
}
