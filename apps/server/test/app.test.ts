import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { commonQueries } from '@funa-cms/db'
import { engineNames } from '@funa-cms/db/testing'
import { capabilities, newId, roles } from '@funa-cms/shared'
import { eq } from 'drizzle-orm'
import { hc } from 'hono/client'
import type { AppType } from '../src/app'
import { requireCapability } from '../src/middleware'
import { createApiClient } from '../src/rpc'
import { ADMIN, freshIp, roleOf, SETUP_TOKEN, startTestServer, type TestServer } from './helpers'

const setupBody = { token: SETUP_TOKEN, ...ADMIN }

const errorCode = async (response: Response) =>
  ((await response.json()) as { error: { code: string } }).error.code

describe.each(engineNames)('%s', (name) => {
  describe('setup', () => {
    let server: TestServer

    beforeAll(async () => {
      server = await startTestServer(name)
    }, 60_000)
    afterAll(() => server.stop())

    test('a new site reports that it needs setup', async () => {
      const response = await server.request('/api/setup')
      expect(await response.json()).toEqual({ needsSetup: true })
    })

    test('a wrong token is refused, and creates nothing', async () => {
      const response = await server.postJson('/api/setup', { ...setupBody, token: 'wrong' })
      expect(response.status).toBe(403)
      expect(await errorCode(response)).toBe('invalid_setup_token')
      expect(await (await server.request('/api/setup')).json()).toEqual({ needsSetup: true })
    })

    test.each([
      ['a short password', { password: 'short' }],
      ['a bad email', { email: 'not-an-email' }],
      ['an extra field', { role: 'super_admin' }],
    ])('%s is refused', async (_label, change) => {
      const response = await server.postJson('/api/setup', { ...setupBody, ...change })
      expect(response.status).toBe(400)
      expect(await errorCode(response)).toBe('invalid_request')
    })

    test('concurrent requests create exactly one admin', async () => {
      const responses = await Promise.all(
        Array.from({ length: 5 }, () => server.postJson('/api/setup', setupBody)),
      )
      const statuses = responses.map((response) => response.status).sort()
      expect(statuses.filter((status) => status === 201).length).toBe(1)
      expect(statuses.filter((status) => status === 409).length).toBe(4)

      const { db, schema } = commonQueries(server.handle)
      expect((await db.select().from(schema.users)).length).toBe(1)
    })

    test('the first user is a super admin, and the site is seeded', async () => {
      expect(await roleOf(server.handle, ADMIN.email)).toBe('super_admin')

      const { db, schema } = commonQueries(server.handle)
      const rows = await db.select().from(schema.settings)
      const general = rows.find((row) => row.key === 'site.general')
      expect((general?.value as { url: string } | undefined)?.url).toBe('http://localhost:3000')
      expect(rows.some((row) => row.key === 'system.setup-claim')).toBe(false)
      expect((await db.select().from(schema.taxonomies)).length).toBe(2)
    })

    test('setup cannot run twice, even with the right token', async () => {
      const response = await server.postJson('/api/setup', {
        ...setupBody,
        email: 'attacker@example.com',
      })
      expect(response.status).toBe(409)
      expect(await errorCode(response)).toBe('already_set_up')
      expect(await (await server.request('/api/setup')).json()).toEqual({ needsSetup: false })
    })

    test('the password is hashed, and works for signing in', async () => {
      const cookie = await server.signIn(ADMIN.email, ADMIN.password)
      expect(cookie.length).toBeGreaterThan(0)

      const { db, schema } = commonQueries(server.handle)
      const [account] = await db.select().from(schema.accounts)
      expect(account?.password).toBeString()
      expect(account?.password).not.toContain(ADMIN.password)
    })
  })

  describe('signed-in requests', () => {
    let server: TestServer

    beforeAll(async () => {
      server = await startTestServer(name)
      // Routes must be added before the first request.
      server.app.get('/api/test/settings', requireCapability('settings.manage'), (c) =>
        c.json({ ok: true }),
      )
      await server.setUp()
    }, 60_000)
    afterAll(() => server.stop())

    test('anonymous visitors are told nobody is signed in, which isn’t an error', async () => {
      const response = await server.request('/api/me')
      expect(response.status).toBe(200)
      expect(await response.json()).toBeNull()
      // Never cached: the next request may be signed in.
      expect(response.headers.get('cache-control') ?? '').not.toContain('public')
    })

    test('a forged or expired cookie counts as anonymous', async () => {
      const response = await server.request('/api/me', {
        headers: { cookie: 'better-auth.session_token=forged.value' },
      })
      expect(response.status).toBe(200)
      expect(await response.json()).toBeNull()
    })

    test('what needs a sign-in still refuses anonymous visitors', async () => {
      const response = await server.request('/api/users')
      expect(response.status).toBe(401)
      expect(await errorCode(response)).toBe('unauthenticated')
    })

    test('a super admin sees every capability, but not their password', async () => {
      const cookie = await server.signIn(ADMIN.email, ADMIN.password)
      const response = await server.request('/api/me', { headers: { cookie } })
      expect(response.status).toBe(200)
      const me = (await response.json()) as Record<string, unknown>
      expect(me['role']).toBe('super_admin')
      expect(me['email']).toBe(ADMIN.email)
      expect(me['capabilities']).toEqual([...capabilities])
      expect(JSON.stringify(me)).not.toContain('password')
    })

    test.each(roles.map((role) => [role, role === 'super_admin' ? 200 : 403] as const))(
      '%s gets %d on an admin-only route',
      async (role, status) => {
        const { cookie } = await server.userWithRole(role)
        const response = await server.request('/api/test/settings', { headers: { cookie } })
        expect(response.status).toBe(status)
      },
    )

    test('a role change applies on the very next request', async () => {
      const { id, cookie } = await server.userWithRole('super_admin')
      const check = () => server.request('/api/test/settings', { headers: { cookie } })
      expect((await check()).status).toBe(200)

      const { db, schema } = commonQueries(server.handle)
      await db.update(schema.users).set({ role: 'subscriber' }).where(eq(schema.users.id, id))

      expect((await check()).status).toBe(403)
    })

    test('banning a user locks out their existing session at once', async () => {
      const { id, cookie } = await server.userWithRole('super_admin')
      const { db, schema } = commonQueries(server.handle)
      await db.update(schema.users).set({ banned: true }).where(eq(schema.users.id, id))

      const response = await server.request('/api/me', { headers: { cookie } })
      expect(await response.json()).toBeNull()
      // And what needs someone signed in refuses them.
      const users = await server.request('/api/users', { headers: { cookie } })
      expect(users.status).toBe(401)
    })

    test('signing out ends the session', async () => {
      const { cookie } = await server.userWithRole('editor')
      const before = await server.request('/api/me', { headers: { cookie } })
      expect(before.status).toBe(200)

      const out = await server.postJson('/api/auth/sign-out', {}, { headers: { cookie } })
      expect(out.status).toBe(200)

      const after = await server.request('/api/me', { headers: { cookie } })
      expect(await after.json()).toBeNull()
    })

    test.each(['list-users', 'set-role', 'remove-user', 'ban-user', 'impersonate-user'])(
      "Better-Auth's /admin/%s is switched off, even for a super admin",
      async (path) => {
        const cookie = await server.signIn(ADMIN.email, ADMIN.password)
        const response = await server.request(`/api/auth/admin/${path}`, {
          method: path === 'list-users' ? 'GET' : 'POST',
          headers: { cookie, 'content-type': 'application/json' },
          ...(path === 'list-users'
            ? {}
            : { body: JSON.stringify({ userId: 'x', role: 'subscriber' }) }),
        })
        expect(response.status).toBe(404)
      },
    )

    test('a user cannot promote themselves', async () => {
      const { cookie } = await server.userWithRole('subscriber')
      await server.postJson(
        '/api/auth/update-user',
        { name: 'New name', role: 'super_admin' },
        { headers: { cookie } },
      )
      const response = await server.request('/api/me', { headers: { cookie } })
      expect(((await response.json()) as { role: string }).role).toBe('subscriber')
    })

    test('the typed RPC client works end to end', async () => {
      const cookie = await server.signIn(ADMIN.email, ADMIN.password)
      const client = hc<AppType>('http://localhost:3000', {
        fetch: (input: RequestInfo | URL, init?: RequestInit) =>
          server.request(new URL(String(input)).pathname, init),
        headers: { cookie },
      })
      const response = await client.api.me.$get()
      expect(response.status).toBe(200)
      if (response.ok) {
        const me = await response.json()
        if (me === null) throw new Error('Signed in, so someone is')
        // These would fail to compile if the response types were lost.
        const role: string = me.role
        const capabilityList: readonly string[] = me.capabilities
        expect(role).toBe('super_admin')
        expect(capabilityList.length).toBe(capabilities.length)
      }

      const status = await createApiClient('http://localhost:3000', {
        fetch: (input: RequestInfo | URL, init?: RequestInit) =>
          server.request(new URL(String(input)).pathname, init),
      }).api.setup.$get()
      expect((await status.json()).needsSetup).toBe(false)
    })
  })

  describe('registration', () => {
    test('is closed by default', async () => {
      const server = await startTestServer(name)
      try {
        await server.setUp()
        const response = await server.postJson('/api/auth/sign-up/email', {
          name: 'Mallory',
          email: 'mallory@example.com',
          password: 'a long enough password',
        })
        expect(response.ok).toBe(false)
        expect(await roleOf(server.handle, 'mallory@example.com')).toBeUndefined()
      } finally {
        await server.stop()
      }
    })

    test('when open, new accounts are subscribers even if they ask for more', async () => {
      const server = await startTestServer(name, { ALLOW_REGISTRATION: 'true' })
      try {
        await server.setUp()
        await server.postJson('/api/auth/sign-up/email', {
          name: 'Mallory',
          email: 'mallory@example.com',
          password: 'a long enough password',
          role: 'super_admin',
        })
        const role = await roleOf(server.handle, 'mallory@example.com')
        expect(role === undefined || role === 'subscriber').toBe(true)

        await server.postJson('/api/auth/sign-up/email', {
          name: 'Sam',
          email: 'sam@example.com',
          password: 'a long enough password',
        })
        expect(await roleOf(server.handle, 'sam@example.com')).toBe('subscriber')
      } finally {
        await server.stop()
      }
    })
  })

  describe('rate limiting', () => {
    let server: TestServer

    beforeAll(async () => {
      server = await startTestServer(name)
      await server.setUp()
    }, 60_000)
    afterAll(() => server.stop())

    const attempt = (ip: string) =>
      server.postJson(
        '/api/auth/sign-in/email',
        { email: ADMIN.email, password: 'wrong password here' },
        {},
        ip,
      )

    test('repeated failed sign-ins from one address are blocked', async () => {
      const ip = freshIp()
      const statuses: number[] = []
      for (let i = 0; i < 7; i += 1) statuses.push((await attempt(ip)).status)
      expect(statuses.slice(0, 5).every((status) => status === 401)).toBe(true)
      expect(statuses.at(-1)).toBe(429)
    })

    test('a different address is unaffected', async () => {
      expect((await attempt(freshIp())).status).toBe(401)
    })

    test('a client cannot dodge the limit by sending its own IP headers', async () => {
      const ip = freshIp()
      let last = 0
      for (let i = 0; i < 7; i += 1) {
        const response = await server.postJson(
          '/api/auth/sign-in/email',
          { email: ADMIN.email, password: 'wrong password here' },
          {
            headers: {
              'x-of-client-ip': `1.2.3.${i}`,
              'x-forwarded-for': `1.2.3.${i}`,
              'x-real-ip': `1.2.3.${i}`,
            },
          },
          ip,
        )
        last = response.status
      }
      expect(last).toBe(429)
    })
  })
})

