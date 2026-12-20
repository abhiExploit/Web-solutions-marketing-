import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { createApp } from '../app.mjs'
import { seedData } from '../data/seed.mjs'
import { JsonStore, MemoryStore } from '../data/store.mjs'
import { createEmailService } from '../lib/email-service.mjs'

test('SMTP remains disabled without credentials and rejects partial configuration', () => {
  assert.equal(createEmailService({ host: '', port: 587, user: '', password: '', from: '' }), null)
  assert.throws(
    () => createEmailService({ host: 'smtp.gmail.com', port: 587, user: '', password: '', from: '' }),
    /must all be configured together/,
  )
})

test('password recovery has a safe development fallback and never prints codes in production', async () => {
  const store = new MemoryStore()
  const originalInfo = console.info
  const originalNodeEnv = process.env.NODE_ENV
  const logs = []
  console.info = (...args) => logs.push(args.join(' '))
  try {
    await withApi(async (origin) => {
      await jsonRequest(origin, '/api/auth/signup', {
        method: 'POST',
        body: { name: 'Dev User', email: 'dev@example.com', password: 'original-password' },
      })
      const response = await jsonRequest(origin, '/api/auth/forgot-password', {
        method: 'POST',
        body: { email: 'dev@example.com' },
      })
      assert.equal(response.response.status, 202)
      assert.match(logs.join('\n'), /\d{6}/)
      assert.equal((await store.read('passwordResets')).length, 1)
    }, { store, developmentEmailFallback: true })

    logs.length = 0
    process.env.NODE_ENV = 'production'
    await withApi(async (origin) => {
      await jsonRequest(origin, '/api/auth/signup', {
        method: 'POST',
        body: { name: 'Production User', email: 'production@example.com', password: 'original-password' },
      })
      const response = await jsonRequest(origin, '/api/auth/forgot-password', {
        method: 'POST',
        body: { email: 'production@example.com' },
      })
      assert.equal(response.response.status, 503)
      assert.equal(response.data.error.code, 'EMAIL_UNAVAILABLE')
      assert.equal(logs.some((line) => line.includes('Development reset code')), false)
    }, { developmentEmailFallback: true })
  } finally {
    console.info = originalInfo
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV
    else process.env.NODE_ENV = originalNodeEnv
  }
})

async function withApi(run, { store = new MemoryStore(), ...options } = {}) {
  const uploadDir = await mkdtemp(path.join(tmpdir(), `web-solutions-uploads-${randomUUID()}-`))
  const server = createApp({ store, uploadDir, ...options }).listen(0)
  await new Promise((resolve) => server.once('listening', resolve))
  const origin = `http://127.0.0.1:${server.address().port}`
  try {
    await run(origin)
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
    await rm(uploadDir, { recursive: true, force: true })
  }
}

async function jsonRequest(origin, path, { method = 'GET', body, token, headers = {} } = {}) {
  const multipart = typeof FormData !== 'undefined' && body instanceof FormData
  const response = await fetch(`${origin}${path}`, {
    method,
    headers: {
      ...(body === undefined || multipart ? {} : { 'content-type': 'application/json' }),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    ...(body === undefined ? {} : { body: multipart ? body : JSON.stringify(body) }),
  })
  if (response.status === 204) return { response, data: null }
  return { response, data: await response.json() }
}

let originalAdminEmails
before(() => {
  originalAdminEmails = process.env.ADMIN_EMAILS
})
after(() => {
  if (originalAdminEmails === undefined) delete process.env.ADMIN_EMAILS
  else process.env.ADMIN_EMAILS = originalAdminEmails
})

test('health and catalog endpoints return seeded data and validate filters', async () => {
  await withApi(async (origin) => {
    const health = await jsonRequest(origin, '/api/health')
    assert.equal(health.response.status, 200)
    assert.deepEqual(health.data, { status: 'ok' })

    const freeTemplates = await jsonRequest(origin, '/api/templates?price=free')
    assert.equal(freeTemplates.response.status, 200)
    assert.equal(freeTemplates.data.length, 2)

    const invalidFilter = await jsonRequest(origin, '/api/templates?price=invalid')
    assert.equal(invalidFilter.response.status, 400)
    assert.equal(invalidFilter.data.error.code, 'INVALID_INPUT')

    const freelancer = await jsonRequest(origin, '/api/freelancers/Gagan G Sonar')
    assert.equal(freelancer.data.name, 'Gagan G Sonar')
  })
})

test('authentication endpoints rate-limit repeated attempts', async () => {
  await withApi(async (origin) => {
    let response
    for (let attempt = 0; attempt < 11; attempt += 1) {
      response = await jsonRequest(origin, '/api/auth/login', {
        method: 'POST',
        body: { email: 'bad@example.com', password: 'bad-password' },
      })
    }
    assert.equal(response.response.status, 429)
    assert.equal(response.data.error.code, 'RATE_LIMITED')
  })
})

test('signup validates credentials, hashes passwords, and authenticates protected endpoints', async () => {
  const store = new MemoryStore()
  await withApi(async (origin) => {
    const invalid = await jsonRequest(origin, '/api/auth/signup', {
      method: 'POST',
      body: { name: 'A', email: 'not-an-email', password: 'short' },
    })
    assert.equal(invalid.response.status, 400)

    const signup = await jsonRequest(origin, '/api/auth/signup', {
      method: 'POST',
      body: { name: 'Example User', email: 'user@example.com', password: 'long-enough-password' },
    })
    assert.equal(signup.response.status, 201)
    assert.ok(signup.data.token)
    assert.match(signup.response.headers.get('set-cookie') ?? '', /websolutions_session=.*HttpOnly/i)
    assert.match(signup.data.user.role, /^(user|admin)$/)
    assert.equal('passwordHash' in signup.data.user, false)
    const storedUser = (await store.read('users')).find((user) => user.email === 'user@example.com')
    assert.match(storedUser.passwordHash, /^\$2[aby]\$/)
    assert.equal(storedUser.passwordSalt, null)
    const storedProfile = (await store.read('profiles')).find((profile) => profile.userId === storedUser.id)
    assert.equal(storedProfile.email, storedUser.email)
    const storedSession = (await store.read('sessions'))[0]
    assert.notEqual(storedSession.tokenHash, signup.data.token)
    assert.equal('token' in storedSession, false)

    const duplicate = await jsonRequest(origin, '/api/auth/signup', {
      method: 'POST',
      body: { name: 'Example User', email: 'USER@example.com', password: 'long-enough-password' },
    })
    assert.equal(duplicate.response.status, 409)

    const login = await jsonRequest(origin, '/api/auth/login', {
      method: 'POST',
      body: { email: 'user@example.com', password: 'long-enough-password' },
    })
    assert.equal(login.response.status, 200)

    const unauthorized = await jsonRequest(origin, '/api/dashboard')
    assert.equal(unauthorized.response.status, 401)
    const dashboard = await jsonRequest(origin, '/api/dashboard', { token: signup.data.token })
    assert.equal(dashboard.response.status, 200)
    assert.equal(dashboard.data.user.email, 'user@example.com')
  }, { store })
})

test('profiles, preferences, cookie sessions, and CSRF protection work together', async () => {
  const store = new MemoryStore()
  await withApi(async (origin) => {
    const signup = await jsonRequest(origin, '/api/auth/signup', {
      method: 'POST',
      body: { name: 'Profile User', email: 'profile@example.com', password: 'long-enough-password' },
    })
    const userCookie = (signup.response.headers.get('set-cookie') ?? '').split(';')[0]
    assert.match(userCookie, /^websolutions_session=/)

    const blocked = await jsonRequest(origin, '/api/auth/profile', {
      method: 'PATCH',
      headers: { cookie: userCookie },
      body: { name: 'Updated Profile', bio: '', location: '', website: '', avatarUrl: '' },
    })
    assert.equal(blocked.response.status, 403)

    const csrf = await jsonRequest(origin, '/api/auth/csrf')
    const csrfCookie = (csrf.response.headers.get('set-cookie') ?? '').split(';')[0]
    const headers = {
      cookie: `${userCookie}; ${csrfCookie}`,
      'x-csrf-token': csrf.data.token,
    }
    const savedProfile = await jsonRequest(origin, '/api/auth/profile', {
      method: 'PATCH',
      headers,
      body: {
        name: 'Updated Profile',
        bio: 'A short profile.',
        location: 'Toronto',
        website: 'https://example.test/',
        avatarUrl: '',
      },
    })
    assert.equal(savedProfile.response.status, 200)
    assert.equal(savedProfile.data.name, 'Updated Profile')
    assert.equal(savedProfile.data.email, 'profile@example.com')

    const photo = new FormData()
    photo.set('avatar', new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], { type: 'image/png' }), 'avatar.png')
    const uploadedPhoto = await jsonRequest(origin, '/api/auth/profile/avatar', {
      method: 'POST',
      headers,
      body: photo,
    })
    assert.equal(uploadedPhoto.response.status, 200)
    assert.match(uploadedPhoto.data.avatarUrl, /\/uploads\/avatars\/.+\.png$/)
    const avatarResponse = await fetch(`${origin}${new URL(uploadedPhoto.data.avatarUrl).pathname}`)
    assert.equal(avatarResponse.status, 200)

    const profileWithUploadedPhoto = await jsonRequest(origin, '/api/auth/profile', {
      method: 'PATCH',
      headers,
      body: {
        name: 'Updated Profile',
        bio: 'A short profile.',
        location: 'Toronto',
        website: 'https://example.test/',
        avatarUrl: uploadedPhoto.data.avatarUrl,
      },
    })
    assert.equal(profileWithUploadedPhoto.response.status, 200)
    assert.equal(profileWithUploadedPhoto.data.avatarUrl, uploadedPhoto.data.avatarUrl)

    const invalidPhoto = new FormData()
    invalidPhoto.set('avatar', new Blob(['not an image'], { type: 'text/plain' }), 'avatar.txt')
    const rejectedPhoto = await jsonRequest(origin, '/api/auth/profile/avatar', {
      method: 'POST',
      headers,
      body: invalidPhoto,
    })
    assert.equal(rejectedPhoto.response.status, 400)
    assert.equal(rejectedPhoto.data.error.code, 'INVALID_FILE')

    const preferences = await jsonRequest(origin, '/api/auth/preferences', {
      method: 'PATCH',
      headers,
      body: {
        notificationPreferences: { emailUpdates: false, productUpdates: true },
        templatePreferences: { defaultCategory: 'Portfolio', selectedTemplateId: '' },
      },
    })
    assert.equal(preferences.response.status, 200)
    assert.deepEqual(preferences.data.notificationPreferences, { emailUpdates: false, productUpdates: true })
    assert.deepEqual(preferences.data.templatePreferences, { defaultCategory: 'Portfolio', selectedTemplateId: '' })

    const cookieProfile = await jsonRequest(origin, '/api/auth/profile', { headers: { cookie: userCookie } })
    assert.equal(cookieProfile.data.name, 'Updated Profile')
    const dashboard = await jsonRequest(origin, '/api/dashboard', { token: signup.data.token })
    assert.equal(dashboard.data.profile.name, 'Updated Profile')
    assert.equal('databaseAnalysis' in dashboard.data, false)
  }, { store })
})

