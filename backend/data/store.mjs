import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { seedData } from './seed.mjs'

function copy(value) {
  return structuredClone(value)
}

export function migrateData(saved, initialData = seedData) {
  const resetDemoWallets = saved.walletSchemaVersion !== 1
  for (const [key, value] of Object.entries(initialData)) {
    if (!(key in saved)) saved[key] = copy(value)
  }
  for (const user of saved.users) {
    if (!saved.profiles.some((profile) => profile.userId === user.id)) {
      saved.profiles.push({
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
      })
    }
    if (!saved.conversations.some((conversation) => conversation.ownerId === user.id)) {
      const defaults = saved.conversations.filter((conversation) => !conversation.ownerId)
      saved.conversations.push(...defaults.map((conversation) => ({
        ...copy(conversation),
        ownerId: user.id,
      })))
    }
    for (const session of saved.sessions) {
      if (session.token && !session.tokenHash) {
        session.tokenHash = createHash('sha256').update(session.token).digest('hex')
        delete session.token
      }
    }
    if (!saved.wallets[user.id]) {
      saved.wallets[user.id] = { balance: 0, totalEarnings: 0, totalWithdrawn: 0 }
    }
  }
  if (resetDemoWallets) {
    for (const user of saved.users) {
      saved.wallets[user.id] = { balance: 0, totalEarnings: 0, totalWithdrawn: 0 }
    }
    saved.transactions = saved.transactions.filter((transaction) => !transaction.userId)
    saved.walletSchemaVersion = 1
  }
  if (!Array.isArray(saved.passwordResets)) saved.passwordResets = []
  if (!Array.isArray(saved.reviews)) saved.reviews = []
  return saved
}

export class JsonStore {
  constructor(filePath = null, initialData = seedData) {
    this.filePath = filePath
    this.data = copy(initialData)
    this.queue = Promise.resolve()
  }

  static async open(filePath, initialData = seedData) {
    const store = new JsonStore(filePath, initialData)
    await store.initialize()
    return store
  }

  async initialize() {
    if (!this.filePath) return
    try {
      this.data = migrateData(JSON.parse(await readFile(this.filePath, 'utf8')), this.data)
      await this.persist()
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
      await mkdir(path.dirname(this.filePath), { recursive: true })
      this.data = migrateData(this.data, this.data)
      await this.persist()
    }
  }

  run(operation) {
    const result = this.queue.then(operation)
    this.queue = result.then(() => undefined, () => undefined)
    return result
  }

  async read(collection) {
    return this.run(() => {
      if (!Array.isArray(this.data[collection]) && typeof this.data[collection] !== 'object') {
        throw new Error(`Unknown data collection: ${collection}`)
      }
      return copy(this.data[collection])
    })
  }

  async transact(operation) {
    return this.run(async () => {
      const previous = copy(this.data)
      try {
        const result = await operation(this.data)
        await this.persist()
        return copy(result)
      } catch (error) {
        this.data = previous
        throw error
      }
    })
  }

  async persist() {
    if (!this.filePath) return
    const temporaryPath = `${this.filePath}.${randomUUID()}.tmp`
    await writeFile(temporaryPath, JSON.stringify(this.data, null, 2), 'utf8')
    await rename(temporaryPath, this.filePath)
  }
}

export class MemoryStore extends JsonStore {
  constructor(initialData = seedData) {
    super(null, initialData)
  }
}
