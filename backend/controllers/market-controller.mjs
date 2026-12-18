import { randomUUID } from 'node:crypto'
import { mkdir, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { HttpError, invalid, notFound } from '../lib/http-error.mjs'
import { bodyObject, optionalQueryString, positiveAmount, rejectUnknownFields, requiredString, routeId } from '../lib/validation.mjs'
import { normalizeMessages } from '../lib/messages.mjs'
import { isAdmin } from '../lib/admin.mjs'

const PLATFORM_FEE_RATE = 0.1
const PAYMENT_METHODS = new Set(['card', 'paypal', 'upi', 'wallet'])
const TEMPLATE_CATEGORIES = new Set(['Business', 'Portfolio', 'Ecommerce', 'Blog', 'Landing Page', 'Others'])
const DATABASE_ANALYSIS_ADMIN_EMAIL = 'abhilash6480@gmail.com'

function canViewDatabaseAnalysis(user) {
  return isAdmin(user) && user.email?.toLowerCase() === DATABASE_ANALYSIS_ADMIN_EMAIL
}

function ownsConversation(conversation, user) {
  if (conversation?.ownerId !== user.id) return false
  if (isAdmin(user)) return true
  return Boolean(
    conversation.threadId &&
    conversation.counterpartId &&
    conversation.id === `admin-${conversation.counterpartId}`,
  )
}

function databaseAnalysis({ users, profiles, sessions, passwordResets, templates, orders }) {
  const now = Date.now()
  return {
    recordCounts: {
      users: users.length,
      profiles: profiles.length,
      sessions: sessions.length,
      passwordResetTokens: passwordResets.length,
      templates: templates.length,
      orders: orders.length,
    },
    statistics: {
      activeSessions: sessions.filter((session) => !session.expiresAt || Date.parse(session.expiresAt) > now).length,
      pendingPasswordResets: passwordResets.filter((reset) => Date.parse(reset.expiresAt) > now).length,
      publishedTemplates: templates.filter((template) => template.status === 'Published').length,
    },
  }
}

function amountValue(value) {
  const parsed = typeof value === 'string' && value.trim() !== '' ? Number(value) : value
  return positiveAmount(parsed, 'price', { allowZero: true })
}

function validUpload(file, kind) {
  if (!file) return false
  if (kind === 'archive') {
    const zipSignatures = [
      [0x50, 0x4b, 0x03, 0x04],
      [0x50, 0x4b, 0x05, 0x06],
      [0x50, 0x4b, 0x07, 0x08],
    ]
    const zip = file.originalname.toLowerCase().endsWith('.zip') &&
      zipSignatures.some((signature) => file.buffer.subarray(0, signature.length).equals(Buffer.from(signature)))
    const rarHeader = Buffer.from([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07])
    const rarVersion = file.buffer[6]
    const rar = file.originalname.toLowerCase().endsWith('.rar') &&
      file.buffer.subarray(0, rarHeader.length).equals(rarHeader) &&
      (rarVersion === 0x00 || (rarVersion === 0x01 && file.buffer[7] === 0x00))
    return zip || rar
  }
  if (file.size > 5 * 1024 * 1024) return false
  const extension = path.extname(file.originalname).toLowerCase()
  const png = extension === '.png' && file.mimetype === 'image/png' && file.buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  const jpeg = ['.jpg', '.jpeg'].includes(extension) && file.mimetype === 'image/jpeg' && file.buffer.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))
  return png || jpeg
}

function validMessageAttachment(file) {
  if (!file || file.size > 10 * 1024 * 1024) return false
  const extension = path.extname(file.originalname).toLowerCase()
  const png = extension === '.png' && file.mimetype === 'image/png' &&
    file.buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  const jpeg = ['.jpg', '.jpeg'].includes(extension) && file.mimetype === 'image/jpeg' &&
    file.buffer.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))
  const pdf = extension === '.pdf' && file.mimetype === 'application/pdf' &&
    file.buffer.subarray(0, 5).equals(Buffer.from('%PDF-'))
  return png || jpeg || pdf
}

function previewUrlValue(value) {
  if (value === undefined || value === null || value === '') return null
  const text = requiredString(value, 'previewUrl', { max: 2048 })
  let url
  try {
    url = new URL(text)
  } catch {
    throw invalid('previewUrl must be a valid HTTPS URL.')
  }
  if (url.protocol !== 'https:' || url.username || url.password) {
    throw invalid('previewUrl must be a valid HTTPS URL without embedded credentials.')
  }
  return url.toString()
}

function publicMessage(message, conversationId) {
  const { attachment, ...rest } = message
  return {
    ...rest,
    ...(attachment ? {
      attachment: {
        name: attachment.name,
        size: attachment.size,
        url: `/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(message.id)}/attachment`,
      },
    } : {}),
  }
}

function nowLabel() {
  return new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
}

function requireAdmin(req) {
  if (!isAdmin(req.user)) {
    throw new HttpError(403, 'FORBIDDEN', 'Admin access is not enabled for this account')
  }
}

function payoutMayHaveSucceeded(error) {
  return !error || typeof error !== 'object' || error.statusCode === undefined || error.statusCode >= 500 ||
    ['StripeConnectionError', 'StripeAPIConnectionError'].includes(error.type)
}