test('admin bootstrap grants only the configured account and supports user management', async () => {
  const store = new MemoryStore()
  await store.transact((data) => {
    data.users.push({
      id: randomUUID(),
      name: 'Regular User',
      email: 'regular@example.com',
      passwordSalt: null,
      passwordHash: 'unusable',
      createdAt: new Date().toISOString(),
    })
  })
  await import('../controllers/auth-controller.mjs').then(({ seedAdminAccount }) =>
    seedAdminAccount(store, { email: 'root@example.com', password: 'admin-password-123', name: 'Abhilash S A' }),
  )

  const adminProfile = (await store.read('profiles')).find((profile) => profile.email === 'root@example.com')
  assert.equal(adminProfile.name, 'Abhilash S A')

  await withApi(async (origin) => {
    const regular = await jsonRequest(origin, '/api/auth/login', {
      method: 'POST',
      body: { email: 'regular@example.com', password: 'unused-password' },
    })
    assert.equal(regular.response.status, 401)

    const admin = await jsonRequest(origin, '/api/auth/login', {
      method: 'POST',
      body: { email: 'root@example.com', password: 'admin-password-123' },
    })
    assert.equal(admin.data.user.role, 'admin')
    assert.equal(admin.data.user.name, 'Abhilash S A')
    const managedUsers = await jsonRequest(origin, '/api/admin/users', { token: admin.data.token })
    assert.equal(managedUsers.response.status, 200)
    assert.equal(managedUsers.data.length, 2)

    const regularSignup = await jsonRequest(origin, '/api/auth/signup', {
      method: 'POST',
      body: { name: 'Regular User', email: 'regular2@example.com', password: 'long-enough-password' },
    })
    const denied = await jsonRequest(origin, '/api/admin/users', { token: regularSignup.data.token })
    assert.equal(denied.response.status, 403)
    assert.equal(denied.data.error.message, 'Admin access is not enabled for this account')
    const promoted = await jsonRequest(origin, `/api/admin/users/${regularSignup.data.user.id}`, {
      method: 'PATCH',
      token: admin.data.token,
      body: { role: 'admin' },
    })
    assert.equal(promoted.data.role, 'admin')
  }, { store })
})

