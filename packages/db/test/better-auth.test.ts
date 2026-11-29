import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { DEFAULT_ROLE, newId, roles } from '@funa-cms/shared'
import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { getAuthTables } from 'better-auth/db'
import { createAccessControl } from 'better-auth/plugins/access'
import { admin } from 'better-auth/plugins/admin'
import { defaultStatements } from 'better-auth/plugins/admin/access'
import { eq } from 'drizzle-orm'
import type { SqliteDatabase } from '../src/adapters/types'
import type * as schemaNs from '../src/schema/sqlite'
import { type Engine, engineNames, startEngine } from './engines'

/**
 * Better-Auth arrives in Phase 3, but its contract is a schema requirement now. These tests run its
 * real sign-up and sign-in flows against each engine, which fails on any missing column or wrong type.
 */
const ac = createAccessControl({ ...defaultStatements })
const plugins = [
  admin({
    ac,
    roles: Object.fromEntries(roles.map((role) => [role, ac.newRole({})])),
    defaultRole: DEFAULT_ROLE,
    adminRoles: ['super_admin'],
  }),
]

const makeAuth = (engine: Engine) =>
  betterAuth({
    secret: 'test-secret-test-secret-test-secret-1234',
    baseURL: 'http://localhost:3000',
    emailAndPassword: { enabled: true },
    plugins,
    advanced: { database: { generateId: () => newId() } },
    database: drizzleAdapter(engine.handle.db, {
      provider: engine.handle.dialect === 'postgres' ? 'pg' : 'sqlite',
      schema: engine.handle.schema,
      usePlural: true,
    }),
  })

describe('schema covers every field Better-Auth declares', () => {
  const tables = getAuthTables({ plugins, rateLimit: { storage: 'database' } })

  test('including the rate limit table the server stores counters in', () => {
    expect(Object.keys(tables)).toContain('rateLimit')
  })

  test.each(Object.entries(tables))('%s', async (_key, table) => {
    const schema = (await import('../src/schema/sqlite')) as unknown as Record<
      string,
      Record<string, unknown>
    >
    const drizzleTable = schema[`${table.modelName}s`]
    if (!drizzleTable) throw new Error(`No table for ${table.modelName}`)
    const missing = Object.keys(table.fields).filter((field) => !(field in drizzleTable))
    expect(missing).toEqual([])
  })
})

describe.each(engineNames)('Better-Auth on %s', (name) => {
  let engine: Engine
  let auth: ReturnType<typeof makeAuth>
  let db: SqliteDatabase
  let s: typeof schemaNs

  const credentials = { name: 'Ada', email: 'ada@example.com', password: 'correct horse battery' }

  beforeAll(async () => {
    engine = await startEngine(name)
    auth = makeAuth(engine)
    db = engine.handle.db as unknown as SqliteDatabase
    s = engine.handle.schema as unknown as typeof schemaNs
  }, 60_000)

  afterAll(() => engine.stop())

  test('sign-up creates a least-privilege user with a ULID and a hashed password', async () => {
    const { user } = await auth.api.signUpEmail({ body: credentials })
    expect(user.id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/)

    const [row] = await db.select().from(s.users).where(eq(s.users.id, user.id))
    expect(row?.role).toBe('subscriber')
    expect(row?.emailVerified).toBe(false)

    const [account] = await db.select().from(s.accounts).where(eq(s.accounts.userId, user.id))
    expect(account?.providerId).toBe('credential')
    expect(account?.password).toBeString()
    expect(account?.password).not.toContain(credentials.password)
  })

  test('duplicate sign-ups are refused', async () => {
    await expect(auth.api.signUpEmail({ body: credentials })).rejects.toThrow()
  })

  test('sign-in issues a session that resolves back to the user and role', async () => {
    const response = await auth.api.signInEmail({
      body: { email: credentials.email, password: credentials.password },
      asResponse: true,
    })
    expect(response.status).toBe(200)

    const cookie = response.headers.get('set-cookie')?.split(';')[0] ?? ''
    const session = await auth.api.getSession({ headers: new Headers({ cookie }) })
    expect(session?.user.email).toBe(credentials.email)
    expect((session?.user as { role?: string } | undefined)?.role).toBe('subscriber')
    expect(session?.session.expiresAt).toBeInstanceOf(Date)
  })

  test('a wrong password is refused', async () => {
    await expect(
      auth.api.signInEmail({ body: { email: credentials.email, password: 'wrong password!' } }),
    ).rejects.toThrow()
  })
})