function requireEmptyBody(req) {
  if (req.body !== undefined) rejectUnknownFields(bodyObject(req.body), [])
}

function publicWithdrawal(withdrawal) {
  const { id, amount, status, createdAt, completedAt, failedAt } = withdrawal
  return { id, amount, status, createdAt, completedAt, failedAt }
}

async function executeWithdrawal(store, paymentService, withdrawal) {
  let transfer
  try {
    transfer = await paymentService.createTransfer({
      amount: withdrawal.amount,
      destination: withdrawal.connectedAccountId,
      idempotencyKey: withdrawal.idempotencyKey,
      userId: withdrawal.userId,
    })
  } catch (error) {
    if (payoutMayHaveSucceeded(error)) return { withdrawal, pending: true }
    const failure = await store.transact((data) => {
      const current = data.withdrawals.find((item) => item.id === withdrawal.id)
      if (!current) throw notFound('Withdrawal request not found.')
      if (current.status !== 'Processing') return { withdrawal: current, refunded: false }
      current.status = 'Failed'
      current.failedAt = new Date().toISOString()
      const wallet = data.wallets[current.userId]
      wallet.balance = Number((wallet.balance + current.amount).toFixed(2))
      const transaction = data.transactions.find((item) => item.id === `withdrawal-${current.id}`)
      if (transaction) transaction.status = 'Failed'
      data.transactions.unshift({
        id: randomUUID(),
        userId: current.userId,
        type: 'Withdrawal Reversal',
        description: `Refund for failed withdrawal ${current.id}`,
        amount: current.amount,
        date: current.failedAt,
      })
      return { withdrawal: current, refunded: true }
    })
    if (!failure.refunded) {
      if (failure.withdrawal.status === 'Paid') return { withdrawal: failure.withdrawal, pending: false }
      if (failure.withdrawal.status === 'Processing') return { withdrawal: failure.withdrawal, pending: true }
      throw new HttpError(409, 'WITHDRAWAL_NOT_PENDING', 'This withdrawal is no longer processing.')
    }
    throw new HttpError(502, 'PAYOUT_FAILED', 'The payout provider rejected the transfer. Funds were restored to your wallet.')
  }

  const updated = await store.transact((data) => {
    const current = data.withdrawals.find((item) => item.id === withdrawal.id)
    if (!current) throw notFound('Withdrawal request not found.')
    if (current.status === 'Processing') {
      current.status = 'Paid'
      current.transferId = transfer.id
      current.completedAt = new Date().toISOString()
      const wallet = data.wallets[current.userId]
      wallet.totalWithdrawn = Number((wallet.totalWithdrawn + current.amount).toFixed(2))
      const transaction = data.transactions.find((item) => item.id === `withdrawal-${current.id}`)
      if (transaction) {
        transaction.status = 'Paid'
        transaction.description = 'Transferred to connected Stripe account'
      }
    }
    return current
  })
  return { withdrawal: updated, pending: false }
}

