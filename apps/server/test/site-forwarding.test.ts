import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createApp, drainUnreadBody } from '../src/app'
import { parseConfig } from '../src/config'
import { createHttpSiteRenderer, isSitePath } from '../src/site-renderer'
import { testEnv } from './helpers'

test('the API, admin, media and health checks are never the website’s', () => {
  for (const path of [
    '/api',
    '/api/posts',
    '/admin',
    '/admin/posts',
    '/media/a.png',
    '/health',
    '/ready',
  ]) {
    expect({ path, site: isSitePath('GET', path) }).toEqual({ path, site: false })
  }
  for (const path of [
    '/',
    '/about',
    '/2025/03/hello',
    '/apiary',
    '/administration',
    '/mediation',
  ]) {
    expect({ path, site: isSitePath('GET', path) }).toEqual({ path, site: true })
  }
  expect(isSitePath('HEAD', '/about')).toBe(true)
  expect(isSitePath('POST', '/about')).toBe(false)
})

describe('forwarding to the website', () => {
  let siteServer: ReturnType<typeof Bun.serve> | undefined
  let seen: { url: string; host: string | null }[] = []

  beforeAll(() => {
    siteServer = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch(request) {
        seen.push({ url: request.url, host: request.headers.get('x-forwarded-host') })
        return new Response(`<p>page for ${new URL(request.url).pathname}</p>`, {
          headers: { 'content-type': 'text/html; charset=utf-8' },
        })
      },
    })
  })
  afterAll(() => siteServer?.stop(true))

  test('readers’ addresses go to the site; the API, admin and media stay here', async () => {
    seen = []
    const app = createApp({
      config: parseConfig(testEnv),
      getRuntime: async () => {
        throw new Error('The runtime should not be needed for these paths')
      },
      site: createHttpSiteRenderer(`http://127.0.0.1:${siteServer?.port}`),
    })
    const get = (path: string, method = 'GET') =>
      app.fetch(new Request(`http://example.com${path}`, { method }))

    const page = await get('/2025/03/hello?ref=feed')
    expect(page.status).toBe(200)
    expect(await page.text()).toBe('<p>page for /2025/03/hello</p>')
    // The API's lock-down policy would stop the page loading its styles.
    expect(page.headers.get('content-security-policy')).toBeNull()
    expect(seen).toEqual([
      { url: expect.stringContaining('/2025/03/hello?ref=feed'), host: 'example.com' },
    ])

    expect((await get('/')).status).toBe(200)
    expect((await get('/health')).status).toBe(200)
    expect(await (await get('/health')).json()).toEqual({ status: 'ok' })
    // Not GET: not a page.
    expect((await get('/', 'POST')).headers.get('content-type')).toContain('application/json')
  })

  test('an unreachable site is a 502, not a crash', async () => {
    const original = console.error
    console.error = () => {}
    try {
      const renderer = createHttpSiteRenderer('http://127.0.0.1:1')
      const response = await renderer.render(new Request('http://example.com/'))
      expect(response.status).toBe(502)
    } finally {
      console.error = original
    }
  })
})

test('a SITE_URL that points back at the API is caught, not followed forever', async () => {
  const original = console.error
  console.error = () => {}
  let calls = 0
  try {
    // Stands in for the network: every request lands back on the same app.
    let app: ReturnType<typeof createApp> | undefined
    const renderer = createHttpSiteRenderer('http://127.0.0.1:3000', async (input, init) => {
      calls += 1
      return (app as ReturnType<typeof createApp>).fetch(new Request(input, init))
    })
    app = createApp({
      config: parseConfig(testEnv),
      getRuntime: async () => {
        throw new Error('not needed')
      },
      site: renderer,
    })
    const response = await app.fetch(new Request('http://example.com/about'))
    expect(response.status).toBe(508)
    expect(calls).toBe(1)
  } finally {
    console.error = original
  }
})

test('a SITE_URL that isn’t a web address stops startup with a clear message', () => {
  expect(() => createHttpSiteRenderer('localhost:4321')).toThrow(
    'SITE_URL must be an http or https URL',
  )
  expect(() => createHttpSiteRenderer('not a url')).toThrow('SITE_URL must be an http or https URL')
})

test('a request answered before its body is read has the body read to the end', async () => {
  const { Hono } = await import('hono')
  let sent = 0
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent === 8) return controller.close()
      sent += 1
      controller.enqueue(new TextEncoder().encode('0123456789abcdef'))
    },
  })
  const app = new Hono().use('*', drainUnreadBody).post('/refuse', (c) => c.text('no', 401))
  const response = await app.fetch(
    new Request('http://localhost/refuse', {
      method: 'POST',
      body,
      duplex: 'half',
    } as RequestInit),
  )
  expect(response.status).toBe(401)
  // Left unread, the body would stay on the connection, which servers then close.
  expect(sent).toBe(8)
})