test('successful logins create a message in each admin inbox', async () => {
  const store = new MemoryStore()
  await import('../controllers/auth-controller.mjs').then(({ seedAdminAccount }) =>
    seedAdminAccount(store, { email: 'admin-inbox@example.com', password: 'admin-inbox-password', name: 'Abhilash S A' }),
  )
  const adminId = (await store.read('users')).find((user) => user.email === 'admin-inbox@example.com').id

  await withApi(async (origin) => {
    const signup = await jsonRequest(origin, '/api/auth/signup', {
      method: 'POST',
      body: { name: 'Inbox User', email: 'inbox-user@example.com', password: 'long-enough-password' },
    })
    const signupConversations = await jsonRequest(origin, '/api/conversations', { token: signup.data.token })
    assert.equal(signupConversations.data.length, 1)
    assert.equal(signupConversations.data[0].id, `admin-${adminId}`)
    await store.transact((data) => data.conversations.push({
      id: 'legacy-freelancer-chat',
      ownerId: signup.data.user.id,
      name: 'Harshith',
      messages: [{ id: 'legacy-message', from: 'them', text: 'Old direct chat', time: '10:00 AM' }],
    }))

    const userLogin = await jsonRequest(origin, '/api/auth/login', {
      method: 'POST',
      body: { email: 'inbox-user@example.com', password: 'long-enough-password' },
    })
    assert.equal(userLogin.response.status, 200)
    const userConversations = await jsonRequest(origin, '/api/conversations', { token: userLogin.data.token })
    assert.equal(userConversations.data.length, 1)
    const userAdminConversation = userConversations.data.find((item) => item.id === `admin-${adminId}`)
    assert.ok(userAdminConversation)
    assert.equal(userAdminConversation.name, 'Abhilash S A')
    assert.equal(userAdminConversation.preview, 'Welcome to WebSolutions, Inbox User. This is your direct chat with the admin.')

    const adminLogin = await jsonRequest(origin, '/api/auth/login', {
      method: 'POST',
      body: { email: 'admin-inbox@example.com', password: 'admin-inbox-password' },
    })
    const conversations = await jsonRequest(origin, '/api/conversations', { token: adminLogin.data.token })
    const loginConversation = conversations.data.find((item) => item.id === `login-${signup.data.user.id}`)
    assert.ok(loginConversation)

    const messages = await jsonRequest(origin, `/api/conversations/${loginConversation.id}/messages`, {
      token: adminLogin.data.token,
    })
    assert.equal(messages.data.length, 2)
    assert.equal(messages.data[0].from, 'them')
    assert.match(messages.data[0].text, /Inbox User \(inbox-user@example\.com\) logged in at/)
    assert.match(messages.data[1].text, /Inbox User \(inbox-user@example\.com\) logged in at/)

    const controller = new AbortController()
    const response = await fetch(`${origin}/api/events`, {
      headers: { authorization: `Bearer ${adminLogin.data.token}` },
      signal: controller.signal,
    })
    assert.equal(response.status, 200)
    const reader = response.body.getReader()
    try {
      await jsonRequest(origin, `/api/conversations/${userAdminConversation.id}/messages`, {
        method: 'POST',
        token: userLogin.data.token,
        body: { text: 'I need help with my account.' },
      })
      let payload = ''
      while (!payload.includes('I need help with my account.')) {
        const { done, value } = await reader.read()
        assert.equal(done, false)
        payload += new TextDecoder().decode(value)
      }
      assert.match(payload, /"text":"I need help with my account\."/)

      const updatedAdminMessages = await jsonRequest(origin, `/api/conversations/${loginConversation.id}/messages`, {
        token: adminLogin.data.token,
      })
      assert.equal(updatedAdminMessages.data.at(-1).text, 'I need help with my account.')
      assert.equal(updatedAdminMessages.data.at(-1).from, 'them')
    } finally {
      await reader.cancel()
      controller.abort()
    }
  }, { store })
})

test('database analysis is available only to the configured admin email', async () => {
  const store = new MemoryStore()
  await import('../controllers/auth-controller.mjs').then(({ seedAdminAccount }) =>
    seedAdminAccount(store, {
      email: 'abhilash6480@gmail.com',
      password: 'database-admin-password',
      name: 'Abhilash S A',
    }),
  )

  await withApi(async (origin) => {
    const regular = await jsonRequest(origin, '/api/auth/signup', {
      method: 'POST',
      body: { name: 'Regular User', email: 'regular-analysis@example.com', password: 'long-enough-password' },
    })
    const regularDashboard = await jsonRequest(origin, '/api/dashboard', { token: regular.data.token })
    const regularAdminSummary = await jsonRequest(origin, '/api/admin/summary', { token: regular.data.token })
    assert.equal('databaseAnalysis' in regularDashboard.data, false)
    assert.equal(regularAdminSummary.response.status, 403)

    const admin = await jsonRequest(origin, '/api/auth/login', {
      method: 'POST',
      body: { email: 'abhilash6480@gmail.com', password: 'database-admin-password' },
    })
    const dashboard = await jsonRequest(origin, '/api/dashboard', { token: admin.data.token })
    const summary = await jsonRequest(origin, '/api/admin/summary', { token: admin.data.token })
    assert.equal(dashboard.data.databaseAnalysis.recordCounts.users, 2)
    assert.equal(summary.data.databaseAnalysis.recordCounts.profiles, 2)
  }, { store })
})

test('orders and seller templates validate input and persist records', async () => {
  await withApi(async (origin) => {
    const signup = await jsonRequest(origin, '/api/auth/signup', {
      method: 'POST',
      body: { name: 'Seller User', email: 'seller@example.com', password: 'long-enough-password' },
    })

    const token = signup.data.token

    const badOrder = await jsonRequest(origin, '/api/orders', {
      method: 'POST',
      token,
      body: { templateId: 'luxury-watches', paymentMethod: 'card', cardNumber: '4111111111111111' },
    })
    assert.equal(badOrder.response.status, 400)

    const order = await jsonRequest(origin, '/api/orders', {
      method: 'POST',
      token,
      body: { templateId: 'luxury-watches', paymentMethod: 'card' },
    })
    assert.equal(order.response.status, 201)
    assert.equal(order.data.order.status, 'Pending')
    assert.equal(order.data.order.amount, 1758.9)

    const hire = await jsonRequest(origin, '/api/orders', {
      method: 'POST',
      token,
      body: { freelancerId: 'Gagan G Sonar', hours: 2, paymentMethod: 'card' },
    })
    assert.equal(hire.response.status, 201)
    assert.equal(hire.data.order.amount, 13200)
    assert.equal(hire.data.order.status, 'Pending')
    const savedOrder = await jsonRequest(origin, `/api/orders/${encodeURIComponent(hire.data.order.id)}`, { token })
    assert.equal(savedOrder.data.freelancerId, 'Gagan G Sonar')

    const wallet = await jsonRequest(origin, '/api/seller/wallet', { token })
    assert.equal(wallet.data.balance, 0)
    assert.equal(wallet.data.payoutsEnabled, false)
    const invalidWithdrawal = await jsonRequest(origin, '/api/seller/withdrawals', {
      method: 'POST',
      token,
      body: { amount: 0 },
    })
    assert.equal(invalidWithdrawal.response.status, 400)
    const withdrawal = await jsonRequest(origin, '/api/seller/withdrawals', {
      method: 'POST',
      token,
      body: { amount: 350 },
    })
    assert.equal(withdrawal.response.status, 503)
    const updatedWallet = await jsonRequest(origin, '/api/seller/wallet', { token })
    assert.equal(updatedWallet.data.balance, 0)

    const upload = new FormData()
    upload.set('name', 'New Landing Page')
    upload.set('category', 'Landing Page')
    upload.set('price', '0')
    upload.set('archive', new Blob([new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00])], { type: 'application/zip' }), 'landing-page.zip')
    const template = await jsonRequest(origin, '/api/seller/templates', { method: 'POST', token, body: upload })
    assert.equal(template.response.status, 201)
    assert.equal(template.data.template.premium, false)

    const sellerTemplates = await jsonRequest(origin, '/api/seller/templates', { token })
    assert.equal(sellerTemplates.data.length, 1)
    const invalidPreviewUrl = await jsonRequest(origin, `/api/seller/templates/${template.data.template.id}`, {
      method: 'PATCH',
      token,
      body: { name: 'Updated Landing Page', category: 'Landing Page', price: 250, previewUrl: 'http://unsafe.example.test' },
    })
    assert.equal(invalidPreviewUrl.response.status, 400)
    const updatedTemplate = await jsonRequest(origin, `/api/seller/templates/${template.data.template.id}`, {
      method: 'PATCH',
      token,
      body: {
        name: 'Updated Landing Page',
        category: 'Landing Page',
        price: 250,
        description: 'Updated listing.',
        previewUrl: 'https://demo.example.test/updated',
      },
    })
    assert.equal(updatedTemplate.response.status, 200)
    assert.equal(updatedTemplate.data.template.status, 'Pending')
    assert.equal(updatedTemplate.data.template.description, 'Updated listing.')
    assert.equal(updatedTemplate.data.template.previewUrl, 'https://demo.example.test/updated')
  })
})

