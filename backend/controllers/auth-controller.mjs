import { createHash, randomBytes, randomInt, randomUUID, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto'
import { mkdir, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import bcrypt from 'bcryptjs'
import { HttpError, invalid, notFound } from '../lib/http-error.mjs'
import { bodyObject, emailAddress, rejectUnknownFields, requiredString } from '../lib/validation.mjs'
import { normalizeMessages } from '../lib/messages.mjs'
import { isAdmin } from '../lib/admin.mjs'
import { clearSessionCookie, setSessionCookie } from '../middleware/auth.mjs'

const scrypt = promisify(scryptCallback)
const BCRYPT_ROUNDS = 12

async function hashPassword(password) {
  return bcrypt.hash(password, BCRYPT_ROUNDS)
}

async function verifyPassword(password, user) {
  if (user.passwordHash?.startsWith('$2')) return bcrypt.compare(password, user.passwordHash)
  if (!user.passwordSalt || !user.passwordHash) return false
  const actual = Buffer.from(await scrypt(password, user.passwordSalt, 64))
  const expected = Buffer.from(user.passwordHash, 'hex')
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

function profileDefaults(user) {
  return {
    userId: user.id,
    name: user.name,
    email: user.email,
    bio: '',
    location: '',
    website: '',
    avatarUrl: '',
    notificationPreferences: { emailUpdates: true, productUpdates: false },
    templatePreferences: { defaultCategory: '', selectedTemplateId: '' },
    updatedAt: new Date().toISOString(),
  }
}

function publicUser(user) {
  return { id: user.id, name: user.name, email: user.email, role: isAdmin(user) ? 'admin' : (user.role ?? 'user') }
}

function recordAdminLogin(data, user) {
  const loggedInAt = new Date()
  const time = loggedInAt.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
  const profile = data.profiles.find((item) => item.userId === user.id)
  const admins = data.users.filter(isAdmin)

  if (!isAdmin(user)) {
    const adminIds = new Set(admins.map((admin) => admin.id))
    data.conversations = data.conversations.filter((conversation) =>
      conversation.ownerId !== user.id ||
      (adminIds.has(conversation.counterpartId) &&
        conversation.id === `admin-${conversation.counterpartId}` &&
        Boolean(conversation.threadId)),
    )
  }

  for (const admin of admins) {
    if (admin.id === user.id) continue
    const conversationId = `login-${user.id}`
    const threadId = `admin-chat-${admin.id}-${user.id}`
    let conversation = data.conversations.find((item) =>
      item.ownerId === admin.id && item.id === conversationId,
    )
    if (!conversation) {
      conversation = {
        id: conversationId,
        ownerId: admin.id,
        name: user.name,
        avatar: profile?.avatarUrl ?? '',
        preview: '',
        time,
        unread: 0,
        messages: [],
      }
      data.conversations.push(conversation)
    }
    conversation.threadId = threadId
    conversation.counterpartId = user.id

    const message = {
      id: randomUUID(),
      from: 'them',
      text: `${user.name} (${user.email}) logged in at ${loggedInAt.toISOString()}.`,
      time,
    }
    conversation.messages = normalizeMessages(conversation.messages)
    conversation.messages.push(message)
    conversation.preview = message.text
    conversation.time = time
    conversation.unread = (Number.isInteger(conversation.unread) && conversation.unread > 0
      ? conversation.unread
      : 0) + 1

    const userConversationId = `admin-${admin.id}`
    let userConversation = data.conversations.find((item) =>
      item.ownerId === user.id && item.id === userConversationId,
    )
    if (!userConversation) {
      const adminProfile = data.profiles.find((item) => item.userId === admin.id)
      const welcomeMessage = {
        id: randomUUID(),
        from: 'them',
        text: `Welcome to WebSolutions, ${user.name}. This is your direct chat with the admin.`,
        time,
      }
      userConversation = {
        id: userConversationId,
        ownerId: user.id,
        counterpartId: admin.id,
        threadId,
        name: admin.name,
        avatar: adminProfile?.avatarUrl ?? '',
        preview: welcomeMessage.text,
        time,
        unread: 1,
        messages: [welcomeMessage],
      }
      data.conversations.push(userConversation)
    } else {
      userConversation.threadId = threadId
      userConversation.counterpartId = admin.id
    }
  }
}

function oauthConfigured(config) {
  return Boolean(config?.clientId && config.clientSecret && config.callbackUrl)
}

async function responseJson(response) {
  if (!response.ok) throw new HttpError(502, 'OAUTH_PROVIDER_ERROR', 'The identity provider could not complete sign-in.')
  return response.json()
}

async function getProviderIdentity(provider, config, code, verifier, fetchImpl) {
  const tokenUrl = provider === 'google'
    ? 'https://oauth2.googleapis.com/token'
    : 'https://github.com/login/oauth/access_token'
  const tokenResponse = await fetchImpl(tokenUrl, {
    method: 'POST',
    headers: {
      accept: 'application/json',
      'content-type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      code,
      redirect_uri: config.callbackUrl,
      code_verifier: verifier,
      grant_type: 'authorization_code',
    }),
  })
  const tokens = await responseJson(tokenResponse)
  if (!tokens.access_token) throw new HttpError(502, 'OAUTH_PROVIDER_ERROR', 'The identity provider returned no access token.')

  if (provider === 'google') {
    const profile = await responseJson(await fetchImpl('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { authorization: `Bearer ${tokens.access_token}` },
    }))
    if (!profile.sub || !profile.email || profile.email_verified !== true) {
      throw new HttpError(403, 'OAUTH_EMAIL_UNVERIFIED', 'A verified email address is required to sign in.')
    }
    return { providerId: String(profile.sub), email: emailAddress(profile.email), name: profile.name || profile.email.split('@')[0] }
  }

  const headers = {
    accept: 'application/vnd.github+json',
    authorization: `Bearer ${tokens.access_token}`,
    'user-agent': 'WebSolutions',
  }
  const profile = await responseJson(await fetchImpl('https://api.github.com/user', { headers }))
  const emails = await responseJson(await fetchImpl('https://api.github.com/user/emails', { headers }))
  const email = emails.find((item) => item.primary && item.verified)?.email
  if (!profile.id || !email) {
    throw new HttpError(403, 'OAUTH_EMAIL_UNVERIFIED', 'A verified email address is required to sign in.')
  }
  return { providerId: String(profile.id), email: emailAddress(email), name: profile.name || profile.login || 'GitHub User' }
}

export function createAuthController(store, {
  emailService = null,
  developmentEmailFallback = false,
  oauthConfig = {},
  frontendBaseUrl = process.env.FRONTEND_BASE_URL ?? 'http://localhost:3000',
  fetchImpl = fetch,
  uploadDir,
  avatarPublicUrl,
} = {}) {
  return {
    signup: async (req, res) => {
      const body = bodyObject(req.body)
      rejectUnknownFields(body, ['name', 'email', 'password'])
      const name = requiredString(body.name, 'name', { min: 2, max: 100 })
      const email = emailAddress(body.email)
      const password = requiredString(body.password, 'password', { min: 8, max: 128 })
      const user = {
        id: randomUUID(),
        name,
        email,
        passwordSalt: null,
        passwordHash: await hashPassword(password),
        role: 'user',
        createdAt: new Date().toISOString(),
      }
      const token = randomUUID()

      await store.transact((data) => {
        if (data.users.some((existing) => existing.email === email)) {
          throw new HttpError(409, 'EMAIL_IN_USE', 'An account with this email already exists.')
        }
        data.users.push(user)
        data.profiles.push(profileDefaults(user))
        data.sessions.push({ tokenHash: sessionTokenHash(token), userId: user.id, createdAt: new Date().toISOString(), expiresAt: sessionExpiry() })
        data.wallets[user.id] = { balance: 0, totalEarnings: 0, totalWithdrawn: 0 }
        recordAdminLogin(data, user)
      })
      setSessionCookie(res, token)
      res.status(201).json({ user: publicUser(user), token })
    },

    login: async (req, res) => {
      const body = bodyObject(req.body)
      rejectUnknownFields(body, ['email', 'password'])
      const email = emailAddress(body.email)
      const password = requiredString(body.password, 'password', { min: 1, max: 128 })
      const [user] = (await store.read('users')).filter((item) => item.email === email)
      if (!user?.passwordHash) {
        throw new HttpError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.')
      }

      if (!(await verifyPassword(password, user))) {
        throw new HttpError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.')
      }
      const upgradedHash = user.passwordSalt ? await hashPassword(password) : null
      const token = randomUUID()
      await store.transact((data) => {
        const account = data.users.find((item) => item.id === user.id)
        if (upgradedHash && account) {
          account.passwordHash = upgradedHash
          account.passwordSalt = null
        }
        data.sessions.push({ tokenHash: sessionTokenHash(token), userId: user.id, createdAt: new Date().toISOString(), expiresAt: sessionExpiry() })
        recordAdminLogin(data, account ?? user)
      })
      setSessionCookie(res, token)
      res.json({ user: publicUser(user), token })
    },

    logout: async (req, res) => {
      await store.transact((data) => {
        const tokenHash = sessionTokenHash(req.authToken)
        data.sessions = data.sessions.filter((session) => session.tokenHash !== tokenHash)
      })
      clearSessionCookie(res)
      res.status(204).end()
    },

    forgotPassword: async (req, res) => {
      const body = bodyObject(req.body)
      rejectUnknownFields(body, ['email'])
      const email = emailAddress(body.email)
      if (!emailService && (!developmentEmailFallback || process.env.NODE_ENV === 'production')) {
        throw new HttpError(503, 'EMAIL_UNAVAILABLE', 'Password recovery email is not configured.')
      }
      const [user] = (await store.read('users')).filter((item) => item.email === email)
      if (user) {
        const code = String(randomInt(100000, 1000000))
        const codeHash = createHash('sha256').update(code).digest('hex')
        const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString()
        await store.transact((data) => {
          data.passwordResets = data.passwordResets.filter((item) => item.userId !== user.id)
          data.passwordResets.push({ codeHash, userId: user.id, expiresAt, attempts: 0 })
        })
        try {
          if (emailService) {
            await emailService.sendPasswordReset({ email: user.email, name: user.name, code })
          } else {
            console.info('Development password reset code generated. Configure SMTP to deliver it by email.')
            console.info(`Development reset code for ${user.email}: ${code}`)
          }
        } catch (error) {
          await store.transact((data) => {
            data.passwordResets = data.passwordResets.filter((item) => item.codeHash !== codeHash)
          })
          console.error('Password recovery email delivery failed.', error)
        }
      }
      res.status(202).json({ message: 'If the account exists, a reset code has been sent.' })
    },

    resetPassword: async (req, res) => {
      const body = bodyObject(req.body)
      rejectUnknownFields(body, ['email', 'code', 'password'])
      const email = emailAddress(body.email)
      const code = requiredString(body.code, 'code', { min: 6, max: 6 })
      const password = requiredString(body.password, 'password', { min: 8, max: 128 })
      if (!/^\d{6}$/.test(code)) throw invalid('code must be a six-digit number.')
      const codeHash = createHash('sha256').update(code).digest('hex')
      const passwordHash = await hashPassword(password)
      let invalidReset = false
      await store.transact((data) => {
        const user = data.users.find((item) => item.email === email)
        const reset = user && data.passwordResets.find((item) => item.userId === user.id && Date.parse(item.expiresAt) > Date.now())
        if (!reset || (reset.attempts ?? 0) >= 5) {
          invalidReset = true
          return
        }
        const expectedHash = Buffer.from(reset.codeHash, 'hex')
        const actualHash = Buffer.from(codeHash, 'hex')
        if (expectedHash.length !== actualHash.length || !timingSafeEqual(expectedHash, actualHash)) {
          reset.attempts = (reset.attempts ?? 0) + 1
          if (reset.attempts >= 5) {
            data.passwordResets = data.passwordResets.filter((item) => item.userId !== user.id)
          }
          invalidReset = true
          return
        }
        user.passwordSalt = null
        user.passwordHash = passwordHash
        data.sessions = data.sessions.filter((session) => session.userId !== user.id)
        data.passwordResets = data.passwordResets.filter((item) => item.userId !== user.id)
      })
      if (invalidReset) {
        throw new HttpError(400, 'INVALID_RESET_CODE', 'The password reset code is invalid or expired.')
      }
      clearSessionCookie(res)
      res.json({ message: 'Password has been reset. Please sign in again.' })
    },

    oauthProviders: async (_req, res) => {
      res.json({
        providers: ['google', 'github'].filter((provider) => oauthConfigured(oauthConfig[provider])),
      })
    },

    startOAuth: async (req, res) => {
      const provider = requiredString(req.params.provider, 'provider', { max: 20 }).toLowerCase()
      if (!['google', 'github'].includes(provider)) throw new HttpError(404, 'OAUTH_PROVIDER_NOT_FOUND', 'Identity provider is not supported.')
      const config = oauthConfig[provider]
      if (!oauthConfigured(config)) throw new HttpError(503, 'OAUTH_UNAVAILABLE', 'This sign-in provider is not configured.')

      const state = randomBytes(32).toString('base64url')
      const verifier = randomBytes(32).toString('base64url')
      const challenge = createHash('sha256').update(verifier).digest('base64url')
      const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString()
      const callbackPath = new URL(config.callbackUrl).pathname
      await store.transact((data) => {
        data.oauthStates = data.oauthStates.filter((item) => Date.parse(item.expiresAt) > Date.now())
        data.oauthStates.push({ state, provider, verifier, expiresAt })
      })
      res.cookie(`oauth_state_${provider}`, state, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        path: callbackPath,
        maxAge: 10 * 60 * 1000,
      })

      const authorizationUrl = new URL(provider === 'google'
        ? 'https://accounts.google.com/o/oauth2/v2/auth'
        : 'https://github.com/login/oauth/authorize')
      authorizationUrl.search = new URLSearchParams({
        client_id: config.clientId,
        redirect_uri: config.callbackUrl,
        response_type: 'code',
        scope: provider === 'google' ? 'openid email profile' : 'read:user user:email',
        state,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        ...(provider === 'google' ? { access_type: 'online', prompt: 'select_account' } : {}),
      }).toString()
      res.redirect(302, authorizationUrl.toString())
    },

    finishOAuth: async (req, res) => {
      const provider = requiredString(req.params.provider, 'provider', { max: 20 }).toLowerCase()
      const config = oauthConfig[provider]
      if (!['google', 'github'].includes(provider) || !oauthConfigured(config)) {
        throw new HttpError(503, 'OAUTH_UNAVAILABLE', 'This sign-in provider is not configured.')
      }
      const state = requiredString(req.query.state, 'state', { min: 32, max: 128 })
      const cookieName = `oauth_state_${provider}`
      const stateCookie = (req.get('cookie') ?? '')
        .split(';')
        .map((item) => item.trim())
        .find((item) => item.startsWith(`${cookieName}=`))
        ?.slice(cookieName.length + 1)
      if (!stateCookie || stateCookie !== state) {
        throw new HttpError(400, 'INVALID_OAUTH_STATE', 'Sign-in state does not match this browser.')
      }
      const code = requiredString(req.query.code, 'code', { min: 1, max: 2048 })
      const oauthState = await store.transact((data) => {
        const index = data.oauthStates.findIndex((item) =>
          item.state === state && item.provider === provider && Date.parse(item.expiresAt) > Date.now(),
        )
        if (index < 0) throw new HttpError(400, 'INVALID_OAUTH_STATE', 'Sign-in state is invalid or expired.')
        return data.oauthStates.splice(index, 1)[0]
      })
      res.clearCookie(cookieName, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        path: new URL(config.callbackUrl).pathname,
      })
      let identity
      try {
        identity = await getProviderIdentity(provider, config, code, oauthState.verifier, fetchImpl)
      } catch (error) {
        if (error instanceof HttpError) throw error
        console.error(`Sign-in with ${provider} failed.`, error)
        throw new HttpError(502, 'OAUTH_PROVIDER_ERROR', 'The identity provider could not complete sign-in.')
      }
      const exchangeCode = randomBytes(32).toString('base64url')
      const codeHash = createHash('sha256').update(exchangeCode).digest('hex')
      await store.transact((data) => {
        const linkedUser = data.users.find((user) =>
          user.oauthProviders?.some((item) => item.provider === provider && item.providerId === identity.providerId),
        )
        const emailUser = data.users.find((user) => user.email === identity.email)
        if (linkedUser && emailUser && linkedUser.id !== emailUser.id) {
          throw new HttpError(409, 'OAUTH_ACCOUNT_CONFLICT', 'This provider identity is linked to a different account.')
        }
        let user = linkedUser ?? emailUser
        if (!user) {
          user = {
            id: randomUUID(),
            name: requiredString(identity.name.length < 2 ? `${identity.name} User` : identity.name, 'name', { min: 2, max: 100 }),
            email: identity.email,
            passwordSalt: null,
            passwordHash: null,
            oauthProviders: [],
            role: 'user',
            createdAt: new Date().toISOString(),
          }
          data.users.push(user)
          data.profiles.push(profileDefaults(user))
          data.wallets[user.id] = { balance: 0, totalEarnings: 0, totalWithdrawn: 0 }
        }
        if (!data.profiles.some((profile) => profile.userId === user.id)) {
          data.profiles.push(profileDefaults(user))
        }
        user.oauthProviders ??= []
        if (!user.oauthProviders.some((item) => item.provider === provider && item.providerId === identity.providerId)) {
          user.oauthProviders.push({ provider, providerId: identity.providerId })
        }
        data.oauthExchanges = data.oauthExchanges.filter((item) => Date.parse(item.expiresAt) > Date.now())
        data.oauthExchanges.push({
          codeHash,
          userId: user.id,
          expiresAt: new Date(Date.now() + 60 * 1000).toISOString(),
        })
      })
      const callbackUrl = new URL('/auth/callback', frontendBaseUrl)
      callbackUrl.searchParams.set('code', exchangeCode)
      res.redirect(302, callbackUrl.toString())
    },

    me: async (req, res) => {
      const [user] = (await store.read('users')).filter((item) => item.id === req.user.id)
      if (!user) throw notFound('User not found.')
      res.json(publicUser(user))
    },

    updateMe: async (req, res) => {
      const body = bodyObject(req.body)
      rejectUnknownFields(body, ['name'])
      const name = requiredString(body.name, 'name', { min: 2, max: 100 })
      const updated = await store.transact((data) => {
        const user = data.users.find((item) => item.id === req.user.id)
        if (!user) throw notFound('User not found.')
        user.name = name
        let profile = data.profiles.find((item) => item.userId === user.id)
        if (!profile) {
          profile = profileDefaults(user)
          data.profiles.push(profile)
        }
        profile.name = name
        profile.updatedAt = new Date().toISOString()
        return publicUser(user)
      })
      res.json(updated)
    },

    profile: async (req, res) => {
      const [user] = (await store.read('users')).filter((item) => item.id === req.user.id)
      if (!user) throw notFound('User not found.')
      const [profile] = (await store.read('profiles')).filter((item) => item.userId === user.id)
      res.json(profile ?? profileDefaults(user))
    },

    updateProfile: async (req, res) => {
      const body = bodyObject(req.body)
      rejectUnknownFields(body, ['name', 'bio', 'location', 'website', 'avatarUrl'])
      const name = requiredString(body.name, 'name', { min: 2, max: 100 })
      const bio = requiredString(body.bio, 'bio', { min: 0, max: 500 })
      const location = requiredString(body.location, 'location', { min: 0, max: 120 })
      const website = profileUrl(body.website, 'website')
      const avatarUrl = profileAvatarUrl(body.avatarUrl, 'avatarUrl', avatarPublicUrl)
      const profile = await store.transact((data) => {
        const user = data.users.find((item) => item.id === req.user.id)
        if (!user) throw notFound('User not found.')
        let record = data.profiles.find((item) => item.userId === user.id)
        if (!record) {
          record = profileDefaults(user)
          data.profiles.push(record)
        }
        user.name = name
        Object.assign(record, { name, bio, location, website, avatarUrl, updatedAt: new Date().toISOString() })
        return record
      })
      res.json(profile)
    },

    uploadAvatar: async (req, res) => {
      const file = req.file
      if (!file) throw invalid('avatar is required.')
      const extension = {
        'image/png': 'png',
        'image/jpeg': 'jpg',
        'image/webp': 'webp',
      }[file.mimetype]
      if (!extension) throw invalid('avatar must be a PNG, JPEG, or WebP image.')
      if (!uploadDir || !avatarPublicUrl) {
        throw new HttpError(503, 'UPLOAD_UNAVAILABLE', 'Profile photo uploads are not configured.')
      }

      const filename = `${randomUUID()}.${extension}`
      const avatarPath = path.join(uploadDir, 'avatars', filename)
      let wroteFile = false
      try {
        await mkdir(path.dirname(avatarPath), { recursive: true })
        await writeFile(avatarPath, file.buffer, { flag: 'wx' })
        wroteFile = true
        const avatarUrl = `${avatarPublicUrl.replace(/\/$/, '')}/${filename}`
        const profile = await store.transact((data) => {
          const user = data.users.find((item) => item.id === req.user.id)
          if (!user) throw notFound('User not found.')
          let record = data.profiles.find((item) => item.userId === user.id)
          if (!record) {
            record = profileDefaults(user)
            data.profiles.push(record)
          }
          record.avatarUrl = avatarUrl
          record.updatedAt = new Date().toISOString()
          return record
        })
        res.json(profile)
      } catch (error) {
        if (wroteFile) {
          try {
            await unlink(avatarPath)
          } catch (cleanupError) {
            console.error('Could not remove a failed profile photo upload.', cleanupError)
          }
        }
        throw error
      }
    },

    updatePreferences: async (req, res) => {
      const body = bodyObject(req.body)
      rejectUnknownFields(body, ['notificationPreferences', 'templatePreferences'])
      const notificationPreferences = preferenceObject(body.notificationPreferences, 'notificationPreferences', {
        emailUpdates: 'boolean',
        productUpdates: 'boolean',
      })
      const templatePreferences = preferenceObject(body.templatePreferences, 'templatePreferences', {
        defaultCategory: 'string',
        selectedTemplateId: 'string',
      })
      const categories = new Set(['', 'Business', 'Portfolio', 'Ecommerce', 'Blog', 'Landing Page', 'Others'])
      if (templatePreferences.defaultCategory && !categories.has(templatePreferences.defaultCategory)) {
        throw invalid('defaultCategory must be a supported template category.')
      }
      if (templatePreferences.defaultCategory && templatePreferences.defaultCategory.length > 50) {
        throw invalid('defaultCategory must be no more than 50 characters.')
      }
      if (templatePreferences.selectedTemplateId && templatePreferences.selectedTemplateId.length > 80) {
        throw invalid('selectedTemplateId must be no more than 80 characters.')
      }
      const updated = await store.transact((data) => {
        const user = data.users.find((item) => item.id === req.user.id)
        if (!user) throw notFound('User not found.')
        let profile = data.profiles.find((item) => item.userId === user.id)
        if (!profile) {
          profile = profileDefaults(user)
          data.profiles.push(profile)
        }
        if (notificationPreferences) profile.notificationPreferences = notificationPreferences
        if (templatePreferences) {
          if (templatePreferences.selectedTemplateId) {
            const ownsTemplate = data.templates.some((template) =>
              template.id === templatePreferences.selectedTemplateId && template.ownerId === user.id,
            )
            if (!ownsTemplate) throw invalid('selectedTemplateId must reference one of your uploaded templates.')
          }
          profile.templatePreferences = templatePreferences
        }
        profile.updatedAt = new Date().toISOString()
        return profile
      })
      res.json(updated)
    },

    changePassword: async (req, res) => {
      const body = bodyObject(req.body)
      rejectUnknownFields(body, ['currentPassword', 'newPassword'])
      const currentPassword = requiredString(body.currentPassword, 'currentPassword', { min: 1, max: 128 })
      const newPassword = requiredString(body.newPassword, 'newPassword', { min: 8, max: 128 })
      const [user] = (await store.read('users')).filter((item) => item.id === req.user.id)
      if (!user) throw notFound('User not found.')
      if (!user.passwordHash) {
        throw new HttpError(422, 'OAUTH_ACCOUNT', 'This account uses social sign-in. Set a password via forgot-password flow instead.')
      }
      if (!(await verifyPassword(currentPassword, user))) {
        throw new HttpError(401, 'INVALID_CREDENTIALS', 'Current password is incorrect.')
      }
      const passwordHash = await hashPassword(newPassword)
      await store.transact((data) => {
        const u = data.users.find((item) => item.id === req.user.id)
        if (!u) throw notFound('User not found.')
        u.passwordSalt = null
        u.passwordHash = passwordHash
        // Invalidate all other sessions
        const tokenHash = sessionTokenHash(req.authToken)
        data.sessions = data.sessions.filter((s) => s.tokenHash === tokenHash)
      })
      res.json({ message: 'Password updated successfully.' })
    },

    deleteMe: async (req, res) => {
      await store.transact((data) => {
        data.users = data.users.filter((item) => item.id !== req.user.id)
        data.profiles = data.profiles.filter((item) => item.userId !== req.user.id)
        data.sessions = data.sessions.filter((s) => s.userId !== req.user.id)
        data.passwordResets = data.passwordResets.filter((item) => item.userId !== req.user.id)
        data.oauthExchanges = data.oauthExchanges.filter((item) => item.userId !== req.user.id)
        data.orders = data.orders.filter((o) => o.userId !== req.user.id)
        data.conversations = data.conversations.filter((c) => c.ownerId !== req.user.id)
        data.reviews = (data.reviews ?? []).filter((r) => r.userId !== req.user.id)
        delete data.wallets[req.user.id]
      })
      res.status(204).end()
    },

    exchangeOAuthCode: async (req, res) => {
      const body = bodyObject(req.body)
      rejectUnknownFields(body, ['code'])
      const code = requiredString(body.code, 'code', { min: 32, max: 128 })
      const codeHash = createHash('sha256').update(code).digest('hex')
      const token = randomUUID()
      const result = await store.transact((data) => {
        const index = data.oauthExchanges.findIndex((item) =>
          item.codeHash === codeHash && Date.parse(item.expiresAt) > Date.now(),
        )
        if (index < 0) throw new HttpError(400, 'INVALID_OAUTH_CODE', 'Sign-in code is invalid or expired.')
        const exchange = data.oauthExchanges.splice(index, 1)[0]
        const user = data.users.find((item) => item.id === exchange.userId)
        if (!user) throw new HttpError(400, 'INVALID_OAUTH_CODE', 'Sign-in code is invalid or expired.')
        data.sessions.push({ tokenHash: sessionTokenHash(token), userId: user.id, createdAt: new Date().toISOString(), expiresAt: sessionExpiry() })
        recordAdminLogin(data, user)
        return { user: publicUser(user), token }
      })
      setSessionCookie(res, token)
      res.json(result)
    },

    updateAdminUser: async (req, res) => {
      if (!isAdmin(req.user)) {
        throw new HttpError(403, 'FORBIDDEN', 'Admin access is not enabled for this account')
      }
      const body = bodyObject(req.body)
      rejectUnknownFields(body, ['role'])
      if (!['user', 'admin'].includes(body.role)) throw invalid('role must be user or admin.')
      const userId = requiredString(req.params.id, 'userId', { min: 36, max: 36 })
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(userId)) {
        throw invalid('userId is invalid.')
      }
      const user = await store.transact((data) => {
        const target = data.users.find((item) => item.id === userId)
        if (!target) throw notFound('User not found.')
        target.role = body.role
        return publicUser(target)
      })
      res.json(user)
    },
  }
}

