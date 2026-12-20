import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { PostgresStore } from '../data/postgres-store.mjs'

class FakePool {
  state = null
  authUsers = []
  oauthIdentities = []
  profiles = []
  sessions = []
  resets = []

  async query(sql, values = []) {
    if (sql.includes('INSERT INTO websolutions_marketplace_state')) {
      if (!this.state) this.state = JSON.parse(values[0])
      return { rows: [] }
    }
    if (sql.includes('SELECT data ->')) {
      return { rows: [{ collection: this.state?.[values[0]] ?? null }] }
    }
    if (sql.trimStart().startsWith('SELECT') && sql.includes('FROM auth_users')) return { rows: this.authUsers }
    if (sql.trimStart().startsWith('SELECT') && sql.includes('FROM auth_oauth_identities')) return { rows: this.oauthIdentities }
    if (sql.trimStart().startsWith('SELECT') && sql.includes('FROM user_profiles')) return { rows: this.profiles }
    if (sql.trimStart().startsWith('SELECT') && sql.includes('FROM user_sessions')) return { rows: this.sessions }
    if (sql.trimStart().startsWith('SELECT') && sql.includes('FROM password_reset_tokens')) return { rows: this.resets }
    if (sql.includes('SELECT 1 FROM websolutions_schema_migrations')) {
      return { rows: [], rowCount: 0 }
    }
    if (sql.includes('SELECT 1')) return { rows: [{ '?column?': 1 }] }
    if (
      sql.includes('CREATE TABLE') ||
      sql.includes('websolutions_schema_migrations') ||
      sql.includes('ALTER TABLE password_reset_tokens')
    ) return { rows: [], rowCount: 0 }
    if (sql.startsWith('DELETE FROM ')) {
      if (sql.includes('password_reset_tokens')) this.resets = []
      if (sql.includes('user_sessions')) this.sessions = []
      if (sql.includes('auth_oauth_identities')) this.oauthIdentities = []
      if (sql.includes('user_profiles')) this.profiles = []
      if (sql.includes('auth_users')) this.authUsers = []
      return { rows: [], rowCount: 0 }
    }
    if (sql.startsWith('INSERT INTO auth_users')) {
      this.authUsers.push({
        id: values[0],
        name: values[1],
        email: values[2],
        password_hash: values[3],
        role: values[4],
        created_at: values[5],
      })
      return { rows: [], rowCount: 1 }
    }
    if (sql.startsWith('INSERT INTO auth_oauth_identities')) {
      this.oauthIdentities.push({ user_id: values[0], provider: values[1], provider_id: values[2] })
      return { rows: [], rowCount: 1 }
    }
    if (sql.startsWith('INSERT INTO user_profiles')) {
      this.profiles.push({
        user_id: values[0], name: values[1], email: values[2], bio: values[3],
        location: values[4], website: values[5], avatar_url: values[6],
        notification_preferences: JSON.parse(values[7]), template_preferences: JSON.parse(values[8]),
        updated_at: values[9],
      })
      return { rows: [], rowCount: 1 }
    }
    if (sql.startsWith('INSERT INTO user_sessions')) {
      this.sessions.push({ user_id: values[1], created_at: values[2], expires_at: values[3] })
      return { rows: [], rowCount: 1 }
    }
    if (sql.startsWith('INSERT INTO password_reset_tokens')) {
      this.resets.push({
        code_hash: values[0],
        user_id: values[1],
        expires_at: values[2],
        attempts: values[3],
      })
      return { rows: [], rowCount: 1 }
    }
    throw new Error(`Unexpected SQL in test: ${sql}`)
  }

  async connect() {
    return {
      query: async (sql, values = []) => {
        if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] }
        if (sql.includes('SELECT data FROM websolutions_marketplace_state')) {
          return { rows: this.state ? [{ data: structuredClone(this.state) }] : [] }
        }
        if (sql.includes('UPDATE websolutions_marketplace_state')) {
          this.state = JSON.parse(values[0])
          return { rows: [] }
        }
        return this.query(sql, values)
      },
      release() {},
    }
  }

  async end() {}
}

test('PostgresStore initializes, migrates, reads, and transacts marketplace state', async () => {
  const pool = new FakePool()
  const store = new PostgresStore(pool)
  await store.initialize()
  await store.transact((data) => {
    const user = {
      id: randomUUID(),
      name: 'Test User',
      email: 'user@example.com',
      passwordHash: null,
      role: 'user',
      createdAt: new Date().toISOString(),
    }
    data.users.push(user)
    data.profiles.push({
      userId: user.id,
      name: user.name,
      email: user.email,
      bio: '',
      location: '',
      website: '',
      avatarUrl: '',
      notificationPreferences: {},
      templatePreferences: {},
    })
  })

  assert.equal((await store.read('users'))[0].email, 'user@example.com')
  assert.deepEqual(await store.read('passwordResets'), [])
  assert.equal(await store.healthCheck(), true)
  await assert.rejects(() => store.read('missingCollection'), /Unknown data collection/)
})