test('messages are authenticated and validate message content', async () => {
  const store = new MemoryStore()
  await import('../controllers/auth-controller.mjs').then(({ seedAdminAccount }) =>
    seedAdminAccount(store, { email: 'message-admin@example.com', password: 'message-admin-password' }),
  )
  const adminId = (await store.read('users')).find((user) => user.email === 'message-admin@example.com').id

  await withApi(async (origin) => {
    const signup = await jsonRequest(origin, '/api/auth/signup', {
      method: 'POST',
      body: { name: 'Message User', email: 'message@example.com', password: 'long-enough-password' },
    })
    const conversationId = `admin-${adminId}`
    const messagesPath = `/api/conversations/${conversationId}/messages`
    const conversations = await jsonRequest(origin, '/api/conversations', { token: signup.data.token })
    assert.equal(conversations.data.length, 1)
    assert.equal(conversations.data[0].id, conversationId)

    const freelancerChat = await jsonRequest(origin, '/api/conversations', {
      method: 'POST',
      token: signup.data.token,
      body: { freelancerId: 'Gagan G Sonar' },
    })
    assert.equal(freelancerChat.response.status, 403)
    assert.equal(freelancerChat.data.error.code, 'ADMIN_CHAT_ONLY')

    for (const text of ['', ' \t ', null]) {
      const empty = await jsonRequest(origin, messagesPath, {
        method: 'POST',
        token: signup.data.token,
        body: { text },
      })
      assert.equal(empty.response.status, 400)
    }

    const sent = await jsonRequest(origin, messagesPath, {
      method: 'POST',
      token: signup.data.token,
      body: { text: 'Can you share the details?' },
    })
    assert.equal(sent.response.status, 201)
    assert.equal(sent.data.text, 'Can you share the details?')

    const attachmentForm = new FormData()
    attachmentForm.set('text', 'Here is the requested document.')
    attachmentForm.set('attachment', new Blob(['%PDF-1.7\nsafe test file'], { type: 'application/pdf' }), 'project brief.pdf')
    const attached = await jsonRequest(origin, messagesPath, {
      method: 'POST',
      token: signup.data.token,
      body: attachmentForm,
    })
    assert.equal(attached.response.status, 201)
    assert.deepEqual(attached.data.attachment, {
      name: 'project brief.pdf',
      size: Buffer.byteLength('%PDF-1.7\nsafe test file'),
      url: `/conversations/${conversationId}/messages/${attached.data.id}/attachment`,
    })
    assert.equal('fileName' in attached.data.attachment, false)
    const downloaded = await fetch(`${origin}/api${attached.data.attachment.url}`, {
      headers: { authorization: `Bearer ${signup.data.token}` },
    })
    assert.equal(downloaded.status, 200)
    assert.match(downloaded.headers.get('content-disposition'), /attachment/)
    assert.equal(await downloaded.text(), '%PDF-1.7\nsafe test file')
    const messageList = await jsonRequest(origin, messagesPath, { token: signup.data.token })
    assert.equal(messageList.data.find((message) => message.id === attached.data.id).attachment.url, attached.data.attachment.url)
    assert.ok(messageList.data.every((message) =>
      (typeof message.text === 'string' && message.text.trim().length > 0) || Boolean(message.attachment),
    ))

    const invalidAttachment = new FormData()
    invalidAttachment.set('attachment', new Blob(['not a PDF'], { type: 'application/pdf' }), 'bad.pdf')
    const invalidFile = await jsonRequest(origin, messagesPath, {
      method: 'POST',
      token: signup.data.token,
      body: invalidAttachment,
    })
    assert.equal(invalidFile.response.status, 400)

    const janeChat = await jsonRequest(origin, '/api/conversations', {
      method: 'POST',
      token: signup.data.token,
      body: { freelancerId: 'Harshith' },
    })
    assert.equal(janeChat.response.status, 403)

    const secondUser = await jsonRequest(origin, '/api/auth/signup', {
      method: 'POST',
      body: { name: 'Other User', email: 'other@example.com', password: 'long-enough-password' },
    })
    const privateMessages = await jsonRequest(origin, messagesPath, { token: secondUser.data.token })
    assert.equal(privateMessages.response.status, 200)
    assert.equal(privateMessages.data.some((message) => message.text === 'Can you share the details?'), false)
    const privateAttachment = await fetch(`${origin}/api${attached.data.attachment.url}`, {
      headers: { authorization: `Bearer ${secondUser.data.token}` },
    })
    assert.equal(privateAttachment.status, 404)

    const invalid = await jsonRequest(origin, messagesPath, {
      method: 'POST',
      token: signup.data.token,
      body: { text: '   ' },
    })
    assert.equal(invalid.response.status, 400)
  }, { store })
})

test('message events are streamed to the authenticated user in real time', async () => {
  const store = new MemoryStore()
  await import('../controllers/auth-controller.mjs').then(({ seedAdminAccount }) =>
    seedAdminAccount(store, { email: 'live-admin@example.com', password: 'live-admin-password' }),
  )
  const adminId = (await store.read('users')).find((user) => user.email === 'live-admin@example.com').id

  await withApi(async (origin) => {
    const signup = await jsonRequest(origin, '/api/auth/signup', {
      method: 'POST',
      body: { name: 'Live Message User', email: 'live-message@example.com', password: 'long-enough-password' },
    })
    const adminLogin = await jsonRequest(origin, '/api/auth/login', {
      method: 'POST',
      body: { email: 'live-admin@example.com', password: 'live-admin-password' },
    })
    const adminConversationId = `login-${signup.data.user.id}`
    const controller = new AbortController()
    const response = await fetch(`${origin}/api/events`, {
      headers: { authorization: `Bearer ${adminLogin.data.token}` },
      signal: controller.signal,
    })
    assert.equal(response.status, 200)

    const reader = response.body.getReader()
    try {
      const sent = await jsonRequest(origin, `/api/conversations/admin-${adminId}/messages`, {
        method: 'POST',
        token: signup.data.token,
        body: { text: 'Live update test' },
      })
      assert.equal(sent.response.status, 201)

      let payload = ''
      while (!payload.includes('"type":"message"')) {
        const { done, value } = await reader.read()
        assert.equal(done, false)
        payload += new TextDecoder().decode(value)
      }
      assert.match(payload, /"text":"Live update test"/)
      const adminMessages = await jsonRequest(origin, `/api/conversations/${adminConversationId}/messages`, {
        token: adminLogin.data.token,
      })
      assert.equal(adminMessages.data.at(-1).text, 'Live update test')
    } finally {
      await reader.cancel()
      controller.abort()
    }
  }, { store })
})

