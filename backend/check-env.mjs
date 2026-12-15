#!/usr/bin/env node
/**
 * WebSolutions – Pre-flight production check
 *
 * Run before starting the server to catch misconfiguration early:
 *   node backend/check-env.mjs
 *
 * Exit 0 = all required vars present and sane.
 * Exit 1 = one or more problems found (details printed to stderr).
 */

import 'dotenv/config'

const errors = []
const warnings = []
const ok = []

function require(name, description) {
  const val = process.env[name]
  if (!val || !val.trim()) {
    errors.push(`MISSING  ${name}  — ${description}`)
  } else {
    ok.push(`OK       ${name}`)
  }
  return val
}

function optional(name, description) {
  const val = process.env[name]
  if (!val || !val.trim()) {
    warnings.push(`OPTIONAL ${name}  — ${description}`)
  } else {
    ok.push(`OK       ${name}`)
  }
  return val
}

function requireHttps(name, val) {
  if (val && !val.startsWith('https://')) {
    errors.push(`INSECURE ${name}  — must use https:// in production (got: ${val})`)
  }
}

const isProduction = process.env.NODE_ENV === 'production'

// ── Always required ──────────────────────────────────────────────────────────
const frontendOrigin = require('FRONTEND_ORIGIN', 'Comma-separated CORS origins')
const frontendBase   = require('FRONTEND_BASE_URL', 'Base URL for OAuth & email links')
const adminEmail     = isProduction
  ? require('ADMIN_EMAIL', 'Email for the bootstrapped admin account')
  : optional('ADMIN_EMAIL', 'Email for the bootstrapped admin account')
const adminPassword  = isProduction
  ? require('ADMIN_PASSWORD', 'Password for the bootstrapped admin account')
  : optional('ADMIN_PASSWORD', 'Password for the bootstrapped admin account')
optional('ADMIN_NAME', 'Display name for the bootstrapped admin account')
if (Boolean(adminEmail) !== Boolean(adminPassword)) {
  errors.push('CONFLICT  ADMIN_EMAIL and ADMIN_PASSWORD must both be set or both be empty')
}

// ── Database ─────────────────────────────────────────────────────────────────
const dbUrl = isProduction
  ? require('DATABASE_URL', 'PostgreSQL connection string (required in production)')
  : optional('DATABASE_URL', 'PostgreSQL connection string (falls back to JSON file in dev)')

if (dbUrl) ok.push('OK       DATABASE_URL (format looks valid)')

// ── HTTPS checks (production only) ───────────────────────────────────────────
if (isProduction) {
  requireHttps('FRONTEND_ORIGIN', frontendOrigin)
  requireHttps('FRONTEND_BASE_URL', frontendBase)
  require('UPLOAD_DIR', 'Path to persistent upload volume')
  require('UPLOADS_PUBLIC_URL', 'Public HTTPS base URL for uploaded preview images')
  requireHttps('UPLOADS_PUBLIC_URL', process.env.UPLOADS_PUBLIC_URL)
}

// ── Stripe ───────────────────────────────────────────────────────────────────
const stripeKey     = optional('STRIPE_SECRET_KEY', 'Stripe secret key (payments disabled without this)')
const stripeWebhook = optional('STRIPE_WEBHOOK_SECRET', 'Stripe webhook secret')

if (Boolean(stripeKey) !== Boolean(stripeWebhook)) {
  errors.push('CONFLICT  STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET must both be set or both be empty')
}

const connectCountry = optional('STRIPE_CONNECT_COUNTRY', 'Two-letter ISO country for Stripe Connect payouts')
if (connectCountry && !/^[A-Za-z]{2}$/.test(connectCountry.trim())) {
  errors.push('INVALID   STRIPE_CONNECT_COUNTRY — must be a two-letter ISO country code (e.g. IN, US, GB)')
}
if (connectCountry && !stripeKey) {
  errors.push('CONFLICT  STRIPE_CONNECT_COUNTRY requires STRIPE_SECRET_KEY to also be set')
}

