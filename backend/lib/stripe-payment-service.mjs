import Stripe from 'stripe'

export function createStripePaymentService({
  secretKey = process.env.STRIPE_SECRET_KEY,
  webhookSecret = process.env.STRIPE_WEBHOOK_SECRET,
  frontendUrl = process.env.FRONTEND_BASE_URL ?? 'http://localhost:3000',
  paymentMethods = (process.env.STRIPE_PAYMENT_METHODS ?? 'card').split(',').map((method) => method.trim()).filter(Boolean),
  connectCountry = process.env.STRIPE_CONNECT_COUNTRY?.trim().toUpperCase() ?? '',
} = {}) {
  if (!secretKey && !webhookSecret) return null
  if (!secretKey || !webhookSecret) {
    throw new Error('STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET must both be configured.')
  }
  const allowedMethods = new Set(['card', 'upi', 'paypal'])
  if (!paymentMethods.length || paymentMethods.some((method) => !allowedMethods.has(method))) {
    throw new Error('STRIPE_PAYMENT_METHODS may contain card, upi, and/or paypal.')
  }
  if (connectCountry && !/^[A-Z]{2}$/.test(connectCountry)) {
    throw new Error('STRIPE_CONNECT_COUNTRY must be a two-letter ISO country code.')
  }

  const stripe = new Stripe(secretKey)
  const baseUrl = new URL(frontendUrl)

  return {
    getSupportedPaymentMethods() {
      return [...paymentMethods]
    },

    isPayoutsConfigured() {
      return Boolean(connectCountry)
    },

    async createConnectedAccount(user) {
      if (!connectCountry) throw new Error('STRIPE_CONNECT_COUNTRY is not configured.')
      return stripe.accounts.create({
        type: 'express',
        country: connectCountry,
        email: user.email,
        capabilities: { transfers: { requested: true } },
        metadata: { userId: user.id },
      }, { idempotencyKey: `seller-account-${user.id}` })
    },

    async createAccountLink(accountId) {
      const link = await stripe.accountLinks.create({
        account: accountId,
        refresh_url: new URL('/seller/wallet?payout=refresh', baseUrl).toString(),
        return_url: new URL('/seller/wallet?payout=return', baseUrl).toString(),
        type: 'account_onboarding',
      })
      return { url: link.url }
    },

    async getConnectedAccountStatus(accountId) {
      const account = await stripe.accounts.retrieve(accountId)
      return {
        detailsSubmitted: Boolean(account.details_submitted),
        payoutsEnabled: Boolean(account.payouts_enabled),
      }
    },

    async createTransfer({ amount, destination, idempotencyKey, userId }) {
      return stripe.transfers.create({
        amount: Math.round(amount * 100),
        currency: 'inr',
        destination,
        metadata: { userId, withdrawalId: idempotencyKey },
      }, { idempotencyKey })
    },

    async createCheckoutSession(order) {
      const session = await stripe.checkout.sessions.create({
        mode: 'payment',
        payment_method_types: [order.paymentMethod],
        client_reference_id: order.id,
        metadata: { orderId: order.id, userId: order.userId },
        payment_intent_data: {
          metadata: { orderId: order.id, userId: order.userId },
        },
        line_items: [{
          quantity: 1,
          price_data: {
            currency: 'inr',
            unit_amount: Math.round(order.amount * 100),
            product_data: { name: order.item },
          },
        }],
        success_url: new URL(`/order-confirmation?id=${encodeURIComponent(order.id)}&session_id={CHECKOUT_SESSION_ID}`, baseUrl).toString(),
        cancel_url: new URL(`/checkout?payment=cancelled`, baseUrl).toString(),
      })
      if (!session.url) throw new Error('Stripe did not return a checkout URL.')
      return { id: session.id, url: session.url }
    },

    constructWebhookEvent(payload, signature) {
      if (!Buffer.isBuffer(payload)) throw new Error('Stripe webhook body must be raw bytes.')
      return stripe.webhooks.constructEvent(payload, signature, webhookSecret)
    },
  }
}