test('logout invalidates the session token', async () => {
  await withApi(async (origin) => {
    const signup = await jsonRequest(origin, '/api/auth/signup', {
      method: 'POST',
      body: { name: 'Logout User', email: 'logout@example.com', password: 'long-enough-password' },
    })
    const logout = await jsonRequest(origin, '/api/auth/logout', { method: 'POST', token: signup.data.token })
    assert.equal(logout.response.status, 204)
    const unauthorized = await jsonRequest(origin, '/api/dashboard', { token: signup.data.token })
    assert.equal(unauthorized.response.status, 401)
  })
})

test('paid orders use verified checkout webhooks and credit sellers once', async () => {
  const store = new MemoryStore()
  const paymentService = {
    getSupportedPaymentMethods() {
      return ['card', 'upi']
    },
    async createCheckoutSession(order) {
      return { id: `cs_${order.id}`, url: 'https://checkout.example.test/session' }
    },
    constructWebhookEvent(payload, signature) {
      if (signature !== 'test-signature' || !Buffer.isBuffer(payload)) throw new Error('Invalid signature')
      return JSON.parse(payload.toString('utf8'))
    },
  }
  await withApi(async (origin) => {
    const config = await jsonRequest(origin, '/api/payments/config')
    assert.deepEqual(config.data, { stripeEnabled: true, methods: ['card', 'upi'] })
    const seller = await jsonRequest(origin, '/api/auth/signup', {
      method: 'POST',
      body: { name: 'Template Seller', email: 'template-seller@example.com', password: 'long-enough-password' },
    })
    await store.transact((data) => data.templates.push({
      id: 'seller-template',
      name: 'Seller Template',
      category: 'Business',
      price: 100,
      premium: true,
      rating: 0,
      reviews: 0,
      image: '/placeholder.svg',
      seller: 'Template Seller',
      description: 'A paid template.',
      status: 'Published',
      ownerId: seller.data.user.id,
      archiveFile: 'seller-template.zip',
    }))
    const buyer = await jsonRequest(origin, '/api/auth/signup', {
      method: 'POST',
      body: { name: 'Template Buyer', email: 'template-buyer@example.com', password: 'long-enough-password' },
    })
    const unsupportedMethod = await jsonRequest(origin, '/api/orders', {
      method: 'POST',
      token: buyer.data.token,
      body: { templateId: 'seller-template', paymentMethod: 'paypal' },
    })
    assert.equal(unsupportedMethod.response.status, 422)
    const created = await jsonRequest(origin, '/api/orders', {
      method: 'POST',
      token: buyer.data.token,
      body: { templateId: 'seller-template', paymentMethod: 'upi' },
    })
    assert.equal(created.response.status, 201)
    assert.equal(created.data.order.amount, 110)
    assert.equal(created.data.checkoutUrl, 'https://checkout.example.test/session')

    const order = created.data.order
    const event = {
      type: 'checkout.session.completed',
      data: {
        object: {
          id: order.stripeCheckoutSessionId,
          payment_status: 'paid',
          amount_total: 11000,
          currency: 'inr',
          metadata: { orderId: order.id, userId: buyer.data.user.id },
          payment_intent: 'pi_test',
        },
      },
    }
    const badSignature = await fetch(`${origin}/api/payments/stripe/webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'stripe-signature': 'invalid' },
      body: JSON.stringify(event),
    })
    assert.equal(badSignature.status, 400)

    const mismatch = structuredClone(event)
    mismatch.data.object.amount_total = 10900
    const badAmount = await fetch(`${origin}/api/payments/stripe/webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'stripe-signature': 'test-signature' },
      body: JSON.stringify(mismatch),
    })
    assert.equal(badAmount.status, 409)

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const webhook = await fetch(`${origin}/api/payments/stripe/webhook`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'stripe-signature': 'test-signature' },
        body: JSON.stringify(event),
      })
      assert.equal(webhook.status, 200)
    }

    const savedOrder = await jsonRequest(origin, `/api/orders/${encodeURIComponent(order.id)}`, { token: buyer.data.token })
    assert.equal(savedOrder.data.paymentStatus, 'Paid')
    assert.equal(savedOrder.data.status, 'Completed')
    const wallet = await jsonRequest(origin, '/api/seller/wallet', { token: seller.data.token })
    assert.equal(wallet.data.balance, 100)
    assert.equal(wallet.data.totalEarnings, 100)
    assert.equal(wallet.data.transactions.length, 1)

    await store.transact((data) => {
      data.wallets[buyer.data.user.id].balance = 500
    })
    const walletOrder = await jsonRequest(origin, '/api/orders', {
      method: 'POST',
      token: buyer.data.token,
      body: { templateId: 'seller-template', paymentMethod: 'wallet' },
    })
    assert.equal(walletOrder.response.status, 201)
    assert.equal(walletOrder.data.order.paymentStatus, 'Paid')
    assert.equal(walletOrder.data.order.status, 'Completed')
    assert.equal(walletOrder.data.checkoutUrl, null)
    const buyerWallet = await jsonRequest(origin, '/api/seller/wallet', { token: buyer.data.token })
    assert.equal(buyerWallet.data.balance, 390)
    const sellerWallet = await jsonRequest(origin, '/api/seller/wallet', { token: seller.data.token })
    assert.equal(sellerWallet.data.balance, 200)
    assert.equal(sellerWallet.data.transactions.length, 2)

    await store.transact((data) => {
      data.wallets[buyer.data.user.id].balance = 50
    })
    const insufficient = await jsonRequest(origin, '/api/orders', {
      method: 'POST',
      token: buyer.data.token,
      body: { templateId: 'seller-template', paymentMethod: 'wallet' },
    })
    assert.equal(insufficient.response.status, 422)
    const unchangedWallet = await jsonRequest(origin, '/api/seller/wallet', { token: buyer.data.token })
    assert.equal(unchangedWallet.data.balance, 50)
  }, { store, paymentService })
})