const methods = (process.env.STRIPE_PAYMENT_METHODS ?? 'card').split(',').map((m) => m.trim()).filter(Boolean)
const allowedMethods = new Set(['card', 'upi', 'paypal'])
for (const m of methods) {
  if (!allowedMethods.has(m)) {
    errors.push(`INVALID   STRIPE_PAYMENT_METHODS — "${m}" is not supported. Use: card, upi, paypal`)
  }
}

// ── Email / SMTP ──────────────────────────────────────────────────────────────
const smtpHost = optional('SMTP_HOST', 'SMTP server host (email notifications disabled without SMTP settings)')
const smtpPort = optional('SMTP_PORT', 'SMTP server port')
const smtpUser = optional('SMTP_USER', 'SMTP account username')
const smtpPassword = optional('SMTP_PASSWORD', 'SMTP account/app password')
const emailFrom = optional('EMAIL_FROM', 'Sender name and address for outgoing emails')
const smtpValues = [smtpHost, smtpUser, smtpPassword, emailFrom]
if (smtpValues.some(Boolean) && smtpValues.some((value) => !value)) {
  errors.push('CONFLICT  SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD, and EMAIL_FROM must all be set together')
}
if (smtpPort && (!Number.isInteger(Number(smtpPort)) || Number(smtpPort) < 1 || Number(smtpPort) > 65535)) {
  errors.push('INVALID   SMTP_PORT — must be an integer between 1 and 65535')
}

const resetBase = optional('PASSWORD_RESET_BASE_URL', 'Base URL for password-reset email links')
if (smtpHost && isProduction && resetBase && !resetBase.startsWith('https://')) {
  errors.push('INSECURE  PASSWORD_RESET_BASE_URL — must use https:// in production')
}

// ── OAuth ────────────────────────────────────────────────────────────────────
for (const provider of ['GOOGLE', 'GITHUB']) {
  const clientId     = optional(`${provider}_OAUTH_CLIENT_ID`, `${provider} OAuth client ID`)
  const clientSecret = optional(`${provider}_OAUTH_CLIENT_SECRET`, `${provider} OAuth client secret`)
  if (Boolean(clientId) !== Boolean(clientSecret)) {
    errors.push(`CONFLICT  ${provider}_OAUTH_CLIENT_ID and ${provider}_OAUTH_CLIENT_SECRET must both be set or both be empty`)
  }
}

const oauthCallbackBase = optional('OAUTH_CALLBACK_BASE_URL', 'Base URL for OAuth provider callbacks')
if (isProduction && oauthCallbackBase && !oauthCallbackBase.startsWith('https://')) {
  errors.push('INSECURE  OAUTH_CALLBACK_BASE_URL — must use https:// in production')
}

// ── PORT ──────────────────────────────────────────────────────────────────────
const port = Number(process.env.PORT ?? 4000)
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  errors.push('INVALID   PORT — must be an integer between 1 and 65535')
} else {
  ok.push(`OK       PORT=${port}`)
}

// ── Report ────────────────────────────────────────────────────────────────────
const separator = '─'.repeat(60)
console.log(`\nWebSolutions pre-flight check  (NODE_ENV=${process.env.NODE_ENV ?? 'development'})\n${separator}`)

for (const line of ok)       console.log(`  ✔  ${line.replace(/^OK\s+/, '')}`)
for (const line of warnings) console.log(`  ⚠  ${line.replace(/^OPTIONAL\s+/, '')}`)
for (const line of errors)   console.error(`  ✖  ${line.replace(/^(MISSING|INVALID|CONFLICT|INSECURE)\s+/, (m) => m)}`)

console.log(separator)
console.log(`  ${ok.length} OK  |  ${warnings.length} optional/disabled  |  ${errors.length} error(s)\n`)

if (errors.length > 0) {
  console.error('Pre-flight failed. Fix the errors above before starting the server.\n')
  process.exit(1)
}

console.log('Pre-flight passed. Safe to start the server.\n')
