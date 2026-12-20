import { Router } from 'express'
import multer from 'multer'
import { rateLimit } from 'express-rate-limit'
import { HttpError } from '../lib/http-error.mjs'
import { createAuthController } from '../controllers/auth-controller.mjs'
import { createCatalogController } from '../controllers/catalog-controller.mjs'
import { createMarketController } from '../controllers/market-controller.mjs'
import { randomBytes } from 'node:crypto'
import { cookieValue, CSRF_COOKIE, requireAuth, csrfProtection } from '../middleware/auth.mjs'

const route = (handler) => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next)

export function createApiRouter(store, {
  uploadDir,
  uploadPublicUrl,
  avatarPublicUrl,
  paymentService,
  emailService,
  developmentEmailFallback,
  oauthConfig,
  frontendBaseUrl,
  fetchImpl,
}) {
  const router = Router()
  router.use(csrfProtection)
  const auth = createAuthController(store, {
    emailService,
    developmentEmailFallback,
    oauthConfig,
    frontendBaseUrl,
    fetchImpl,
    uploadDir,
    avatarPublicUrl,
  })
  const catalog = createCatalogController(store)
  const market = createMarketController(store, { uploadDir, uploadPublicUrl, paymentService, emailService, frontendBaseUrl })
  const authenticated = requireAuth(store)
  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: { code: 'RATE_LIMITED', message: 'Too many authentication attempts. Try again later.' } },
  })
  const apiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 300,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
  })
  const uploadLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: 20,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: { code: 'RATE_LIMITED', message: 'Upload limit reached. Try again later.' } },
  })
  const messageLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: 60,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: { code: 'RATE_LIMITED', message: 'Message limit reached. Try again later.' } },
  })
  const payoutLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: { code: 'RATE_LIMITED', message: 'Payout request limit reached. Try again later.' } },
  })
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 50 * 1024 * 1024, files: 2 },
    fileFilter: (_req, file, callback) => {
      const extension = file.originalname.toLowerCase()
      const validArchive = file.fieldname === 'archive' && /\.(zip|rar)$/.test(extension)
      const validPreview = file.fieldname === 'preview' && /\.(png|jpe?g)$/.test(extension)
      if (!validArchive && !validPreview) {
        callback(new HttpError(400, 'INVALID_FILE', 'Upload a ZIP/RAR archive and an optional PNG/JPEG preview.'))
        return
      }
      callback(null, true)
    },
  })
  const messageAttachment = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 10 * 1024 * 1024, files: 1 },
    fileFilter: (_req, file, callback) => {
      const extension = file.originalname.toLowerCase()
      const allowed = (
        file.fieldname === 'attachment' &&
        ((/\.(png|jpe?g)$/.test(extension) && ['image/png', 'image/jpeg'].includes(file.mimetype)) ||
          (/\.pdf$/.test(extension) && file.mimetype === 'application/pdf'))
      )
      if (!allowed) {
        callback(new HttpError(400, 'INVALID_FILE', 'Attach a PNG, JPEG, or PDF file no larger than 10MB.'))
        return
      }
      callback(null, true)
    },
  })
  const avatar = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024, files: 1 },
    fileFilter: (_req, file, callback) => {
      const extension = file.originalname.toLowerCase()
      const valid = (
        file.fieldname === 'avatar' &&
        /\.(png|jpe?g|webp)$/.test(extension) &&
        ['image/png', 'image/jpeg', 'image/webp'].includes(file.mimetype)
      )
      if (!valid) {
        callback(new HttpError(400, 'INVALID_FILE', 'Upload a PNG, JPEG, or WebP image no larger than 5MB.'))
        return
      }
      callback(null, true)
    },
  })

  router.post('/payments/stripe/webhook', route(market.stripeWebhook))
  router.use(apiLimiter)
  router.get('/health', route(async (_req, res) => {
    if (typeof store.healthCheck === 'function') await store.healthCheck()
    res.json({ status: 'ok' })
  }))
  router.get('/auth/csrf', (req, res) => {
    const token = cookieValue(req, CSRF_COOKIE) ?? randomBytes(32).toString('base64url')
    res.cookie(CSRF_COOKIE, token, {
      httpOnly: false,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: 30 * 24 * 60 * 60 * 1000,
    })
    res.set('Cache-Control', 'no-store')
    res.json({ token })
  })
  router.get('/payments/config', (_req, res) => res.json({
    stripeEnabled: Boolean(paymentService),
    methods: paymentService?.getSupportedPaymentMethods?.() ?? (paymentService ? ['card'] : []),
  }))

  router.post('/auth/signup', authLimiter, route(auth.signup))
  router.post('/auth/login', authLimiter, route(auth.login))
  router.post('/auth/forgot-password', authLimiter, route(auth.forgotPassword))
  router.post('/auth/reset-password', authLimiter, route(auth.resetPassword))
  router.get('/auth/providers', route(auth.oauthProviders))
  router.get('/auth/oauth/:provider/start', authLimiter, route(auth.startOAuth))
  router.get('/auth/oauth/:provider/callback', authLimiter, route(auth.finishOAuth))
  router.post('/auth/oauth/exchange', authLimiter, route(auth.exchangeOAuthCode))
  router.post('/auth/logout', authenticated, route(auth.logout))

  // User profile
  router.get('/auth/me', authenticated, route(auth.me))
  router.patch('/auth/me', authenticated, route(auth.updateMe))
  router.get('/auth/profile', authenticated, route(auth.profile))
  router.patch('/auth/profile', authenticated, route(auth.updateProfile))
  router.post('/auth/profile/avatar', authenticated, uploadLimiter, avatar.single('avatar'), route(auth.uploadAvatar))
  router.patch('/auth/preferences', authenticated, route(auth.updatePreferences))
  router.post('/auth/me/change-password', authenticated, authLimiter, route(auth.changePassword))
  router.delete('/auth/me', authenticated, route(auth.deleteMe))

  // Real-time SSE stream
  router.get('/events', authenticated, market.eventStream)

  router.get('/templates', route(catalog.templates))
  router.get('/templates/:id', route(catalog.template))
  router.get('/templates/:id/download', authenticated, route(market.downloadTemplate))
  router.get('/templates/:id/reviews', route(market.templateReviews))
  router.post('/templates/:id/reviews', authenticated, route(market.submitReview))
  router.delete('/templates/:id/reviews/mine', authenticated, route(market.deleteReview))
  router.get('/freelancers', route(catalog.freelancers))
  router.get('/freelancers/:id', route(catalog.freelancer))

  router.get('/dashboard', authenticated, route(market.dashboard))
  router.get('/orders', authenticated, route(market.orders))
  router.get('/orders/:id', authenticated, route(market.order))
  router.post('/orders', authenticated, route(market.createOrder))

  router.get('/conversations', authenticated, route(market.conversations))
  router.post('/conversations', authenticated, route(market.startConversation))
  router.get('/conversations/:id/messages', authenticated, route(market.messages))
  router.get('/conversations/:id/messages/:messageId/attachment', authenticated, route(market.downloadMessageAttachment))
  router.post('/conversations/:id/messages', authenticated, messageLimiter, messageAttachment.single('attachment'), route(market.sendMessage))

  router.get('/seller/templates', authenticated, route(market.sellerTemplates))
  router.get('/seller/templates/:id', authenticated, route(market.sellerTemplate))
  router.patch('/seller/templates/:id', authenticated, route(market.updateSellerTemplate))
  router.post('/seller/templates', authenticated, uploadLimiter, upload.fields([{ name: 'archive', maxCount: 1 }, { name: 'preview', maxCount: 1 }]), route(market.createSellerTemplate))
  router.get('/seller/wallet', authenticated, route(market.wallet))
  router.post('/seller/payouts/onboarding', authenticated, payoutLimiter, route(market.payoutOnboarding))
  router.post('/seller/withdrawals', authenticated, payoutLimiter, route(market.withdraw))
  router.post('/seller/withdrawals/:id/retry', authenticated, payoutLimiter, route(market.retryWithdrawal))

  router.get('/admin/summary', authenticated, route(market.adminSummary))
  router.get('/admin/users', authenticated, route(market.adminUsers))
  router.patch('/admin/users/:id', authenticated, route(auth.updateAdminUser))
  router.get('/admin/orders', authenticated, route(market.adminOrders))
  router.get('/admin/templates', authenticated, route(market.adminTemplates))
  router.patch('/admin/templates/:id', authenticated, route(market.moderateTemplate))

  return router
}