test('Stripe Connect onboarding and withdrawals reserve funds and safely retry transfers', async () => {
  const store = new MemoryStore()
  const transferCalls = []
  let shouldTimeout = true
  let shouldReject = false
  const paymentService = {
    isPayoutsConfigured: () => true,
    async createConnectedAccount(user) {
      return { id: `acct_${user.id}` }
    },
    async createAccountLink(accountId) {
      return { url: `https://connect.example.test/${accountId}` }
    },
    async getConnectedAccountStatus(accountId) {
      return { detailsSubmitted: true, payoutsEnabled: accountId.startsWith('acct_') }
    },
    async createTransfer(transfer) {
      transferCalls.push(transfer)
      if (shouldReject) {
        const error = new Error('transfer rejected')
        error.statusCode = 400
        throw error
      }
      if (shouldTimeout) {
        shouldTimeout = false
        throw new Error('simulated network timeout')
      }
      return { id: `tr_${transfer.idempotencyKey}` }
    },
  }
  await withApi(async (origin) => {
    const signup = await jsonRequest(origin, '/api/auth/signup', {
      method: 'POST',
      body: { name: 'Payout Seller', email: 'payout@example.com', password: 'long-enough-password' },
    })
    await store.transact((data) => {
      data.wallets[signup.data.user.id].balance = 1000
    })
    const invalidOnboarding = await jsonRequest(origin, '/api/seller/payouts/onboarding', {
      method: 'POST',
      token: signup.data.token,
      body: { accountId: 'attacker-chosen' },
    })
    assert.equal(invalidOnboarding.response.status, 400)
    const onboarding = await jsonRequest(origin, '/api/seller/payouts/onboarding', {
      method: 'POST',
      token: signup.data.token,
    })
    assert.equal(onboarding.data.url, `https://connect.example.test/acct_${signup.data.user.id}`)

    const initialWallet = await jsonRequest(origin, '/api/seller/wallet', { token: signup.data.token })
    assert.equal(initialWallet.data.payoutsEnabled, true)
    const firstAttempt = await jsonRequest(origin, '/api/seller/withdrawals', {
      method: 'POST',
      token: signup.data.token,
      body: { amount: 250 },
    })
    assert.equal(firstAttempt.response.status, 202)
    assert.equal(firstAttempt.data.pending, true)
    const pendingWallet = await jsonRequest(origin, '/api/seller/wallet', { token: signup.data.token })
    assert.equal(pendingWallet.data.balance, 750)
    assert.equal(pendingWallet.data.withdrawals[0].status, 'Processing')

    const retry = await jsonRequest(origin, `/api/seller/withdrawals/${encodeURIComponent(firstAttempt.data.withdrawal.id)}/retry`, {
      method: 'POST',
      token: signup.data.token,
    })
    assert.equal(retry.response.status, 200)
    assert.equal(retry.data.withdrawal.status, 'Paid')
    assert.equal(transferCalls.length, 2)
    assert.equal(transferCalls[0].idempotencyKey, transferCalls[1].idempotencyKey)

    const completedWallet = await jsonRequest(origin, '/api/seller/wallet', { token: signup.data.token })
    assert.equal(completedWallet.data.balance, 750)
    assert.equal(completedWallet.data.totalWithdrawn, 250)
    assert.equal(completedWallet.data.withdrawals[0].status, 'Paid')
    const excessive = await jsonRequest(origin, '/api/seller/withdrawals', {
      method: 'POST',
      token: signup.data.token,
      body: { amount: 800 },
    })
    assert.equal(excessive.response.status, 422)

    shouldReject = true
    const rejected = await jsonRequest(origin, '/api/seller/withdrawals', {
      method: 'POST',
      token: signup.data.token,
      body: { amount: 100 },
    })
    assert.equal(rejected.response.status, 502)
    const refundedWallet = await jsonRequest(origin, '/api/seller/wallet', { token: signup.data.token })
    assert.equal(refundedWallet.data.balance, 750)
    assert.equal(refundedWallet.data.withdrawals[0].status, 'Failed')
    assert.equal(refundedWallet.data.totalWithdrawn, 250)
  }, { store, paymentService })
})

test('password recovery uses a one-time hashed code and revokes existing sessions', async () => {
  const store = new MemoryStore()
  let resetCode
  const emailService = {
    async sendPasswordReset(message) {
      resetCode = message.code
    },
  }
  await withApi(async (origin) => {
    const signup = await jsonRequest(origin, '/api/auth/signup', {
      method: 'POST',
      body: { name: 'Reset User', email: 'reset@example.com', password: 'original-password' },
    })
    const request = await jsonRequest(origin, '/api/auth/forgot-password', {
      method: 'POST',
      body: { email: 'reset@example.com' },
    })
    assert.equal(request.response.status, 202)
    assert.equal(request.data.message, 'If the account exists, a reset code has been sent.')
    assert.match(resetCode, /^\d{6}$/)
    const resetRecord = (await store.read('passwordResets'))[0]
    assert.notEqual(resetRecord.codeHash, resetCode)
    assert.ok(Date.parse(resetRecord.expiresAt) > Date.now())

    const unknownAccount = await jsonRequest(origin, '/api/auth/forgot-password', {
      method: 'POST',
      body: { email: 'unknown@example.com' },
    })
    assert.equal(unknownAccount.response.status, request.response.status)
    assert.deepEqual(unknownAccount.data, request.data)

    const reset = await jsonRequest(origin, '/api/auth/reset-password', {
      method: 'POST',
      body: { email: 'reset@example.com', code: resetCode, password: 'replacement-password' },
    })
    assert.equal(reset.response.status, 200)
    const oldSession = await jsonRequest(origin, '/api/dashboard', { token: signup.data.token })
    assert.equal(oldSession.response.status, 401)

    const oldPassword = await jsonRequest(origin, '/api/auth/login', {
      method: 'POST',
      body: { email: 'reset@example.com', password: 'original-password' },
    })
    assert.equal(oldPassword.response.status, 401)
    const newPassword = await jsonRequest(origin, '/api/auth/login', {
      method: 'POST',
      body: { email: 'reset@example.com', password: 'replacement-password' },
    })
    assert.equal(newPassword.response.status, 200)
    const reusedToken = await jsonRequest(origin, '/api/auth/reset-password', {
      method: 'POST',
      body: { email: 'reset@example.com', code: resetCode, password: 'another-password' },
    })
    assert.equal(reusedToken.response.status, 400)

    await jsonRequest(origin, '/api/auth/forgot-password', {
      method: 'POST',
      body: { email: 'reset@example.com' },
    })
    const expiredCode = resetCode
    await store.transact((data) => {
      data.passwordResets.find((item) => item.userId === signup.data.user.id).expiresAt =
        new Date(Date.now() - 1000).toISOString()
    })
    const expiredReset = await jsonRequest(origin, '/api/auth/reset-password', {
      method: 'POST',
      body: { email: 'reset@example.com', code: expiredCode, password: 'another-password' },
    })
    assert.equal(expiredReset.response.status, 400)
    assert.equal(expiredReset.data.error.code, 'INVALID_RESET_CODE')
  }, {
    store,
    emailService,
  })
})

