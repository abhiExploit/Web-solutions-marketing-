import 'dotenv/config'
import { createApp } from './app.mjs'
import { JsonStore } from './data/store.mjs'
import { PostgresStore } from './data/postgres-store.mjs'
import { createStripePaymentService } from './lib/stripe-payment-service.mjs'
import { createEmailService } from './lib/email-service.mjs'
import { seedAdminAccount } from './controllers/auth-controller.mjs'

const port = Number(process.env.PORT ?? 4000)
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT must be an integer between 1 and 65535.')
}

const production = process.env.NODE_ENV === 'production'
const frontendOriginSetting = process.env.FRONTEND_ORIGIN ?? 'http://localhost:3000'
const frontendOrigins = frontendOriginSetting
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean)
const dataFile = process.env.DATA_FILE ?? './backend/data/marketplace.json'
const uploadDir = process.env.UPLOAD_DIR ?? './backend/data/uploads'
const uploadPublicUrl = process.env.UPLOADS_PUBLIC_URL ?? 'http://localhost:4000/uploads/previews'
const avatarPublicUrl = process.env.AVATARS_PUBLIC_URL ?? new URL('/uploads/avatars', uploadPublicUrl).toString()
const databaseUrl = process.env.DATABASE_URL
const frontendBaseUrl = process.env.FRONTEND_BASE_URL ?? 'http://localhost:3000'
const oauthCallbackBaseUrl = process.env.OAUTH_CALLBACK_BASE_URL ?? 'http://localhost:4000/api/auth/oauth'
if (production && !databaseUrl) {
  throw new Error('DATABASE_URL must be configured in production. JSON storage is for local development only.')
}
if (production && (!frontendOrigins.length || !process.env.ADMIN_EMAIL?.trim() || !process.env.ADMIN_PASSWORD || !process.env.UPLOAD_DIR || !process.env.UPLOADS_PUBLIC_URL)) {
  throw new Error('FRONTEND_ORIGIN, ADMIN_EMAIL, ADMIN_PASSWORD, UPLOAD_DIR, and UPLOADS_PUBLIC_URL must be configured in production.')
}
if (production && frontendOrigins.some((origin) => new URL(origin).protocol !== 'https:')) {
  throw new Error('FRONTEND_ORIGIN values must use HTTPS in production.')
}
if (production && new URL(process.env.UPLOADS_PUBLIC_URL).protocol !== 'https:') {
  throw new Error('UPLOADS_PUBLIC_URL must use HTTPS in production.')
}
if (production && new URL(avatarPublicUrl).protocol !== 'https:') {
  throw new Error('AVATARS_PUBLIC_URL must use HTTPS in production.')
}
for (const provider of ['GOOGLE', 'GITHUB']) {
  const clientId = process.env[`${provider}_OAUTH_CLIENT_ID`]
  const clientSecret = process.env[`${provider}_OAUTH_CLIENT_SECRET`]
  if (Boolean(clientId) !== Boolean(clientSecret)) {
    throw new Error(`${provider}_OAUTH_CLIENT_ID and ${provider}_OAUTH_CLIENT_SECRET must both be configured.`)
  }
}
const oauthEnabled = Boolean(
  process.env.GOOGLE_OAUTH_CLIENT_ID || process.env.GITHUB_OAUTH_CLIENT_ID,
)
const stripeEnabled = Boolean(process.env.STRIPE_SECRET_KEY || process.env.STRIPE_WEBHOOK_SECRET)
if (process.env.STRIPE_CONNECT_COUNTRY && !/^[A-Za-z]{2}$/.test(process.env.STRIPE_CONNECT_COUNTRY.trim())) {
  throw new Error('STRIPE_CONNECT_COUNTRY must be a two-letter ISO country code.')
}
if (process.env.STRIPE_CONNECT_COUNTRY && !process.env.STRIPE_SECRET_KEY) {
  throw new Error('STRIPE_SECRET_KEY must be configured when STRIPE_CONNECT_COUNTRY is set.')
}
if (production && (oauthEnabled || stripeEnabled) && new URL(frontendBaseUrl).protocol !== 'https:') {
  throw new Error('FRONTEND_BASE_URL must use HTTPS in production when OAuth or Stripe is enabled.')
}
if (production && oauthEnabled && new URL(oauthCallbackBaseUrl).protocol !== 'https:') {
  throw new Error('OAUTH_CALLBACK_BASE_URL must use HTTPS in production.')
}
if (production && process.env.SMTP_HOST && (!process.env.PASSWORD_RESET_BASE_URL || new URL(process.env.PASSWORD_RESET_BASE_URL).protocol !== 'https:')) {
  throw new Error('PASSWORD_RESET_BASE_URL must use HTTPS in production when SMTP is enabled.')
}
const databaseSsl = process.env.DATABASE_SSL === 'true'
  ? { rejectUnauthorized: process.env.DATABASE_SSL_REJECT_UNAUTHORIZED !== 'false' }
  : false
const store = databaseUrl
  ? await PostgresStore.open(databaseUrl, { ssl: databaseSsl })
  : await JsonStore.open(dataFile)
await seedAdminAccount(store, {
  email: process.env.ADMIN_EMAIL,
  password: process.env.ADMIN_PASSWORD,
  name: process.env.ADMIN_NAME,
})
const paymentService = createStripePaymentService()
const emailService = createEmailService()
const oauthConfig = {
  google: {
    clientId: process.env.GOOGLE_OAUTH_CLIENT_ID,
    clientSecret: process.env.GOOGLE_OAUTH_CLIENT_SECRET,
    callbackUrl: `${oauthCallbackBaseUrl}/google/callback`,
  },
  github: {
    clientId: process.env.GITHUB_OAUTH_CLIENT_ID,
    clientSecret: process.env.GITHUB_OAUTH_CLIENT_SECRET,
    callbackUrl: `${oauthCallbackBaseUrl}/github/callback`,
  },
}
const app = createApp({
  store,
  frontendOrigins,
  uploadDir,
  uploadPublicUrl,
  avatarPublicUrl,
  paymentService,
  emailService,
  passwordResetBaseUrl: process.env.PASSWORD_RESET_BASE_URL,
  oauthConfig,
  frontendBaseUrl,
})

const server = app.listen(port, () => {
  console.log(`WebSolutions API listening on port ${port}`)
})

async function shutdown() {
  server.close(async (error) => {
    if (error) {
      console.error('Error while closing the API server.', error)
      process.exitCode = 1
    }
    if (typeof store.close === 'function') await store.close()
  })
}

process.once('SIGINT', shutdown)
process.once('SIGTERM', shutdown)
