import { afterAll, beforeAll, describe, expect, spyOn, test } from 'bun:test'
import { commonQueries } from '@funa-cms/db/common'
import { engineNames } from '@funa-cms/db/testing'
import { eq } from 'drizzle-orm'
import { ADMIN, startTestServer, type TestServer } from './helpers'

/**
 * People getting into their accounts themselves: a link to choose a new password, an invitation to
 * choose a first one, and confirming the address they signed up with. Emails go to the server's log
 * here, where the test reads the links from. A server that can't email says so, and offers none.
 */
type Json = Record<string, unknown>
const RESET_PAGE = 'http://localhost:3000/admin/reset-password'

describe.each(engineNames)('%s', (name) => {
  let server: TestServer
  let plain: TestServer
  let admin = ''
  const mail: string[] = []
  let logged: ReturnType<typeof spyOn>

  const post = (on: TestServer, path: string, body: unknown, cookie = '') =>
    on.request(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
      body: JSON.stringify(body),
    })
  const signIn = (on: TestServer, email: string, password: string) =>
    post(on, '/api/auth/sign-in/email', { email, password })
  const cookieOf = (response: Response) => response.headers.get('set-cookie')?.split(';')[0] ?? ''
  const me = async (cookie: string) =>
    (await (await server.request('/api/me', { headers: { cookie } })).json()) as Json | null
  /** The newest email to an address, which must exist. */
  const lastMailTo = (to: string) => {
    const found = mail.filter((message) => message.startsWith(`[mail] To ${to}:`)).at(-1)
    if (!found) throw new Error(`No email to ${to}`)
    return found
  }
  const linkIn = (message: string) => {
    const found = /https?:\/\/\S+/.exec(message)?.[0]
    if (!found) throw new Error(`No link in: ${message}`)
    return new URL(found)
  }
  /** The token in an emailed link, which always leads to the admin's own page. */
  const tokenFrom = (message: string) => {
    const link = linkIn(message)
    expect(`${link.origin}${link.pathname}`).toBe(RESET_PAGE)
    return link.searchParams.get('token') ?? ''
  }

  beforeAll(async () => {
    logged = spyOn(console, 'info').mockImplementation((...args: unknown[]) => {
      const text = String(args[0])
      if (text.startsWith('[mail]')) mail.push(text)
    })
    server = await startTestServer(name, { MAIL_PROVIDER: 'log', ALLOW_REGISTRATION: 'true' })
    await server.setUp()
    admin = await server.signIn(ADMIN.email, ADMIN.password)
    plain = await startTestServer('libsql')
    await plain.setUp()
  }, 60_000)
  afterAll(async () => {
    logged.mockRestore()
    await server.stop()
    await plain.stop()
  })

  test('the sign-in pages are told what the server can do', async () => {
    const flags = async (on: TestServer) =>
      ((await (await on.request('/api/settings/public')).json()) as { accounts: Json }).accounts
    expect(await flags(server)).toEqual({
      email: true,
      signUp: true,
      confirmEmail: true,
      social: [],
    })
    expect(await flags(plain)).toEqual({
      email: false,
      signUp: false,
      confirmEmail: false,
      social: [],
    })
  })

  test('someone who forgot their password chooses a new one from an emailed link', async () => {
    const person = await server.userWithRole('author')
    const email = 'author-1@example.com'
    const asked = await post(server, '/api/auth/request-password-reset', {
      email,
      redirectTo: RESET_PAGE,
    })
    expect(asked.status).toBe(200)
    const message = lastMailTo(email)
    expect(message).toContain('Reset your password for My Site')
    expect(message).toContain('works once, for the next 24 hours')

    const token = tokenFrom(message)
    const reset = await post(server, '/api/auth/reset-password', {
      newPassword: 'a brand new password',
      token,
    })
    expect(reset.status).toBe(200)
    // Signed out everywhere, the old password no longer works, and the new one does.
    expect(await me(person.cookie)).toBeNull()
    expect((await signIn(server, email, 'a long test password')).status).toBe(401)
    expect((await signIn(server, email, 'a brand new password')).status).toBe(200)
    // The link works once.
    const again = await post(server, '/api/auth/request-password-reset', {
      email,
      redirectTo: RESET_PAGE,
    })
    expect(again.status).toBe(200)
    expect(
      (await post(server, '/api/auth/reset-password', { newPassword: 'yet another one!', token }))
        .status,
    ).toBe(400)
  })

  test('asking for an address with no account says the same, and sends nothing', async () => {
    const before = mail.length
    const asked = await post(server, '/api/auth/request-password-reset', {
      email: 'nobody@example.com',
      redirectTo: RESET_PAGE,
    })
    expect(asked.status).toBe(200)
    expect(mail.length).toBe(before)
    // A request naming another site is refused, and nothing is sent: the token never leaves it.
    const sent = mail.length
    const elsewhere = await post(server, '/api/auth/request-password-reset', {
      email: ADMIN.email,
      redirectTo: 'https://attacker.example/steal',
    })
    expect(elsewhere.status).toBe(403)
    expect(mail.length).toBe(sent)
  })

  test('an invited person chooses their own first password', async () => {
    const created = await post(
      server,
      '/api/users',
      { name: 'Grace', email: 'grace@example.com', role: 'editor' },
      admin,
    )
    expect(created.status).toBe(201)
    const user = (await created.json()) as { id: string; emailVerified: boolean }
    expect(user.emailVerified).toBe(true)
    const message = lastMailTo('grace@example.com')
    expect(message).toContain('You’re invited to My Site')
    expect(message).toContain('Hello Grace,')
    // No password yet, so nothing signs in until they choose one.
    expect((await signIn(server, 'grace@example.com', 'a guessed password')).status).toBe(401)
    const token = tokenFrom(message)
    expect(
      (await post(server, '/api/auth/reset-password', { newPassword: 'grace chose this', token }))
        .status,
    ).toBe(200)
    const signedIn = await signIn(server, 'grace@example.com', 'grace chose this')
    expect(signedIn.status).toBe(200)
    expect((await me(cookieOf(signedIn)))?.['role']).toBe('editor')
  })

  test('an admin can email anyone a link, but not a banned account, and only with user.manage', async () => {
    const created = (await (
      await post(
        server,
        '/api/users',
        { name: 'Ada B', email: 'adab@example.com', role: 'author', password: 'set by an admin' },
        admin,
      )
    ).json()) as { id: string }
    const sent = await post(server, `/api/users/${created.id}/password-link`, {}, admin)
    expect(sent.status).toBe(204)
    expect(lastMailTo('adab@example.com')).toContain('Reset your password for My Site')

    const editor = await server.userWithRole('editor')
    expect(
      (await post(server, `/api/users/${created.id}/password-link`, {}, editor.cookie)).status,
    ).toBe(403)

    await server.request(`/api/users/${created.id}`, {
      method: 'PATCH',
      headers: { cookie: admin, 'content-type': 'application/json' },
      body: JSON.stringify({ banned: true }),
    })
    const banned = await post(server, `/api/users/${created.id}/password-link`, {}, admin)
    expect(banned.status).toBe(409)
    expect(((await banned.json()) as { error: { code: string } }).error.code).toBe('user_banned')
  })

  test('a new sign-up confirms their address before signing in', async () => {
    // Asked to send people on to another site afterwards: refused, and no account is made.
    const elsewhere = await post(server, '/api/auth/sign-up/email', {
      name: 'Reader',
      email: 'reader@example.com',
      password: 'a reader password',
      callbackURL: 'https://attacker.example/after',
    })
    expect(elsewhere.status).toBe(403)
    const signedUp = await post(server, '/api/auth/sign-up/email', {
      name: 'Reader',
      email: 'reader@example.com',
      password: 'a reader password',
      // Ignored: the link goes back to the admin's own sign-in page.
      callbackURL: '/somewhere-else',
    })
    expect(signedUp.status).toBe(200)
    // No session until the address is confirmed.
    expect(cookieOf(signedUp)).toBe('')
    const first = lastMailTo('reader@example.com')
    expect(first).toContain('Confirm your email address for My Site')

    const sentBefore = mail.filter((message) => message.includes('reader@example.com')).length
    const early = await signIn(server, 'reader@example.com', 'a reader password')
    expect(early.status).toBe(403)
    expect(((await early.json()) as { code?: string }).code).toBe('EMAIL_NOT_VERIFIED')
    // Trying to sign in sends a fresh link.
    expect(mail.filter((message) => message.includes('reader@example.com')).length).toBe(
      sentBefore + 1,
    )
    const second = lastMailTo('reader@example.com')

    const link = linkIn(second)
    const confirmed = await server.request(`${link.pathname}${link.search}`, { redirect: 'manual' })
    expect(confirmed.status).toBe(302)
    expect(confirmed.headers.get('location')).toBe(
      'http://localhost:3000/admin/sign-in?notice=confirmed',
    )
    const signedIn = await signIn(server, 'reader@example.com', 'a reader password')
    expect(signedIn.status).toBe(200)
    expect((await me(cookieOf(signedIn)))?.['role']).toBe('subscriber')
  })

  test('choosing a password from an emailed link confirms the address too', async () => {
    await post(server, '/api/auth/sign-up/email', {
      name: 'Lost',
      email: 'lost@example.com',
      password: 'the first password',
    })
    // The confirmation email went astray; a reset link reaches the same inbox, so it does as well.
    await post(server, '/api/auth/request-password-reset', {
      email: 'lost@example.com',
      redirectTo: RESET_PAGE,
    })
    const token = tokenFrom(lastMailTo('lost@example.com'))
    await post(server, '/api/auth/reset-password', { newPassword: 'the second password', token })
    expect((await signIn(server, 'lost@example.com', 'the second password')).status).toBe(200)
  })

  test('one address can ask for five links an hour', async () => {
    const ask = () =>
      server.request(
        '/api/auth/request-password-reset',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email: 'nobody@example.com', redirectTo: RESET_PAGE }),
        },
        '10.77.7.7',
      )
    for (let attempt = 0; attempt < 5; attempt += 1) expect((await ask()).status).toBe(200)
    expect((await ask()).status).toBe(429)
  })

  test('accounts an admin made, setup or an import need no confirming', async () => {
    // The first admin, made by setup, signs in while confirming is required.
    expect((await signIn(server, ADMIN.email, ADMIN.password)).status).toBe(200)
    const { db, schema } = commonQueries(server.handle)
    const [first] = await db
      .select({ verified: schema.users.emailVerified })
      .from(schema.users)
      .where(eq(schema.users.email, ADMIN.email))
    expect(first?.verified).toBe(true)
  })

  test('a server that can’t email says so, and invitations need a password instead', async () => {
    const plainAdmin = await plain.signIn(ADMIN.email, ADMIN.password)
    const reset = await post(plain, '/api/auth/request-password-reset', {
      email: ADMIN.email,
      redirectTo: RESET_PAGE,
    })
    expect(reset.status).toBe(400)
    const invite = await post(
      plain,
      '/api/users',
      { name: 'No mail', email: 'nomail@example.com', role: 'author' },
      plainAdmin,
    )
    expect(invite.status).toBe(409)
    expect(((await invite.json()) as { error: { code: string } }).error.code).toBe(
      'email_not_set_up',
    )
    const made = await post(
      plain,
      '/api/users',
      { name: 'No mail', email: 'nomail@example.com', role: 'author', password: 'set by an admin' },
      plainAdmin,
    )
    expect(made.status).toBe(201)
    const { id } = (await made.json()) as { id: string }
    expect((await post(plain, `/api/users/${id}/password-link`, {}, plainAdmin)).status).toBe(409)
  })
})
