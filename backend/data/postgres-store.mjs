import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import pg from 'pg'
import { seedData } from './seed.mjs'
import { migrateData } from './store.mjs'

const { Pool } = pg
const TABLE = 'websolutions_marketplace_state'
const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations')

function copy(value) {
  return structuredClone(value)
}

export class PostgresStore {
  constructor(pool, initialData = seedData) {
    this.pool = pool
    this.initialData = initialData
  }

  static async open(connectionString, { ssl = false, initialData = seedData } = {}) {
    const pool = new Pool({
      connectionString,
      ssl,
      max: 10,
      connectionTimeoutMillis: 5000,
    })
    const store = new PostgresStore(pool, initialData)
    try {
      await store.initialize()
      return store
    } catch (error) {
      await pool.end()
      throw error
    }
  }

  async initialize() {
    await this.applyMigrations()
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS ${TABLE} (
        id smallint PRIMARY KEY CHECK (id = 1),
        data jsonb NOT NULL,
        updated_at timestamptz NOT NULL DEFAULT now()
      )
    `)
    await this.pool.query(
      `INSERT INTO ${TABLE} (id, data) VALUES (1, $1::jsonb) ON CONFLICT (id) DO NOTHING`,
      [JSON.stringify(this.initialData)],
    )
    await this.transact((data) => {
      migrateData(data, this.initialData)
    })
  }

  async applyMigrations() {
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS websolutions_schema_migrations (
        name text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      )
    `)
    const files = (await readdir(MIGRATIONS_DIR)).filter((name) => name.endsWith('.sql')).sort()
    for (const name of files) {
      const client = await this.pool.connect()
      try {
        await client.query('BEGIN')
        const applied = await client.query(
          'SELECT 1 FROM websolutions_schema_migrations WHERE name = $1',
          [name],
        )
        if (applied.rowCount === 0) {
          await client.query(await readFile(path.join(MIGRATIONS_DIR, name), 'utf8'))
          await client.query(
            'INSERT INTO websolutions_schema_migrations (name) VALUES ($1)',
            [name],
          )
        }
        await client.query('COMMIT')
      } catch (error) {
        await client.query('ROLLBACK')
        throw error
      } finally {
        client.release()
      }
    }
  }

  async read(collection) {
    if (collection === 'users') {
      const { rows } = await this.pool.query(
        `SELECT id, name, email, password_hash, role, created_at
         FROM auth_users ORDER BY created_at`,
      )
      const identities = await this.pool.query(
        'SELECT user_id, provider, provider_id FROM auth_oauth_identities',
      )
      return rows.map((row) => {
        const [legacy, salt, hash] = String(row.password_hash ?? '').startsWith('$scrypt$')
          ? String(row.password_hash).split('$').slice(1)
          : []
        return {
          id: row.id,
          name: row.name,
          email: row.email,
          passwordHash: legacy === 'scrypt' ? hash : row.password_hash,
          passwordSalt: legacy === 'scrypt' ? salt : null,
          role: row.role,
          createdAt: new Date(row.created_at).toISOString(),
          oauthProviders: identities.rows
            .filter((identity) => identity.user_id === row.id)
            .map((identity) => ({ provider: identity.provider, providerId: identity.provider_id })),
        }
      })
    }
    if (collection === 'profiles') {
      const { rows } = await this.pool.query(
        `SELECT user_id, name, email, bio, location, website, avatar_url,
                notification_preferences, template_preferences, updated_at
         FROM user_profiles`,
      )
      return rows.map((row) => ({
        userId: row.user_id,
        name: row.name,
        email: row.email,
        bio: row.bio,
        location: row.location,
        website: row.website,
        avatarUrl: row.avatar_url,
        notificationPreferences: row.notification_preferences,
        templatePreferences: row.template_preferences,
        updatedAt: new Date(row.updated_at).toISOString(),
      }))
    }
    if (collection === 'sessions') {
      const { rows } = await this.pool.query('SELECT user_id, created_at, expires_at FROM user_sessions')
      return rows.map((row) => ({
        userId: row.user_id,
        createdAt: new Date(row.created_at).toISOString(),
        expiresAt: new Date(row.expires_at).toISOString(),
      }))
    }
    if (collection === 'passwordResets') {
      const { rows } = await this.pool.query(
        'SELECT code_hash, user_id, expires_at, attempts FROM password_reset_tokens',
      )
      return rows.map((row) => ({
        codeHash: row.code_hash,
        userId: row.user_id,
        expiresAt: new Date(row.expires_at).toISOString(),
        attempts: row.attempts,
      }))
    }
    const { rows } = await this.pool.query(
      `SELECT data -> $1 AS collection FROM ${TABLE} WHERE id = 1`,
      [collection],
    )
    const value = rows[0]?.collection
    if (!value || (Array.isArray(value) === false && typeof value !== 'object')) {
      throw new Error(`Unknown data collection: ${collection}`)
    }
    return copy(value)
  }

  async findSession(token) {
    const tokenHash = createHash('sha256').update(token).digest('hex')
    const { rows } = await this.pool.query(
      `SELECT user_id, created_at, expires_at
       FROM user_sessions WHERE token_hash = $1 AND expires_at > now()`,
      [tokenHash],
    )
    const row = rows[0]
    return row && {
      token,
      userId: row.user_id,
      createdAt: new Date(row.created_at).toISOString(),
      expiresAt: new Date(row.expires_at).toISOString(),
    }
  }

  async transact(operation) {
    const client = await this.pool.connect()
    try {
      await client.query('BEGIN')
      const { rows } = await client.query(`SELECT data FROM ${TABLE} WHERE id = 1 FOR UPDATE`)
      if (!rows[0]) throw new Error('Marketplace state is not initialized.')
      const data = rows[0].data
      const result = await operation(data)
      await client.query(
        `UPDATE ${TABLE} SET data = $1::jsonb, updated_at = now() WHERE id = 1`,
        [JSON.stringify(data)],
      )
      await this.syncAuthData(client, data)
      await client.query('COMMIT')
      return copy(result)
    } catch (error) {
      await client.query('ROLLBACK')
      throw error
    } finally {
      client.release()
    }
  }

  async syncAuthData(client, data) {
    await client.query('DELETE FROM password_reset_tokens')
    await client.query('DELETE FROM user_sessions')
    await client.query('DELETE FROM auth_oauth_identities')
    await client.query('DELETE FROM user_profiles')
    await client.query('DELETE FROM auth_users')

    for (const user of data.users) {
      const storedHash = user.passwordHash && user.passwordSalt
        ? `$scrypt$${user.passwordSalt}$${user.passwordHash}`
        : user.passwordHash
      await client.query(
        `INSERT INTO auth_users (id, name, email, password_hash, role, created_at)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [user.id, user.name, user.email, storedHash ?? null, user.role === 'admin' ? 'admin' : 'user', user.createdAt ?? new Date().toISOString()],
      )
      for (const identity of user.oauthProviders ?? []) {
        await client.query(
          `INSERT INTO auth_oauth_identities (user_id, provider, provider_id)
           VALUES ($1, $2, $3)`,
          [user.id, identity.provider, identity.providerId],
        )
      }
    }

    for (const profile of data.profiles ?? []) {
      await client.query(
        `INSERT INTO user_profiles
          (user_id, name, email, bio, location, website, avatar_url,
           notification_preferences, template_preferences, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, $10)`,
        [
          profile.userId,
          profile.name,
          profile.email,
          profile.bio ?? '',
          profile.location ?? '',
          profile.website ?? '',
          profile.avatarUrl ?? '',
          JSON.stringify(profile.notificationPreferences ?? {}),
          JSON.stringify(profile.templatePreferences ?? {}),
          profile.updatedAt ?? new Date().toISOString(),
        ],
      )
    }

    for (const session of data.sessions) {
      await client.query(
        `INSERT INTO user_sessions (token_hash, user_id, created_at, expires_at)
         VALUES ($1, $2, $3, $4)`,
        [
          session.tokenHash ?? createHash('sha256').update(session.token).digest('hex'),
          session.userId,
          session.createdAt,
          session.expiresAt,
        ],
      )
    }

    for (const reset of data.passwordResets) {
      await client.query(
        `INSERT INTO password_reset_tokens (code_hash, user_id, expires_at, attempts)
         VALUES ($1, $2, $3, $4)`,
        [reset.codeHash, reset.userId, reset.expiresAt, reset.attempts ?? 0],
      )
    }
  }

  async healthCheck() {
    await this.pool.query('SELECT 1')
    return true
  }

  async close() {
    await this.pool.end()
  }
}