export async function seedAdminAccount(store, { email, password, name = 'Abhilash S A' } = {}) {
  if (!email && !password) return
  if (!email || !password) throw new Error('ADMIN_EMAIL and ADMIN_PASSWORD must both be configured to bootstrap an admin.')
  const normalizedEmail = emailAddress(email)
  const validPassword = requiredString(password, 'ADMIN_PASSWORD', { min: 8, max: 128 })
  const adminName = requiredString(name, 'ADMIN_NAME', { min: 2, max: 100 })
  await store.transact(async (data) => {
    let user = data.users.find((item) => item.email === normalizedEmail)
    if (!user) {
      user = {
        id: randomUUID(),
        name: adminName,
        email: normalizedEmail,
        passwordSalt: null,
        passwordHash: await hashPassword(validPassword),
        role: 'admin',
        createdAt: new Date().toISOString(),
      }
      data.users.push(user)
    } else {
      user.role = 'admin'
      user.name = adminName
    }
    const profile = data.profiles.find((item) => item.userId === user.id)
    if (!profile) {
      data.profiles.push(profileDefaults(user))
    } else {
      profile.name = adminName
      profile.email = normalizedEmail
    }
  })
}

function profileUrl(value, field) {
  const text = requiredString(value, field, { min: 0, max: 2048 })
  if (!text) return ''
  let url
  try {
    url = new URL(text)
  } catch {
    throw invalid(`${field} must be a valid HTTPS URL.`)
  }
  if (url.protocol !== 'https:' || url.username || url.password) {
    throw invalid(`${field} must be a valid HTTPS URL without embedded credentials.`)
  }
  return url.toString()
}