test('password reset codes are locked after repeated invalid attempts', async () => {
  const store = new MemoryStore()
  let resetCode
  await withApi(async (origin) => {
    await jsonRequest(origin, '/api/auth/signup', {
      method: 'POST',
      body: { name: 'Code User', email: 'code@example.com', password: 'original-password' },
    })
    await jsonRequest(origin, '/api/auth/forgot-password', {
      method: 'POST',
      body: { email: 'code@example.com' },
    })
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const invalidCode = await jsonRequest(origin, '/api/auth/reset-password', {
        method: 'POST',
        body: { email: 'code@example.com', code: '000000', password: 'replacement-password' },
      })
      assert.equal(invalidCode.response.status, 400)
    }
    const locked = await jsonRequest(origin, '/api/auth/reset-password', {
      method: 'POST',
      body: { email: 'code@example.com', code: resetCode, password: 'replacement-password' },
    })
    assert.equal(locked.response.status, 400)
    assert.equal(locked.data.error.code, 'INVALID_RESET_CODE')
  }, {
    store,
    emailService: {
      async sendPasswordReset(message) {
        resetCode = message.code
      },
    },
  })
})

test('password recovery does not reveal accounts when email delivery fails', async () => {
  const store = new MemoryStore()
  await withApi(async (origin) => {
    await jsonRequest(origin, '/api/auth/signup', {
      method: 'POST',
      body: { name: 'Mail User', email: 'mail@example.com', password: 'long-enough-password' },
    })
    const known = await jsonRequest(origin, '/api/auth/forgot-password', {
      method: 'POST',
      body: { email: 'mail@example.com' },
    })
    const unknown = await jsonRequest(origin, '/api/auth/forgot-password', {
      method: 'POST',
      body: { email: 'absent@example.com' },
    })
    assert.equal(known.response.status, unknown.response.status)
    assert.deepEqual(known.data, unknown.data)
    assert.deepEqual(await store.read('passwordResets'), [])
  }, {
    store,
    emailService: {
      async sendPasswordReset() {
        throw new Error('SMTP unavailable in test')
      },
    },
  })
})

test('OAuth uses state and PKCE then exchanges a short-lived code for a session', async () => {
  const store = new MemoryStore()
  await import('../controllers/auth-controller.mjs').then(({ seedAdminAccount }) =>
    seedAdminAccount(store, { email: 'oauth-admin@example.com', password: 'oauth-admin-password' }),
  )
  const adminId = (await store.read('users')).find((user) => user.email === 'oauth-admin@example.com').id
  const fetchImpl = async (url, options) => {
    if (url === 'https://oauth2.googleapis.com/token') {
      const body = new URLSearchParams(options.body)
      assert.equal(body.get('code'), 'provider-code')
      assert.ok(body.get('code_verifier'))
      assert.equal(body.get('redirect_uri'), 'https://api.example.test/api/auth/oauth/google/callback')
      return new Response(JSON.stringify({ access_token: 'provider-access-token' }), { status: 200 })
    }
    if (url === 'https://openidconnect.googleapis.com/v1/userinfo') {
      return new Response(JSON.stringify({
        sub: 'google-user-1',
        email: 'oauth@example.com',
        email_verified: true,
        name: 'OAuth User',
      }), { status: 200 })
    }
    throw new Error(`Unexpected provider request: ${url}`)
  }
  await withApi(async (origin) => {
    const providers = await jsonRequest(origin, '/api/auth/providers')
    assert.deepEqual(providers.data.providers, ['google'])

    const start = await fetch(`${origin}/api/auth/oauth/google/start`, { redirect: 'manual' })
    assert.equal(start.status, 302)
    const authorization = new URL(start.headers.get('location'))
    assert.equal(authorization.hostname, 'accounts.google.com')
    assert.equal(authorization.searchParams.get('code_challenge_method'), 'S256')
    const state = authorization.searchParams.get('state')
    assert.ok(state)
    const cookie = /oauth_state_google=([^;]+)/.exec(start.headers.get('set-cookie') ?? '')?.[1]
    assert.equal(cookie, state)

    const callback = await fetch(
      `${origin}/api/auth/oauth/google/callback?${new URLSearchParams({ state, code: 'provider-code' })}`,
      { redirect: 'manual', headers: { cookie: `oauth_state_google=${cookie}` } },
    )
    assert.equal(callback.status, 302)
    const frontendCallback = new URL(callback.headers.get('location'))
    assert.equal(frontendCallback.origin, 'https://frontend.example.test')
    assert.equal(frontendCallback.pathname, '/auth/callback')
    const code = frontendCallback.searchParams.get('code')

    const exchange = await jsonRequest(origin, '/api/auth/oauth/exchange', {
      method: 'POST',
      body: { code },
    })
    assert.equal(exchange.response.status, 200)
    assert.deepEqual(exchange.data.user, {
      id: exchange.data.user.id,
      name: 'OAuth User',
      email: 'oauth@example.com',
      role: 'user',
    })
    const dashboard = await jsonRequest(origin, '/api/dashboard', { token: exchange.data.token })
    assert.equal(dashboard.response.status, 200)
    assert.equal('databaseAnalysis' in dashboard.data, false)
    const userConversations = await jsonRequest(origin, '/api/conversations', { token: exchange.data.token })
    assert.equal(userConversations.data.length, 1)
    assert.equal(userConversations.data[0].id, `admin-${adminId}`)

    const adminLogin = await jsonRequest(origin, '/api/auth/login', {
      method: 'POST',
      body: { email: 'oauth-admin@example.com', password: 'oauth-admin-password' },
    })
    const adminConversations = await jsonRequest(origin, '/api/conversations', { token: adminLogin.data.token })
    const oauthLoginConversation = adminConversations.data.find((item) => item.id === `login-${exchange.data.user.id}`)
    assert.ok(oauthLoginConversation)

    const reused = await jsonRequest(origin, '/api/auth/oauth/exchange', {
      method: 'POST',
      body: { code },
    })
    assert.equal(reused.response.status, 400)
  }, {
    oauthConfig: {
      google: {
        clientId: 'google-client',
        clientSecret: 'google-secret',
        callbackUrl: 'https://api.example.test/api/auth/oauth/google/callback',
      },
    },
    frontendBaseUrl: 'https://frontend.example.test',
    fetchImpl,
    store,
  })
})

test('template upload validates archive bytes, stores assets, and allows authorized downloads', async () => {
  await withApi(async (origin) => {
    const signup = await jsonRequest(origin, '/api/auth/signup', {
      method: 'POST',
      body: { name: 'Uploader', email: 'uploader@example.com', password: 'long-enough-password' },
    })
    const token = signup.data.token
    const invalidUpload = new FormData()
    invalidUpload.set('name', 'Broken archive')
    invalidUpload.set('category', 'Business')
    invalidUpload.set('price', '10')
    invalidUpload.set('archive', new Blob(['not a zip'], { type: 'application/zip' }), 'broken.zip')
    const invalid = await jsonRequest(origin, '/api/seller/templates', { method: 'POST', token, body: invalidUpload })
    assert.equal(invalid.response.status, 400)

    const upload = new FormData()
    upload.set('name', 'Valid archive')
    upload.set('category', 'Business')
    upload.set('price', '10')
    upload.set('previewUrl', 'https://demo.example.test/template')
    upload.set('archive', new Blob([new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00])], { type: 'application/zip' }), 'site.zip')
    upload.set('preview', new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], { type: 'image/png' }), 'preview.png')
    const created = await jsonRequest(origin, '/api/seller/templates', { method: 'POST', token, body: upload })
    assert.equal(created.response.status, 201)
    assert.equal('archiveFile' in created.data.template, true)
    assert.equal(created.data.template.previewUrl, 'https://demo.example.test/template')
    const previewPath = new URL(created.data.template.image).pathname
    const previewResponse = await fetch(`${origin}${previewPath}`)
    assert.equal(previewResponse.status, 200)

    const ownerDownload = await fetch(`${origin}/api/templates/${created.data.template.id}/download`, {
      headers: { authorization: `Bearer ${token}` },
    })
    assert.equal(ownerDownload.status, 200)
    assert.equal((await ownerDownload.arrayBuffer()).byteLength, 5)
    const publicArchive = await fetch(`${origin}/uploads/archives/${created.data.template.archiveFile}`)
    assert.equal(publicArchive.status, 404)

    const other = await jsonRequest(origin, '/api/auth/signup', {
      method: 'POST',
      body: { name: 'Other Buyer', email: 'buyer@example.com', password: 'long-enough-password' },
    })
    const denied = await fetch(`${origin}/api/templates/${created.data.template.id}/download`, {
      headers: { authorization: `Bearer ${other.data.token}` },
    })
    assert.equal(denied.status, 403)
  })
})