describe('HTTP behavior', () => {
  let server: TestServer

  beforeAll(async () => {
    server = await startTestServer('libsql')
    server.app.get('/api/test/boom', () => {
      throw new Error('secret database detail at C:\\internal\\path')
    })
  }, 60_000)
  afterAll(() => server.stop())

  const consoleError = console.error
  afterEach(() => {
    console.error = consoleError
  })

  test('health needs nothing, and ready checks the database', async () => {
    expect(await (await server.request('/health')).json()).toEqual({ status: 'ok' })
    expect(await (await server.request('/ready')).json()).toEqual({ status: 'ready' })
  })

  test('responses carry security headers and a request ID', async () => {
    const { headers } = await server.request('/health')
    expect(headers.get('x-content-type-options')).toBe('nosniff')
    expect(headers.get('content-security-policy')).toContain("default-src 'none'")
    expect(headers.get('x-frame-options')).toBeTruthy()
    expect(headers.get('x-request-id')).toBeTruthy()
  })

  test('unknown routes return JSON', async () => {
    const response = await server.request('/api/nope')
    expect(response.status).toBe(404)
    expect(await errorCode(response)).toBe('not_found')
  })

  test('unexpected errors log details but send only a request ID', async () => {
    const logged: unknown[][] = []
    console.error = (...args: unknown[]) => void logged.push(args)

    const response = await server.request('/api/test/boom')

    expect(response.status).toBe(500)
    const text = await response.text()
    expect(text).not.toContain('secret database detail')
    expect(text).not.toContain('C:\\')
    const { error } = JSON.parse(text) as { error: { code: string; requestId: string } }
    expect(error.code).toBe('internal_error')
    expect(error.requestId).toBe(response.headers.get('x-request-id') ?? '')
    expect(String(logged[0]?.[0])).toContain(error.requestId)
  })

  test('malformed JSON is a client error', async () => {
    const response = await server.request('/api/setup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{ not json',
    })
    expect(response.status).toBe(400)
  })

  test('oversized bodies are refused', async () => {
    const response = await server.postJson('/api/setup', {
      ...setupBody,
      name: 'x'.repeat(5 * 1024 * 1024),
    })
    expect(response.status).toBe(413)
    expect(await errorCode(response)).toBe('body_too_large')
  })

  describe('cross-origin requests', () => {
    const preflight = (origin: string) =>
      server.request('/api/me', {
        method: 'OPTIONS',
        headers: { origin, 'access-control-request-method': 'GET' },
      })

    test('a trusted origin may send credentials', async () => {
      const { headers } = await preflight('http://admin.test')
      expect(headers.get('access-control-allow-origin')).toBe('http://admin.test')
      expect(headers.get('access-control-allow-credentials')).toBe('true')
    })

    test('other origins get no permission', async () => {
      const { headers } = await preflight('http://evil.test')
      expect(headers.get('access-control-allow-origin')).toBeNull()
    })

    test.each([
      ['a cross-site origin', { origin: 'http://evil.test' }],
      // An empty origin is sent as none at all.
      ['only a cross-site fetch marker', { origin: '', 'sec-fetch-site': 'cross-site' }],
    ])('a bodyless DELETE with %s is blocked', async (_label, headers) => {
      const response = await server.request(`/api/posts/${newId()}`, { method: 'DELETE', headers })
      expect(response.status).toBe(403)
    })

    test('a bodyless DELETE from a script, or a trusted origin, gets past CSRF', async () => {
      const path = `/api/posts/${newId()}`
      // 401 comes from the sign-in check, which runs after CSRF.
      const script = { origin: '' }
      expect((await server.request(path, { method: 'DELETE', headers: script })).status).toBe(401)
      const trusted = { origin: 'http://admin.test' }
      expect((await server.request(path, { method: 'DELETE', headers: trusted })).status).toBe(401)
    })

    test('cross-site form posts are blocked', async () => {
      const response = await server.request('/api/setup', {
        method: 'POST',
        headers: {
          origin: 'http://evil.test',
          'sec-fetch-site': 'cross-site',
          'content-type': 'application/x-www-form-urlencoded',
        },
        body: 'token=x',
      })
      expect(response.status).toBe(403)
    })
  })
})