function profileAvatarUrl(value, field, avatarPublicUrl) {
  const text = requiredString(value, field, { min: 0, max: 2048 })
  if (!text) return ''
  if (avatarPublicUrl) {
    try {
      const uploadBase = new URL(avatarPublicUrl)
      const candidate = new URL(text)
      if (
        candidate.origin === uploadBase.origin &&
        candidate.pathname.startsWith(`${uploadBase.pathname.replace(/\/$/, '')}/`) &&
        !candidate.username &&
        !candidate.password
      ) {
        return candidate.toString()
      }
    } catch {
      // Fall through to the standard HTTPS URL validation.
    }
  }
  return profileUrl(text, field)
}

function preferenceObject(value, field, expectedFields) {
  if (value === undefined) return null
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw invalid(`${field} must be an object.`)
  }
  rejectUnknownFields(value, Object.keys(expectedFields))
  const result = {}
  for (const [key, type] of Object.entries(expectedFields)) {
    if (!(key in value)) throw invalid(`${field}.${key} is required.`)
    if (typeof value[key] !== type) throw invalid(`${field}.${key} must be a ${type}.`)
    result[key] = value[key]
  }
  return result
}

function sessionExpiry() {
  return new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString()
}

function sessionTokenHash(token) {
  return createHash('sha256').update(token).digest('hex')
}