test('admin endpoints require an allow-listed account', async () => {
  process.env.ADMIN_EMAILS = 'admin@example.com'
  await withApi(async (origin) => {
    const signup = await jsonRequest(origin, '/api/auth/signup', {
      method: 'POST',
      body: { name: 'Regular User', email: 'user@example.com', password: 'long-enough-password' },
    })
    const forbidden = await jsonRequest(origin, '/api/admin/summary', { token: signup.data.token })
    assert.equal(forbidden.response.status, 403)

    const admin = await jsonRequest(origin, '/api/auth/signup', {
      method: 'POST',
      body: { name: 'Admin User', email: 'admin@example.com', password: 'long-enough-password' },
    })
    assert.equal(admin.data.user.role, 'admin')
    const summary = await jsonRequest(origin, '/api/admin/summary', { token: admin.data.token })
    assert.equal(summary.response.status, 200)
    assert.equal('databaseAnalysis' in summary.data, false)

    const listing = new FormData()
    listing.set('name', 'Needs Review')
    listing.set('category', 'Business')
    listing.set('price', '0')
    listing.set('archive', new Blob([new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00])], { type: 'application/zip' }), 'review.zip')
    const pending = await jsonRequest(origin, '/api/seller/templates', {
      method: 'POST',
      token: admin.data.token,
      body: listing,
    })
    const hidden = await jsonRequest(origin, `/api/templates/${pending.data.template.id}`)
    assert.equal(hidden.response.status, 404)

    const approved = await jsonRequest(origin, `/api/admin/templates/${pending.data.template.id}`, {
      method: 'PATCH',
      token: admin.data.token,
      body: { status: 'Published' },
    })
    assert.equal(approved.response.status, 200)
    const visible = await jsonRequest(origin, `/api/templates/${pending.data.template.id}`)
    assert.equal(visible.response.status, 200)
  })
})

test('CORS only exposes configured frontend origins', async () => {
  const server = createApp({
    store: new MemoryStore(),
    frontendOrigins: ['http://localhost:3000'],
  }).listen(0)
  await new Promise((resolve) => server.once('listening', resolve))
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/health`, {
      headers: { origin: 'https://not-allowed.example' },
    })
    assert.equal(response.headers.get('access-control-allow-origin'), null)
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
  }
})

test('JSON store preserves records after reopening', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), `web-solutions-api-${randomUUID()}-`))
  const filePath = path.join(directory, 'store.json')
  try {
    const firstStore = await JsonStore.open(filePath)
    await firstStore.transact((data) => data.orders.push({ id: 'persisted-order' }))
    const reopenedStore = await JsonStore.open(filePath)
    assert.ok((await reopenedStore.read('orders')).some((order) => order.id === 'persisted-order'))
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('JSON migration removes seeded demo conversations and wallet balances only once', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), `web-solutions-wallet-migration-${randomUUID()}-`))
  const filePath = path.join(directory, 'store.json')
  const legacyData = structuredClone(seedData)
  legacyData.templates[0].image = 'https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcRiVnqj5uTM78r_5u3Q0JoQLH9yRnERxcwDHpyzlKcKjkZh8rZBwhXNeak&s=10'
  const legacyConversation = {
    id: 'legacy-conversation',
    ownerId: 'legacy-user',
    name: 'Legacy test conversation',
    messages: [],
  }
  legacyData.conversations.push(
    legacyConversation,
    ...['Gagan G Sonar', 'Hemanth ', 'Abhishek', 'Harshith'].map((name) => ({
      id: name.toLowerCase().replaceAll(' ', '-'),
      ownerId: 'legacy-user',
      name,
      messages: [],
    })),
  )
  legacyConversation.messages.push(
    { id: 'legacy-empty', from: 'them', text: '', time: '10:00 AM' },
    { id: 'legacy-whitespace', from: 'them', text: ' \t ', time: '10:00 AM' },
    { id: 'legacy-null', from: 'them', text: null, time: '10:00 AM' },
    {
      id: 'legacy-attachment',
      from: 'them',
      text: null,
      time: '10:00 AM',
      attachment: { id: 'attachment-id', name: 'brief.pdf', size: 12, fileName: 'brief.pdf' },
    },
  )
  legacyData.users.push({ id: 'legacy-user', email: 'legacy@example.com' })
  legacyData.wallets['legacy-user'] = { balance: 20350, totalEarnings: 26560, totalWithdrawn: 103500 }
  legacyData.transactions.push({
    id: 'demo-transaction',
    userId: 'legacy-user',
    type: 'Template Sale',
    description: 'Demo sale',
    amount: 1599,
  })
  try {
    await writeFile(filePath, JSON.stringify(legacyData), 'utf8')
    const migratedStore = await JsonStore.open(filePath)
    const migratedTemplates = await migratedStore.read('templates')
    assert.equal(migratedTemplates.find((item) => item.id === 'luxury-watches').image, '/images/tpl-watches.png')
    const migratedConversations = await migratedStore.read('conversations')
    assert.deepEqual(migratedConversations.map((item) => item.name), ['Legacy test conversation'])
    const migratedMessages = migratedConversations.find((item) => item.id === 'legacy-conversation').messages
    assert.deepEqual(
      migratedMessages.filter((message) => message.id.startsWith('legacy-')).map((message) => message.id),
      ['legacy-attachment'],
    )
    assert.equal(migratedMessages.find((message) => message.id === 'legacy-attachment').text, '')
    assert.deepEqual((await migratedStore.read('wallets'))['legacy-user'], {
      balance: 0,
      totalEarnings: 0,
      totalWithdrawn: 0,
    })
    assert.equal((await migratedStore.read('transactions')).some((item) => item.userId === 'legacy-user'), false)

    await migratedStore.transact((data) => {
      data.wallets['legacy-user'].balance = 25
    })
    const reopenedStore = await JsonStore.open(filePath)
    assert.equal((await reopenedStore.read('wallets'))['legacy-user'].balance, 25)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
