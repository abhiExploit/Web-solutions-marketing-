import cors from 'cors'
import express from 'express'
import path from 'node:path'
import { HttpError } from './lib/http-error.mjs'
import { createApiRouter } from './routes/api.mjs'

export function createApp({
  store,
  frontendOrigins = ['http://localhost:3000'],
  uploadDir = path.resolve('backend/data/uploads'),
  uploadPublicUrl = 'http://localhost:4000/uploads/previews',
  avatarPublicUrl = 'http://localhost:4000/uploads/avatars',
  paymentService = null,
  emailService = null,
  developmentEmailFallback = false,
  oauthConfig,
  frontendBaseUrl,
  fetchImpl,
}) {
  if (!store) throw new Error('createApp requires a data store.')
  const app = express()
  const allowedOrigins = new Set(frontendOrigins)

  app.disable('x-powered-by')
  app.use(cors({
    origin: (origin, callback) => callback(null, !origin || allowedOrigins.has(origin)),
    credentials: true,
  }))
  app.use('/api/payments/stripe/webhook', express.raw({ type: 'application/json', limit: '1mb' }))
  app.use(express.json({ limit: '100kb' }))
  app.use('/uploads/previews', express.static(path.join(uploadDir, 'previews'), { dotfiles: 'deny', index: false }))
  app.use('/uploads/avatars', express.static(path.join(uploadDir, 'avatars'), { dotfiles: 'deny', index: false }))
  app.use('/api', createApiRouter(store, {
    uploadDir,
    uploadPublicUrl,
    avatarPublicUrl,
    paymentService,
    emailService,
    developmentEmailFallback,
    oauthConfig,
    frontendBaseUrl,
    fetchImpl,
  }))
  app.use('/api', (_req, _res, next) => next(new HttpError(404, 'NOT_FOUND', 'API route not found.')))

  app.use((error, _req, res, _next) => {
    if (error instanceof SyntaxError && 'body' in error) {
      return res.status(400).json({ error: { code: 'INVALID_JSON', message: 'Request body must contain valid JSON.' } })
    }
    if (error.type === 'entity.too.large') {
      return res.status(413).json({ error: { code: 'PAYLOAD_TOO_LARGE', message: 'Request body exceeds the 100kb limit.' } })
    }
    if (error instanceof HttpError) {
      return res.status(error.status).json({ error: { code: error.code, message: error.message } })
    }
    if (error.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ error: { code: 'FILE_TOO_LARGE', message: 'Uploaded file exceeds the maximum permitted size.' } })
    }
    if (error.code === 'LIMIT_FILE_COUNT' || error.code === 'LIMIT_UNEXPECTED_FILE') {
      return res.status(400).json({ error: { code: 'INVALID_FILE', message: 'Only one archive and one preview image may be uploaded.' } })
    }
    console.error(error)
    return res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'An unexpected server error occurred.' } })
  })

  return app
}
