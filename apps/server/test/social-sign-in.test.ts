import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { socialSignInPlugin } from '@funa-cms/plugin-social-sign-in/server'
import { ADMIN, startTestServer, type TestServer } from './helpers'

/**
 * The social sign-in plugin with the site: what's offered, what admins are told is missing, and the
 * hand-off to the service. The service's side can't run in a test, so the flow is followed up to the
 * address the browser is sent to.
 */
describe('social sign-in', () => {
  let server: TestServer
  let cookie = ''

  beforeAll(async () => {
    server = await startTestServer(
      'libsql',
      {
        GOOGLE_CLIENT_ID: 'google-client-id',
        GOOGLE_CLIENT_SECRET: 'google-client-secret-value',
        GITHUB_CLIENT_ID: 'github-client-id',
      },
      { installedPlugins: [socialSignInPlugin], reloadable: true },
    )
    await server.setUp()
    cookie = await server.signIn(ADMIN.email, ADMIN.password)
  }, 60_000)
  afterAll(() => server.stop())

  const json = (method: string, path: string, body?: unknown, signedIn = true) =>
    server.request(path, {
      method,
      headers: {
        origin: 'http://localhost:3000',
        ...(signedIn ? { cookie } : {}),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  const offered = async () =>
    (
      (await (await server.request('/api/settings/public')).json()) as {
        accounts: { social: { id: string; name: string }[] }
      }
    ).accounts.social
  const turnOn = (providers: Record<string, boolean>) =>
    json('PUT', '/api/settings/plugins.active', {
      value: [{ slug: 'social-sign-in', options: { providers } }],
    })
  const startSignIn = (body: Record<string, unknown>) =>
    json('POST', '/api/auth/sign-in/social', { disableRedirect: true, ...body }, false)

  test('nothing is offered until the plugin asks for a service that has its keys', async () => {
    expect(await offered()).toEqual([])
    expect((await turnOn({ google: true, github: true, discord: true })).status).toBe(200)
    // GitHub has only half its keys and Discord none, so only Google shows.
    expect(await offered()).toEqual([{ id: 'google', name: 'Google' }])
  })

  test('admins are told what each service still needs, and never a key', async () => {
    const response = await json('GET', '/api/plugins/social-sign-in')
    expect(response.status).toBe(200)
    const text = await response.text()
    expect(text).not.toContain('google-client-secret-value')
    expect(text).not.toContain('google-client-id')
    const status = JSON.parse(text) as {
      signUp: boolean
      providers: {
        id: string
        requested: boolean
        configured: boolean
        offered: boolean
        missing: string[]
        callbackUrl: string
      }[]
    }
    expect(status.signUp).toBe(false)
    const by = Object.fromEntries(status.providers.map((each) => [each.id, each]))
    expect(by['google']).toMatchObject({
      requested: true,
      configured: true,
      offered: true,
      missing: [],
      callbackUrl: 'http://localhost:3000/api/auth/callback/google',
    })
    expect(by['github']).toMatchObject({
      requested: true,
      configured: false,
      offered: false,
      missing: ['GITHUB_CLIENT_SECRET'],
    })
    expect(by['discord']?.missing).toEqual(['DISCORD_CLIENT_ID', 'DISCORD_CLIENT_SECRET'])
    expect(by['facebook']).toMatchObject({ requested: false, offered: false })

    const anonymous = await json('GET', '/api/plugins/social-sign-in', undefined, false)
    expect(anonymous.status).toBe(401)
  })

  test('an offered service gets the browser sent to it, and others are refused', async () => {
    const started = await startSignIn({
      provider: 'google',
      callbackURL: '/admin/',
      errorCallbackURL: '/admin/sign-in?via=google',
    })
    expect(started.status).toBe(200)
    const { url } = (await started.json()) as { url: string }
    const address = new URL(url)
    expect(address.origin).toBe('https://accounts.google.com')
    expect(address.searchParams.get('client_id')).toBe('google-client-id')
    expect(address.searchParams.get('redirect_uri')).toBe(
      'http://localhost:3000/api/auth/callback/google',
    )
    expect(address.searchParams.get('state')).toBeTruthy()

    for (const provider of ['github', 'facebook', 'myspace']) {
      const refused = await startSignIn({ provider, callbackURL: '/admin/' })
      expect(refused.status).toBeGreaterThanOrEqual(400)
    }
    // Sent on to another site afterwards: refused before the service is ever asked.
    const elsewhere = await startSignIn({
      provider: 'google',
      callbackURL: 'https://evil.example/',
    })
    expect(elsewhere.status).toBe(403)
  })

  test('a return from the service that this browser didn’t start goes back to sign in', async () => {
    const back = await server.request('/api/auth/callback/google?code=forged&state=forged')
    expect(back.status).toBe(302)
    const location = new URL(back.headers.get('location') ?? '')
    expect(`${location.origin}${location.pathname}`).toBe('http://localhost:3000/admin/sign-in')
    expect(location.searchParams.get('via')).toBe('service')
    expect(location.searchParams.get('error')).toBe('state_mismatch')
  })

  test('turned off, the service leaves the sign-in page', async () => {
    expect((await turnOn({ google: false })).status).toBe(200)
    expect(await offered()).toEqual([])
    const refused = await startSignIn({ provider: 'google', callbackURL: '/admin/' })
    expect(refused.status).toBeGreaterThanOrEqual(400)
  })
})