describe('a stale setup claim', () => {
  test('does not lock the site owner out after a crash', async () => {
    const server = await startTestServer('libsql')
    try {
      const { db, schema } = commonQueries(server.handle)
      await db.insert(schema.settings).values({
        key: 'system.setup-claim',
        value: {},
        updatedAt: new Date(Date.now() - 60 * 60 * 1000),
      })
      await server.setUp()
      expect(await roleOf(server.handle, ADMIN.email)).toBe('super_admin')
    } finally {
      await server.stop()
    }
  })

  test('a recent claim is respected', async () => {
    const server = await startTestServer('libsql')
    try {
      const { db, schema } = commonQueries(server.handle)
      await db.insert(schema.settings).values({ key: 'system.setup-claim', value: {} })
      const response = await server.postJson('/api/setup', setupBody)
      expect(response.status).toBe(409)
      expect(await errorCode(response)).toBe('setup_in_progress')
    } finally {
      await server.stop()
    }
  })

  test('setup is disabled when no token is configured', async () => {
    const server = await startTestServer('libsql', { SETUP_TOKEN: '' })
    try {
      const response = await server.postJson('/api/setup', setupBody)
      expect(response.status).toBe(503)
      expect(await errorCode(response)).toBe('setup_disabled')
    } finally {
      await server.stop()
    }
  })
})