export function createMarketController(store, { uploadDir, uploadPublicUrl, paymentService, emailService = null, frontendBaseUrl = process.env.FRONTEND_BASE_URL ?? 'http://localhost:3000' }) {
  // SSE client registry: Map<userId, Set<res>>
  const sseClients = new Map()

  function broadcastToUser(userId, data) {
    const clients = sseClients.get(userId)
    if (!clients) return
    const payload = `data: ${JSON.stringify(data)}\n\n`
    for (const res of clients) {
      try { res.write(payload) } catch { /* ignore closed connections */ }
    }
  }

  return {
    dashboard: async (req, res) => {
      const [orders, conversations, templates, wallets, users, profiles, sessions, passwordResets] = await Promise.all([
        store.read('orders'),
        store.read('conversations'),
        store.read('templates'),
        store.read('wallets'),
        store.read('users'),
        store.read('profiles'),
        store.read('sessions'),
        store.read('passwordResets'),
      ])
      const [profile] = profiles.filter((item) => item.userId === req.user.id)
      const uploadedTemplates = templates.filter((template) => template.ownerId === req.user.id)
      const response = {
        user: req.user,
        profile: profile ?? null,
        totalPurchases: orders.filter((order) => order.userId === req.user.id).length,
        walletBalance: wallets[req.user.id]?.balance ?? 0,
        messages: conversations.filter((conversation) => ownsConversation(conversation, req.user)).reduce((total, conversation) => total + conversation.unread, 0),
        recentlyViewed: templates.filter((template) => template.status === 'Published').slice(0, 4),
        uploadedTemplates,
      }
      if (canViewDatabaseAnalysis(req.user)) {
        response.databaseAnalysis = databaseAnalysis({ users, profiles, sessions, passwordResets, templates, orders })
      }
      res.json(response)
    },

    adminUsers: async (req, res) => {
      requireAdmin(req)
      const users = await store.read('users')
      res.json(users.map(({ id, name, email, role, createdAt }) => ({ id, name, email, role: role ?? 'user', createdAt })))
    },

    orders: async (req, res) => {
      const orders = (await store.read('orders')).filter((order) => order.userId === req.user.id)
      res.json(orders)
    },

    order: async (req, res) => {
      const id = routeId(req.params.id, 'orderId')
      const [order] = (await store.read('orders')).filter((item) => item.id === id && item.userId === req.user.id)
      if (!order) throw notFound('Order not found.')
      res.json(order)
    },

    createOrder: async (req, res) => {
      const body = bodyObject(req.body)
      if (['cardNumber', 'cvv', 'securityCode', 'card', 'paymentDetails'].some((key) => key in body)) {
        throw invalid('Raw card details are not accepted. Use a payment provider token instead.')
      }
      rejectUnknownFields(body, ['templateId', 'freelancerId', 'hours', 'paymentMethod'])
      if (typeof body.paymentMethod !== 'string' || !PAYMENT_METHODS.has(body.paymentMethod)) {
        throw invalid('paymentMethod must be card, paypal, upi, or wallet.')
      }
      const isTemplateOrder = body.templateId !== undefined
      const isFreelancerOrder = body.freelancerId !== undefined
      if (isTemplateOrder === isFreelancerOrder) throw invalid('Provide exactly one of templateId or freelancerId.')

      let item
      let amount
      let templateId = null
      let freelancerId = null
      let hours = null
      let sellerId = null
      let sellerEarnings = 0
      let downloadAvailable = false
      if (isTemplateOrder) {
        templateId = routeId(body.templateId, 'templateId')
        const [template] = (await store.read('templates')).filter((entry) => entry.id === templateId && entry.status === 'Published')
        if (!template) throw notFound('Published template not found.')
        item = template.name
        amount = template.price
        sellerId = template.ownerId ?? null
        sellerEarnings = template.price
        downloadAvailable = Boolean(template.archiveFile)
      } else {
        freelancerId = routeId(body.freelancerId, 'freelancerId')
        if (!Number.isInteger(body.hours) || body.hours < 1 || body.hours > 200) {
          throw invalid('hours must be a whole number between 1 and 200.')
        }
        hours = body.hours
        const [freelancer] = (await store.read('freelancers')).filter((entry) => entry.id === freelancerId)
        if (!freelancer) throw notFound('Freelancer not found.')
        item = `${freelancer.name} — ${hours} hour${hours === 1 ? '' : 's'}`
        amount = freelancer.rate * hours
      }

      const order = {
        id: `WS-${randomUUID().slice(0, 8).toUpperCase()}`,
        userId: req.user.id,
        customer: req.user.name,
        item,
        templateId,
        sellerId,
        sellerEarnings,
        freelancerId,
        hours,
        downloadAvailable,
        amount: Number((amount * (1 + PLATFORM_FEE_RATE)).toFixed(2)),
        status: isTemplateOrder && amount === 0 ? 'Completed' : 'Pending',
        paymentStatus: isTemplateOrder && amount === 0 ? 'Free' : 'Pending',
        paymentMethod: body.paymentMethod,
        createdAt: new Date().toISOString(),
      }
      let checkoutUrl = null
      if (order.amount > 0 && sellerId === req.user.id) {
        throw new HttpError(422, 'SELF_PURCHASE', 'You cannot purchase your own template.')
      }
      if (order.amount > 0 && body.paymentMethod === 'wallet') {
        if (isFreelancerOrder) {
          throw new HttpError(422, 'UNSUPPORTED_PAYMENT_METHOD', 'Wallet payments are available for template purchases only.')
        }
        order.status = 'Completed'
        order.paymentStatus = 'Paid'
        order.paidAt = new Date().toISOString()
        await store.transact((data) => {
          const wallet = data.wallets[req.user.id] ?? { balance: 0, totalEarnings: 0, totalWithdrawn: 0 }
          if (wallet.balance < order.amount) {
            throw new HttpError(422, 'INSUFFICIENT_FUNDS', 'Wallet balance is insufficient for this order.')
          }
          wallet.balance = Number((wallet.balance - order.amount).toFixed(2))
          data.wallets[req.user.id] = wallet
          data.transactions.unshift({
            id: randomUUID(),
            userId: req.user.id,
            type: 'Template Purchase',
            description: order.item,
            amount: -order.amount,
            date: order.paidAt,
          })
          if (sellerId && sellerEarnings > 0) {
            const sellerWallet = data.wallets[sellerId] ?? { balance: 0, totalEarnings: 0, totalWithdrawn: 0 }
            sellerWallet.balance = Number((sellerWallet.balance + sellerEarnings).toFixed(2))
            sellerWallet.totalEarnings = Number((sellerWallet.totalEarnings + sellerEarnings).toFixed(2))
            data.wallets[sellerId] = sellerWallet
            data.transactions.unshift({
              id: randomUUID(),
              userId: sellerId,
              type: 'Template Sale',
              description: order.item,
              amount: sellerEarnings,
              date: order.paidAt,
            })
          }
          data.orders.push(order)
        })
      } else if (order.amount > 0 && paymentService) {
        const supportedMethods = paymentService.getSupportedPaymentMethods?.() ?? ['card']
        if (!supportedMethods.includes(body.paymentMethod)) {
          throw new HttpError(422, 'UNSUPPORTED_PAYMENT_METHOD', 'The selected payment method is not enabled for this provider.')
        }
        const checkout = await paymentService.createCheckoutSession(order)
        order.stripeCheckoutSessionId = checkout.id
        checkoutUrl = checkout.url
      } else if (order.amount > 0 && process.env.NODE_ENV === 'production') {
        throw new HttpError(503, 'PAYMENTS_UNAVAILABLE', 'A payment provider is not configured.')
      }
      if (order.paymentMethod !== 'wallet' || order.amount === 0) {
        await store.transact((data) => data.orders.push(order))
      }
      res.status(201).json({ order, checkoutUrl })
      // Send confirmation email for free orders and wallet-paid orders (stripe confirmed via webhook)
      if (emailService && (order.amount === 0 || body.paymentMethod === 'wallet')) {
        const [buyer] = (await store.read('users')).filter((u) => u.id === req.user.id)
        if (buyer) {
          emailService.sendOrderConfirmation({ email: buyer.email, name: buyer.name, order }).catch((err) => {
            console.error('Order confirmation email failed.', err)
          })
        }
      }
      // SSE: notify buyer dashboard of new order
      broadcastToUser(req.user.id, { type: 'order', order })
    },

    // SSE stream — delivers real-time events to the authenticated user
    eventStream: async (req, res) => {
      res.setHeader('Content-Type', 'text/event-stream')
      res.setHeader('Cache-Control', 'no-cache')
      res.setHeader('Connection', 'keep-alive')
      res.setHeader('X-Accel-Buffering', 'no')
      res.flushHeaders()

      const userId = req.user.id
      if (!sseClients.has(userId)) sseClients.set(userId, new Set())
      sseClients.get(userId).add(res)

      // Heartbeat every 25 s to prevent proxy timeouts
      const heartbeat = setInterval(() => {
        try { res.write(': ping\n\n') } catch { /* ignore */ }
      }, 25000)

      res.on('close', () => {
        clearInterval(heartbeat)
        sseClients.get(userId)?.delete(res)
        if (sseClients.get(userId)?.size === 0) sseClients.delete(userId)
      })
    },

    stripeWebhook: async (req, res) => {
      if (!paymentService) throw new HttpError(503, 'PAYMENTS_UNAVAILABLE', 'A payment provider is not configured.')
      let event
      try {
        event = paymentService.constructWebhookEvent(req.body, req.get('stripe-signature'))
      } catch {
        throw new HttpError(400, 'INVALID_WEBHOOK_SIGNATURE', 'The payment notification signature is invalid.')
      }
      const session = event.data?.object
      if (event.type === 'checkout.session.completed' && session?.payment_status === 'paid') {
        const orderId = session.metadata?.orderId
        const userId = session.metadata?.userId
        if (!orderId || !userId) throw invalid('Payment metadata is incomplete.')
        await store.transact((data) => {
          const order = data.orders.find((item) => item.id === orderId && item.userId === userId)
          if (!order) throw notFound('Order for payment notification was not found.')
          if (order.stripeCheckoutSessionId !== session.id) {
            throw new HttpError(409, 'PAYMENT_SESSION_MISMATCH', 'Payment session does not match the order.')
          }
          if (session.currency !== 'inr' || session.amount_total !== Math.round(order.amount * 100)) {
            throw new HttpError(409, 'PAYMENT_AMOUNT_MISMATCH', 'Payment amount does not match the order.')
          }
          if (order.paymentStatus === 'Paid') return
          order.paymentStatus = 'Paid'
          order.status = 'Completed'
          order.paidAt = new Date().toISOString()
          order.stripePaymentIntentId = typeof session.payment_intent === 'string' ? session.payment_intent : null
          if (order.sellerId && order.sellerEarnings > 0) {
            const wallet = data.wallets[order.sellerId] ?? { balance: 0, totalEarnings: 0, totalWithdrawn: 0 }
            wallet.balance = Number((wallet.balance + order.sellerEarnings).toFixed(2))
            wallet.totalEarnings = Number((wallet.totalEarnings + order.sellerEarnings).toFixed(2))
            data.wallets[order.sellerId] = wallet
            data.transactions.unshift({
              id: randomUUID(),
              userId: order.sellerId,
              type: 'Template Sale',
              description: order.item,
              amount: order.sellerEarnings,
              date: new Date().toISOString(),
            })
          }
        })
      }
      res.json({ received: true })
      // After successful Stripe payment: send order confirmation email to buyer
      if (event.type === 'checkout.session.completed' && session?.payment_status === 'paid' && emailService) {
        const orderId = session.metadata?.orderId
        const userId = session.metadata?.userId
        if (orderId && userId) {
          const [order] = (await store.read('orders')).filter((o) => o.id === orderId)
          const [buyer] = (await store.read('users')).filter((u) => u.id === userId)
          if (order && buyer) {
            emailService.sendOrderConfirmation({ email: buyer.email, name: buyer.name, order }).catch((err) => {
              console.error('Stripe order confirmation email failed.', err)
            })
          }
          broadcastToUser(userId, { type: 'order_paid', orderId })
        }
      }
    },

    conversations: async (req, res) => {
      const query = optionalQueryString(req.query.q, 'q').toLowerCase()
      const conversations = (await store.read('conversations'))
        .filter((conversation) => ownsConversation(conversation, req.user) && (!query || conversation.name.toLowerCase().includes(query)))
        .map(({ messages, threadId, counterpartId, ...conversation }) => conversation)
      res.json(conversations)
    },

    startConversation: async (_req, _res) => {
      throw new HttpError(403, 'ADMIN_CHAT_ONLY', 'Messaging is limited to the Admin conversation.')
    },

    messages: async (req, res) => {
      const id = routeId(req.params.id, 'conversationId')
      const [conversation] = (await store.read('conversations')).filter((item) => item.id === id && ownsConversation(item, req.user))
      if (!conversation) throw notFound('Conversation not found.')
      res.json(normalizeMessages(conversation.messages).map((message) => publicMessage(message, id)))
    },

    sendMessage: async (req, res) => {
      const id = routeId(req.params.id, 'conversationId')
      const body = bodyObject(req.body)
      rejectUnknownFields(body, ['text'])
      const file = req.file
      const text = body.text === undefined || (file && body.text === null)
        ? ''
        : requiredString(body.text, 'text', { min: file ? 0 : 1, max: 2000 })
      if (!text && !file) throw invalid('A message or attachment is required.')
      if (file && !validMessageAttachment(file)) throw invalid('Attachment must be a valid PNG, JPEG, or PDF file no larger than 10MB.')
      const message = { id: randomUUID(), from: 'me', text, time: nowLabel() }
      let attachmentPath
      let recipientEvent
      if (file) {
        const extension = path.extname(file.originalname).toLowerCase()
        const fileName = `${randomUUID()}${extension}`
        const safeOriginalName = path.basename(file.originalname.replace(/\\/g, '/')).replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 160)
        attachmentPath = path.join(uploadDir, 'messages', fileName)
        message.attachment = {
          id: randomUUID(),
          name: safeOriginalName || `attachment${extension}`,
          size: file.size,
          fileName,
        }
      }
      try {
        if (file) {
          await mkdir(path.dirname(attachmentPath), { recursive: true })
          await writeFile(attachmentPath, file.buffer, { flag: 'wx' })
        }
        await store.transact((data) => {
          const conversation = data.conversations.find((item) => item.id === id && ownsConversation(item, req.user))
          if (!conversation) throw notFound('Conversation not found.')
          conversation.messages = normalizeMessages(conversation.messages)
          conversation.messages.push(message)
          conversation.preview = text || `Attachment: ${message.attachment.name}`
          conversation.time = message.time
          conversation.unread = 0
          if (conversation.threadId && conversation.counterpartId) {
            const counterpart = data.conversations.find((item) =>
              item.id !== conversation.id &&
              item.ownerId === conversation.counterpartId &&
              item.threadId === conversation.threadId,
            )
            if (counterpart) {
              const incomingMessage = { ...message, from: 'them' }
              counterpart.messages = normalizeMessages(counterpart.messages)
              counterpart.messages.push(incomingMessage)
              counterpart.preview = text || `Attachment: ${message.attachment.name}`
              counterpart.time = message.time
              counterpart.unread = (Number.isInteger(counterpart.unread) && counterpart.unread > 0
                ? counterpart.unread
                : 0) + 1
              recipientEvent = {
                userId: counterpart.ownerId,
                conversationId: counterpart.id,
                message: incomingMessage,
              }
            }
          }
        })
      } catch (error) {
        if (attachmentPath) await unlink(attachmentPath).catch((cleanupError) => {
          if (cleanupError.code !== 'ENOENT') throw cleanupError
        })
        throw error
      }
      res.status(201).json(publicMessage(message, id))
      broadcastToUser(req.user.id, { type: 'message', conversationId: id, message: publicMessage(message, id) })
      if (recipientEvent) {
        broadcastToUser(recipientEvent.userId, {
          type: 'message',
          conversationId: recipientEvent.conversationId,
          message: publicMessage(recipientEvent.message, recipientEvent.conversationId),
        })
      }
    },

    // ---- Reviews -------------------------------------------------------
    templateReviews: async (req, res) => {
      const id = routeId(req.params.id, 'templateId')
      const reviews = (await store.read('reviews')).filter((r) => r.templateId === id)
      res.json(reviews)
    },

    submitReview: async (req, res) => {
      const id = routeId(req.params.id, 'templateId')
      const body = bodyObject(req.body)
      rejectUnknownFields(body, ['rating', 'comment'])
      if (!Number.isInteger(body.rating) || body.rating < 1 || body.rating > 5) {
        throw invalid('rating must be a whole number between 1 and 5.')
      }
      const comment = body.comment === undefined ? '' : requiredString(body.comment, 'comment', { min: 0, max: 1000 })

      const review = await store.transact((data) => {
        const template = data.templates.find((t) => t.id === id && t.status === 'Published')
        if (!template) throw notFound('Template not found.')
        const orders = data.orders ?? []
        const purchased = orders.some((o) =>
          o.userId === req.user.id && o.templateId === id && ['Free', 'Paid'].includes(o.paymentStatus),
        )
        if (!purchased) {
          throw new HttpError(403, 'PURCHASE_REQUIRED', 'You must purchase this template before leaving a review.')
        }
        data.reviews = data.reviews ?? []
        const existing = data.reviews.findIndex((r) => r.templateId === id && r.userId === req.user.id)
        const entry = {
          id: existing >= 0 ? data.reviews[existing].id : randomUUID(),
          templateId: id,
          userId: req.user.id,
          authorName: req.user.name,
          rating: body.rating,
          comment,
          createdAt: existing >= 0 ? data.reviews[existing].createdAt : new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        }
        if (existing >= 0) {
          data.reviews[existing] = entry
        } else {
          data.reviews.push(entry)
        }
        // Recompute template aggregate rating
        const tplReviews = data.reviews.filter((r) => r.templateId === id)
        template.reviews = tplReviews.length
        template.rating = Number((tplReviews.reduce((sum, r) => sum + r.rating, 0) / tplReviews.length).toFixed(1))
        return entry
      })
      res.status(201).json(review)
    },

    deleteReview: async (req, res) => {
      const id = routeId(req.params.id, 'templateId')
      await store.transact((data) => {
        data.reviews = data.reviews ?? []
        const index = data.reviews.findIndex((r) => r.templateId === id && r.userId === req.user.id)
        if (index < 0) throw notFound('Review not found.')
        data.reviews.splice(index, 1)
        // Recompute aggregate
        const template = data.templates.find((t) => t.id === id)
        if (template) {
          const tplReviews = data.reviews.filter((r) => r.templateId === id)
          template.reviews = tplReviews.length
          template.rating = tplReviews.length
            ? Number((tplReviews.reduce((sum, r) => sum + r.rating, 0) / tplReviews.length).toFixed(1))
            : 0
        }
      })
      res.status(204).end()
    },

    downloadMessageAttachment: async (req, res) => {
      const id = routeId(req.params.id, 'conversationId')
      const messageId = routeId(req.params.messageId, 'messageId')
      const [conversation] = (await store.read('conversations')).filter((item) => item.id === id && ownsConversation(item, req.user))
      const message = conversation?.messages.find((item) => item.id === messageId)
      if (!message?.attachment) throw notFound('Message attachment not found.')
      res.download(
        path.join(uploadDir, 'messages', path.basename(message.attachment.fileName)),
        message.attachment.name,
      )
    },

    sellerTemplates: async (req, res) => {
      const templates = (await store.read('templates')).filter((item) => item.ownerId === req.user.id)
      res.json(templates)
    },

    sellerTemplate: async (req, res) => {
      const id = routeId(req.params.id, 'templateId')
      const [template] = (await store.read('templates')).filter((item) => item.id === id && item.ownerId === req.user.id)
      if (!template) throw notFound('Template not found.')
      res.json(template)
    },

    updateSellerTemplate: async (req, res) => {
      const id = routeId(req.params.id, 'templateId')
      const body = bodyObject(req.body)
      rejectUnknownFields(body, ['name', 'category', 'price', 'description', 'previewUrl'])
      const name = requiredString(body.name, 'name', { max: 100 })
      const category = requiredString(body.category, 'category', { max: 40 })
      if (!TEMPLATE_CATEGORIES.has(category)) throw invalid('category is not supported.')
      const price = amountValue(body.price)
      const description = body.description === undefined ? '' : requiredString(body.description, 'description', { min: 0, max: 3000 })
      const previewUrl = body.previewUrl === undefined ? undefined : previewUrlValue(body.previewUrl)
      const template = await store.transact((data) => {
        const item = data.templates.find((entry) => entry.id === id && entry.ownerId === req.user.id)
        if (!item) throw notFound('Template not found.')
        item.name = name
        item.category = category
        item.price = price
        item.premium = price > 0
        item.description = description
        if (previewUrl !== undefined) item.previewUrl = previewUrl
        item.status = 'Pending'
        return item
      })
      res.json({ template })
    },

    createSellerTemplate: async (req, res) => {
      const body = bodyObject(req.body)
      rejectUnknownFields(body, ['name', 'category', 'price', 'description', 'image', 'previewUrl'])
      const name = requiredString(body.name, 'name', { max: 100 })
      const category = requiredString(body.category, 'category', { max: 40 })
      if (!TEMPLATE_CATEGORIES.has(category)) throw invalid('category is not supported.')
      const price = amountValue(body.price)
      const description = body.description === undefined ? '' : requiredString(body.description, 'description', { min: 0, max: 3000 })
      const previewUrl = previewUrlValue(body.previewUrl)
      const archive = req.files?.archive?.[0]
      const preview = req.files?.preview?.[0]
      if (!validUpload(archive, 'archive')) throw invalid('A valid ZIP or RAR template archive is required.')
      if (preview && !validUpload(preview, 'image')) throw invalid('Preview must be a valid PNG or JPEG image.')
      const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48)
      const archiveName = `${randomUUID()}${path.extname(archive.originalname).toLowerCase()}`
      const previewName = preview ? `${randomUUID()}${path.extname(preview.originalname).toLowerCase()}` : null
      const template = {
        id: `${slug || 'template'}-${randomUUID().slice(0, 8)}`,
        name,
        category,
        price,
        premium: price > 0,
        rating: 0,
        reviews: 0,
        image: previewName ? `${uploadPublicUrl}/${previewName}` : '/placeholder.svg',
        archiveFile: archiveName,
        previewFile: previewName,
        seller: req.user.name,
        description,
        previewUrl,
        status: 'Pending',
        ownerId: req.user.id,
      }
      const archivePath = path.join(uploadDir, 'archives', archiveName)
      const previewPath = previewName ? path.join(uploadDir, 'previews', previewName) : null
      try {
        await mkdir(path.dirname(archivePath), { recursive: true })
        await writeFile(archivePath, archive.buffer, { flag: 'wx' })
        if (preview && previewPath) {
          await mkdir(path.dirname(previewPath), { recursive: true })
          await writeFile(previewPath, preview.buffer, { flag: 'wx' })
        }
        await store.transact((data) => data.templates.push(template))
      } catch (error) {
        await Promise.allSettled([
          unlink(archivePath),
          ...(previewPath ? [unlink(previewPath)] : []),
        ])
        throw error
      }
      res.status(201).json({ template })
    },

    downloadTemplate: async (req, res) => {
      const id = routeId(req.params.id, 'templateId')
      const [template] = (await store.read('templates')).filter((item) => item.id === id)
      if (!template?.archiveFile) throw notFound('Template download is not available.')
      const orders = await store.read('orders')
      const purchased = orders.some((order) =>
        order.userId === req.user.id && order.templateId === id && ['Free', 'Paid'].includes(order.paymentStatus),
      )
      if (template.ownerId !== req.user.id && !purchased) {
        throw new HttpError(403, 'FORBIDDEN', 'A completed purchase is required to download this template.')
      }
      res.download(path.join(uploadDir, 'archives', path.basename(template.archiveFile)))
    },

    wallet: async (req, res) => {
      const [wallets, transactions, users, withdrawals] = await Promise.all([
        store.read('wallets'),
        store.read('transactions'),
        store.read('users'),
        store.read('withdrawals'),
      ])
      const user = users.find((item) => item.id === req.user.id)
      const payoutsConfigured = Boolean(paymentService?.isPayoutsConfigured?.())
      const payoutsConnected = Boolean(user?.stripeAccountId)
      let payoutStatus = { detailsSubmitted: false, payoutsEnabled: false }
      if (payoutsConnected && payoutsConfigured) {
        if (typeof paymentService.getConnectedAccountStatus !== 'function') {
          throw new HttpError(503, 'PAYOUTS_UNAVAILABLE', 'Stripe Connect status is not available.')
        }
        payoutStatus = await paymentService.getConnectedAccountStatus(user.stripeAccountId)
      }
      res.json({
        balance: wallets[req.user.id]?.balance ?? 0,
        totalEarnings: wallets[req.user.id]?.totalEarnings ?? 0,
        totalWithdrawn: wallets[req.user.id]?.totalWithdrawn ?? 0,
        payoutsConfigured,
        payoutsConnected,
        payoutsEnabled: Boolean(payoutStatus.payoutsEnabled),
        payoutDetailsSubmitted: Boolean(payoutStatus.detailsSubmitted),
        transactions: transactions.filter((item) => item.userId === req.user.id),
        withdrawals: withdrawals.filter((item) => item.userId === req.user.id).slice().reverse().map(publicWithdrawal),
      })
    },

    payoutOnboarding: async (req, res) => {
      requireEmptyBody(req)
      if (!paymentService?.isPayoutsConfigured?.() ||
          !paymentService.createConnectedAccount ||
          !paymentService.createAccountLink) {
        throw new HttpError(503, 'PAYOUTS_UNAVAILABLE', 'Stripe Connect is not configured for seller payouts.')
      }
      const users = await store.read('users')
      const user = users.find((item) => item.id === req.user.id)
      if (!user) throw notFound('User not found.')
      let accountId = user.stripeAccountId
      if (!accountId) {
        const account = await paymentService.createConnectedAccount(req.user)
        accountId = await store.transact((data) => {
          const current = data.users.find((item) => item.id === req.user.id)
          if (!current) throw notFound('User not found.')
          current.stripeAccountId ??= account.id
          return current.stripeAccountId
        })
      }
      const link = await paymentService.createAccountLink(accountId)
      res.json(link)
    },

    retryWithdrawal: async (req, res) => {
      requireEmptyBody(req)
      if (!paymentService?.isPayoutsConfigured?.() || !paymentService.createTransfer) {
        throw new HttpError(503, 'PAYOUTS_UNAVAILABLE', 'Stripe Connect is not configured for seller payouts.')
      }
      const id = routeId(req.params.id, 'withdrawalId')
      const withdrawal = (await store.read('withdrawals')).find((item) => item.id === id && item.userId === req.user.id)
      if (!withdrawal) throw notFound('Withdrawal request not found.')
      if (withdrawal.status !== 'Processing') {
        throw new HttpError(409, 'WITHDRAWAL_NOT_PENDING', 'Only a processing withdrawal can be retried.')
      }
      const result = await executeWithdrawal(store, paymentService, withdrawal)
      res.status(result.pending ? 202 : 200).json({
        withdrawal: publicWithdrawal(result.withdrawal),
        pending: result.pending,
      })
    },

    withdraw: async (req, res) => {
      const body = bodyObject(req.body)
      rejectUnknownFields(body, ['amount'])
      const amount = positiveAmount(body.amount)
      const amountInMinorUnits = Math.round(amount * 100)
      if (!Number.isSafeInteger(amountInMinorUnits) || amountInMinorUnits < 1 || amountInMinorUnits > 99999999) {
        throw invalid('amount must be between INR 0.01 and INR 999,999.99.')
      }
      if (Math.abs(amount * 100 - amountInMinorUnits) > 1e-6) {
        throw invalid('amount must have no more than two decimal places.')
      }
      if (!paymentService?.isPayoutsConfigured?.() ||
          !paymentService.getConnectedAccountStatus ||
          !paymentService.createTransfer) {
        throw new HttpError(503, 'PAYOUTS_UNAVAILABLE', 'Stripe Connect is not configured for seller payouts.')
      }
      const user = (await store.read('users')).find((item) => item.id === req.user.id)
      if (!user?.stripeAccountId) {
        throw new HttpError(409, 'PAYOUT_ACCOUNT_REQUIRED', 'Connect and complete your Stripe payout account first.')
      }
      const payoutStatus = await paymentService.getConnectedAccountStatus(user.stripeAccountId)
      if (!payoutStatus.payoutsEnabled) {
        throw new HttpError(409, 'PAYOUT_ACCOUNT_INCOMPLETE', 'Complete the required Stripe account setup before withdrawing.')
      }
      const withdrawal = await store.transact((data) => {
        const wallet = data.wallets[req.user.id] ?? { balance: 0, totalEarnings: 0, totalWithdrawn: 0 }
        if (wallet.balance < amount) {
          throw new HttpError(422, 'INSUFFICIENT_FUNDS', 'Wallet balance is insufficient for this withdrawal.')
        }
        const createdAt = new Date().toISOString()
        const id = `WD-${randomUUID().slice(0, 12).toUpperCase()}`
        const created = {
          id,
          userId: req.user.id,
          amount,
          connectedAccountId: user.stripeAccountId,
          idempotencyKey: `withdrawal-${id}`,
          status: 'Processing',
          createdAt,
        }
        wallet.balance = Number((wallet.balance - amount).toFixed(2))
        data.wallets[req.user.id] = wallet
        data.withdrawals.push(created)
        data.transactions.unshift({
          id: `withdrawal-${id}`,
          userId: req.user.id,
          type: 'Withdrawal',
          description: 'Stripe payout processing',
          amount: -amount,
          date: createdAt,
          status: 'Processing',
        })
        return created
      })
      const result = await executeWithdrawal(store, paymentService, withdrawal)
      res.status(result.pending ? 202 : 201).json({
        withdrawal: publicWithdrawal(result.withdrawal),
        pending: result.pending,
      })
    },

    adminSummary: async (req, res) => {
      requireAdmin(req)
      const [users, templates, orders] = await Promise.all([
        store.read('users'),
        store.read('templates'),
        store.read('orders'),
      ])
      const revenue = orders.filter((order) => order.status === 'Completed').reduce((total, order) => total + order.amount, 0)
      const summary = { totalUsers: users.length, totalTemplates: templates.length, totalOrders: orders.length, totalRevenue: Number(revenue.toFixed(2)) }
      if (canViewDatabaseAnalysis(req.user)) {
        const [profiles, sessions, passwordResets] = await Promise.all([
          store.read('profiles'),
          store.read('sessions'),
          store.read('passwordResets'),
        ])
        summary.databaseAnalysis = databaseAnalysis({ users, profiles, sessions, passwordResets, templates, orders })
      }
      res.json(summary)
    },

    adminOrders: async (req, res) => {
      requireAdmin(req)
      res.json((await store.read('orders')).slice().reverse())
    },

    adminTemplates: async (req, res) => {
      requireAdmin(req)
      res.json((await store.read('templates')).slice().reverse())
    },

    moderateTemplate: async (req, res) => {
      requireAdmin(req)
      const id = routeId(req.params.id, 'templateId')
      const body = bodyObject(req.body)
      rejectUnknownFields(body, ['status'])
      if (!['Published', 'Rejected'].includes(body.status)) throw invalid('status must be Published or Rejected.')
      const template = await store.transact((data) => {
        const item = data.templates.find((entry) => entry.id === id)
        if (!item) throw notFound('Template not found.')
        item.status = body.status
        return item
      })
      res.json({ template })
      // Notify seller via email and SSE
      if (template.ownerId) {
        const [seller] = (await store.read('users')).filter((u) => u.id === template.ownerId)
        if (seller) {
          if (emailService) {
            emailService.sendTemplateStatusUpdate({
              email: seller.email,
              name: seller.name,
              templateName: template.name,
              status: body.status,
            }).catch((err) => console.error('Template status email failed.', err))
          }
          broadcastToUser(template.ownerId, { type: 'template_moderated', templateId: id, status: body.status })
        }
      }
    },
  }
}