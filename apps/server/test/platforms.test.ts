import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createD1Database } from '@funa-cms/db/adapters/d1'
import { migrateDatabase } from '@funa-cms/db/migrate'
import { removeDir } from '@funa-cms/db/testing'
import { Log, LogLevel, Miniflare } from 'miniflare'
import { ADMIN, testEnv } from './helpers'

const here = (relative: string) => fileURLToPath(new URL(relative, import.meta.url))

const cookieFrom = (response: Response) => response.headers.get('set-cookie')?.split(';')[0] ?? ''

interface UploadedMedia {
  id: string
  url: string
  size: number
  width: number | null
  height: number | null
  variants: { format: string; width: number; height: number; size: number; url: string }[]
}

/** Made with sharp in this process. The servers under test must do their own resizing. */
const testPng = async (width: number, height: number) => {
  const { default: sharp } = await import('sharp')
  const buffer = await sharp({ create: { width, height, channels: 3, background: '#48c' } })
    .png()
    .toBuffer()
  return new Uint8Array(buffer)
}

const jsonPost = (body: unknown, headers: Record<string, string> = {}) => ({
  method: 'POST',
  headers: { 'content-type': 'application/json', ...headers },
  body: JSON.stringify(body),
})

describe('the Bun server, running as its own process', () => {
  let dir: string
  let server: ReturnType<typeof Bun.spawn>
  let baseUrl: string
  let setupToken: string
  let output = ''

  /** Reads the server's stdout until `done` says it has what it needs. */
  async function readUntil(
    stream: ReadableStream<Uint8Array>,
    done: (text: string) => boolean,
  ): Promise<void> {
    const reader = stream.getReader()
    const decoder = new TextDecoder()
    const deadline = Date.now() + 30_000
    while (!done(output)) {
      if (Date.now() > deadline) throw new Error(`Server did not start:\n${output}`)
      const { value, done: ended } = await reader.read()
      if (ended) throw new Error(`Server exited early:\n${output}`)
      output += decoder.decode(value)
    }
    reader.releaseLock()
  }

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'of server '))
    const port = 20_000 + Math.floor(Math.random() * 20_000)
    baseUrl = `http://127.0.0.1:${port}`
    server = Bun.spawn([process.execPath, here('../src/platform/bun.ts')], {
      env: {
        ...process.env,
        AUTH_SECRET: testEnv.AUTH_SECRET,
        BASE_URL: baseUrl,
        PORT: String(port),
        HOST: '127.0.0.1',
        DATABASE_URL: `file:${join(dir, 'site.db')}`,
        MEDIA_DIR: join(dir, 'media'),
        SETUP_TOKEN: '',
        SCHEDULER_INTERVAL_MS: '200',
      },
      stdout: 'pipe',
      stderr: 'inherit',
    })
    await readUntil(server.stdout as ReadableStream<Uint8Array>, (text) =>
      text.includes('Listening on'),
    )
    setupToken = /setup token is:\s+(\S+)/.exec(output)?.[1] ?? ''
  })

  afterAll(async () => {
    server.kill()
    await server.exited
    await removeDir(dir)
  })

  test('a new install migrates itself and prints a one-time setup token', async () => {
    expect(setupToken.length).toBeGreaterThanOrEqual(16)
    const response = await fetch(`${baseUrl}/ready`)
    expect(await response.json()).toEqual({ status: 'ready' })
  })

  test('the full flow works: setup, sign in, then a signed-in request', async () => {
    const refused = await fetch(
      `${baseUrl}/api/setup`,
      jsonPost({ token: 'wrong-token', ...ADMIN }),
    )
    expect(refused.status).toBe(403)

    const created = await fetch(`${baseUrl}/api/setup`, jsonPost({ token: setupToken, ...ADMIN }))
    expect(created.status).toBe(201)

    const signedIn = await fetch(
      `${baseUrl}/api/auth/sign-in/email`,
      jsonPost({ email: ADMIN.email, password: ADMIN.password }),
    )
    expect(signedIn.status).toBe(200)

    const me = await fetch(`${baseUrl}/api/me`, { headers: { cookie: cookieFrom(signedIn) } })
    expect(((await me.json()) as { role: string }).role).toBe('super_admin')
  })

  test('the session records the real client address, not a forged header', async () => {
    const signedIn = await fetch(
      `${baseUrl}/api/auth/sign-in/email`,
      jsonPost(
        { email: ADMIN.email, password: ADMIN.password },
        { 'x-of-client-ip': '6.6.6.6', 'x-forwarded-for': '6.6.6.6' },
      ),
    )
    const sessions = await fetch(`${baseUrl}/api/auth/list-sessions`, {
      headers: { cookie: cookieFrom(signedIn) },
    })
    const list = (await sessions.json()) as { ipAddress: string | null }[]
    expect(list.length).toBeGreaterThan(0)
    for (const session of list) {
      expect(session.ipAddress).not.toBe('6.6.6.6')
      expect(session.ipAddress).toContain('127.0.0.1')
    }
  })

  test('the timer publishes a scheduled post when its time comes', async () => {
    const signedIn = await fetch(
      `${baseUrl}/api/auth/sign-in/email`,
      jsonPost({ email: ADMIN.email, password: ADMIN.password }),
    )
    const cookie = cookieFrom(signedIn)
    const created = await fetch(
      `${baseUrl}/api/posts`,
      jsonPost(
        {
          type: 'post',
          slug: 'on-a-timer',
          title: 'Timed',
          contentAst: { type: 'doc', content: [] },
          status: 'scheduled',
          publishedAt: new Date(Date.now() + 1500).toISOString(),
        },
        { cookie },
      ),
    )
    expect(created.status).toBe(201)
    const { id } = (await created.json()) as { id: string }
    expect((await fetch(`${baseUrl}/api/posts/${id}`)).status).toBe(404)

    const deadline = Date.now() + 15_000
    let status = 404
    while (status !== 200 && Date.now() < deadline) {
      await Bun.sleep(100)
      status = (await fetch(`${baseUrl}/api/posts/${id}`)).status
    }
    expect(status).toBe(200)
  }, 30_000)

  test('uploads are resized with sharp and served from the local disk', async () => {
    const signedIn = await fetch(
      `${baseUrl}/api/auth/sign-in/email`,
      jsonPost({ email: ADMIN.email, password: ADMIN.password }),
    )
    const form = new FormData()
    form.append('file', new File([await testPng(700, 350)], 'Harbour.png'))
    const created = await fetch(`${baseUrl}/api/media`, {
      method: 'POST',
      headers: { cookie: cookieFrom(signedIn) },
      body: form,
    })
    expect(created.status, await created.clone().text()).toBe(201)
    const item = (await created.json()) as UploadedMedia
    expect(output).toContain('Media storage: local')
    expect(item.variants.map((variant) => [variant.format, variant.width])).toEqual([
      ['webp', 320],
      ['avif', 320],
      ['webp', 640],
      ['avif', 640],
      ['webp', 700],
      ['avif', 700],
    ])
    expect(readdirSync(join(dir, 'media'), { recursive: true }).length).toBeGreaterThan(6)

    const served = await fetch(item.url)
    expect(served.status).toBe(200)
    expect(served.headers.get('content-type')).toBe('image/png')
    expect((await served.arrayBuffer()).byteLength).toBe(item.size)
  }, 30_000)

  test('forged IP headers do not reset the sign-in limit', async () => {
    let last = 0
    for (let i = 0; i < 8; i += 1) {
      const response = await fetch(
        `${baseUrl}/api/auth/sign-in/email`,
        jsonPost(
          { email: ADMIN.email, password: 'wrong password here' },
          { 'x-of-client-ip': `9.9.9.${i}`, 'x-forwarded-for': `9.9.9.${i}` },
        ),
      )
      last = response.status
    }
    expect(last).toBe(429)
  })
})

describe('a Bun server with bad configuration', () => {
  test('exits with a message naming the problem, without printing secrets', async () => {
    const child = Bun.spawn([process.execPath, here('../src/platform/bun.ts')], {
      env: { ...process.env, AUTH_SECRET: 'tooshortsecret', BASE_URL: 'http://localhost:3000' },
      stdout: 'pipe',
      stderr: 'pipe',
    })
    const [stderr, exitCode] = await Promise.all([new Response(child.stderr).text(), child.exited])
    expect(exitCode).toBe(1)
    expect(stderr).toContain('AUTH_SECRET')
    expect(stderr).not.toContain('tooshortsecret')
  })
})

describe('the Worker entry, inside real workerd with D1', () => {
  let miniflare: Miniflare
  let workerScript = ''
  let outDir = ''

  const dispatch = (path: string, init?: RequestInit, ip = '203.0.113.7') => {
    const headers = new Headers(init?.headers)
    headers.set('cf-connecting-ip', ip)
    return miniflare.dispatchFetch(`http://localhost:8787${path}`, {
      ...init,
      headers,
    } as never) as unknown as Promise<Response>
  }

  beforeAll(async () => {
    // A bundle built beforehand with `wrangler deploy --dry-run --outdir <dir>`. Lets machines short
    // of memory build and test one after the other, rather than holding both at once.
    // wrangler refuses to bundle without the `[assets]` folder, and the admin test below reads it.
    if (!existsSync(here('../../admin/dist/admin/index.html'))) {
      const admin = Bun.spawn([process.execPath, 'run', 'build'], {
        cwd: here('../../admin'),
        stdout: 'pipe',
        stderr: 'pipe',
      })
      const [errors, exitCode] = await Promise.all([
        new Response(admin.stderr).text(),
        admin.exited,
      ])
      if (exitCode !== 0) throw new Error(`The admin build failed:\n${errors}`)
    }
    const prebuilt = process.env['OF_WORKER_BUNDLE_DIR']
    if (prebuilt) workerScript = readFileSync(join(prebuilt, 'worker.js'), 'utf8')
    else await buildWithWrangler()

    miniflare = new Miniflare({
      // OF_WORKERD_LOG=1 shows workerd's own messages, such as an isolate being stopped.
      ...(process.env['OF_WORKERD_LOG'] ? { log: new Log(LogLevel.DEBUG) } : {}),
      modules: [{ type: 'ESModule', path: 'worker.js', contents: workerScript }],
      compatibilityDate: '2026-01-01',
      compatibilityFlags: ['nodejs_compat'],
      d1Databases: { DB: 'site' },
      r2Buckets: ['MEDIA_BUCKET'],
      images: { binding: 'IMAGES' },
      kvNamespaces: ['CACHE'],
      // As `[assets]` in wrangler.toml configures them.
      assets: {
        directory: here('../../admin/dist'),
        binding: 'ASSETS',
        routerConfig: { invoke_user_worker_ahead_of_assets: true, has_user_worker: true },
        assetConfig: { html_handling: 'none', not_found_handling: 'none' },
      },
      bindings: {
        AUTH_SECRET: testEnv.AUTH_SECRET,
        BASE_URL: 'http://localhost:8787',
        SETUP_TOKEN: testEnv.SETUP_TOKEN,
      },
    })
    const binding = await miniflare.getD1Database('DB')
    await migrateDatabase(createD1Database(binding as unknown as D1Database))
  }, 60_000)

  /** Wrangler's own output, which is exactly what a deployment uploads. */
  async function buildWithWrangler() {
    outDir = mkdtempSync(join(tmpdir(), 'of wrangler '))
    const build = Bun.spawn(
      [process.execPath, 'x', 'wrangler', 'deploy', '--dry-run', '--outdir', outDir],
      {
        cwd: here('..'),
        env: { ...process.env, WRANGLER_SEND_METRICS: 'false' },
        stdout: 'pipe',
        stderr: 'pipe',
      },
    )
    const [output, errors, exitCode] = await Promise.all([
      new Response(build.stdout).text(),
      new Response(build.stderr).text(),
      build.exited,
    ])
    if (exitCode !== 0) throw new Error(`wrangler failed:\n${output}\n${errors}`)
    workerScript = readFileSync(join(outDir, 'worker.js'), 'utf8')
  }

  afterAll(async () => {
    await miniflare?.dispose()
    if (outDir) await removeDir(outDir)
  })

  test('the bundle contains no database driver it cannot use', () => {
    expect(workerScript.length).toBeGreaterThan(0)
    const bundled = workerScript
      .split('\n')
      .filter((line) => line.startsWith('// ') && line.includes('node_modules'))
    // Better-Auth bundles Kysely's SQL dialects, which are only query builders. These are the drivers.
    const drivers = /node_modules[/\\](postgres|@libsql|libsql)[/\\]/
    expect(bundled.filter((line) => drivers.test(line))).toEqual([])
    // sharp is a native module for Bun. The Worker resizes through the Images binding instead.
    const native = /node_modules[/\\](sharp|@img)[/\\]/
    expect(bundled.filter((line) => native.test(line))).toEqual([])
  })

  test('it boots and reaches the database', async () => {
    expect(await (await dispatch('/health')).json()).toEqual({ status: 'ok' })
    expect(await (await dispatch('/ready')).json()).toEqual({ status: 'ready' })
  })

  test('the full flow works: setup, sign in, then a signed-in request', async () => {
    const created = await dispatch('/api/setup', jsonPost({ token: testEnv.SETUP_TOKEN, ...ADMIN }))
    expect(created.status, await created.clone().text()).toBe(201)

    const signedIn = await dispatch(
      '/api/auth/sign-in/email',
      jsonPost({ email: ADMIN.email, password: ADMIN.password }),
    )
    expect(signedIn.status).toBe(200)
    const cookie = cookieFrom(signedIn)

    const me = await dispatch('/api/me', { headers: { cookie } })
    expect(((await me.json()) as { role: string }).role).toBe('super_admin')

    const sessions = await dispatch('/api/auth/list-sessions', { headers: { cookie } })
    const list = (await sessions.json()) as { ipAddress: string | null }[]
    expect(list[0]?.ipAddress).toBe('203.0.113.7')
  }, 30_000)

  test('the save flow works through the real entry, with D1 batches', async () => {
    const signedIn = await dispatch(
      '/api/auth/sign-in/email',
      jsonPost({ email: ADMIN.email, password: ADMIN.password }),
    )
    const cookie = cookieFrom(signedIn)
    const contentAst = {
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'From a Worker' }] }],
    }

    const created = await dispatch(
      '/api/posts',
      jsonPost({ type: 'post', slug: 'worker-post', title: 'Worker', contentAst }, { cookie }),
    )
    expect(created.status, await created.clone().text()).toBe(201)
    const post = (await created.json()) as { id: string; contentHtml: string }
    expect(post.contentHtml).toBe('<p>From a Worker</p>')

    const patch = (version: number, title: string) =>
      dispatch(`/api/posts/${post.id}`, {
        ...jsonPost({ version, title }, { cookie }),
        method: 'PATCH',
      })
    // Publishing and saving hand their events to the Worker's real `waitUntil`.
    expect((await patch(1, 'Edited')).status).toBe(200)
    expect((await patch(1, 'Stale')).status).toBe(409)

    const history = await dispatch(`/api/posts/${post.id}/revisions`, { headers: { cookie } })
    const { items } = (await history.json()) as { items: { version: number }[] }
    expect(items.map((item) => item.version)).toEqual([2, 1])

    const removed = await dispatch(`/api/posts/${post.id}`, {
      method: 'DELETE',
      headers: { cookie },
    })
    expect(removed.status).toBe(204)
  }, 30_000)

  test('a WXR export imports through the real entry, and its old addresses redirect', async () => {
    const signedIn = await dispatch(
      '/api/auth/sign-in/email',
      jsonPost({ email: ADMIN.email, password: ADMIN.password }),
    )
    const cookie = cookieFrom(signedIn)
    const form = new FormData()
    const xml = readFileSync(here('../../../packages/wxr-import/test/fixtures/export.xml'))
    form.append('file', new File([xml], 'export.xml', { type: 'text/xml' }))
    // Files would be fetched from the old site, which doesn't exist.
    form.append('media', 'false')
    // Encoded here, since Miniflare's fetch doesn't take Bun's FormData.
    const encoded = new Response(form)
    const response = await dispatch('/api/import/wxr', {
      method: 'POST',
      headers: { cookie, 'content-type': encoded.headers.get('content-type') ?? '' },
      body: await encoded.arrayBuffer(),
    })
    expect(response.status, await response.clone().text()).toBe(200)
    const events = (await response.text())
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { type: string; report?: { posts: { imported: number } } })
    expect(events.at(-1)?.type).toBe('done')
    expect(events.at(-1)?.report?.posts.imported).toBe(4)

    const old = await dispatch('/?p=21', { redirect: 'manual' })
    expect(old.status).toBe(301)
    expect(old.headers.get('location')).toBe('/2025/03/crossing-the-strait')
  }, 60_000)

  test('guest comments work, recording the address Cloudflare reports', async () => {
    const signedIn = await dispatch(
      '/api/auth/sign-in/email',
      jsonPost({ email: ADMIN.email, password: ADMIN.password }),
    )
    const cookie = cookieFrom(signedIn)
    const created = await dispatch(
      '/api/posts',
      jsonPost(
        {
          type: 'post',
          slug: 'worker-comments',
          title: 'Open',
          contentAst: { type: 'doc', content: [] },
          status: 'published',
          publishedAt: '2020-01-01T00:00:00Z',
        },
        { cookie },
      ),
    )
    const post = (await created.json()) as { id: string }

    const comment = await dispatch(
      '/api/comments',
      jsonPost(
        {
          postId: post.id,
          content: 'From the edge',
          authorName: 'G',
          authorEmail: 'g@example.com',
        },
        // A client trying to forge its address. Cloudflare's header must win.
        { 'x-of-client-ip': '6.6.6.6' },
      ),
      '203.0.113.50',
    )
    expect(comment.status, await comment.clone().text()).toBe(201)

    const queue = await dispatch(`/api/comments?post=${post.id}`, { headers: { cookie } })
    const { items } = (await queue.json()) as { items: { ipAddress: string }[] }
    expect(items[0]?.ipAddress).toBe('203.0.113.50')

    const open = await dispatch(`/api/posts/${post.id}/comments`)
    expect(((await open.json()) as { items: unknown[] }).items).toEqual([])
  }, 30_000)

  test('the Cron Trigger publishes a post that has come due', async () => {
    const signedIn = await dispatch(
      '/api/auth/sign-in/email',
      jsonPost({ email: ADMIN.email, password: ADMIN.password }),
    )
    const cookie = cookieFrom(signedIn)
    const created = await dispatch(
      '/api/posts',
      jsonPost(
        {
          type: 'post',
          slug: 'on-the-cron',
          title: 'Cron',
          contentAst: { type: 'doc', content: [] },
          status: 'scheduled',
          publishedAt: new Date(Date.now() + 60_000).toISOString(),
        },
        { cookie },
      ),
    )
    const { id } = (await created.json()) as { id: string }

    const binding = await miniflare.getD1Database('DB')
    await binding
      .prepare('UPDATE posts SET published_at = ? WHERE id = ?')
      .bind(Date.now() - 1000, id)
      .run()
    expect((await dispatch(`/api/posts/${id}`)).status).toBe(404)

    const worker = await miniflare.getWorker()
    await worker.scheduled({ cron: '* * * * *' })

    expect((await dispatch(`/api/posts/${id}`)).status).toBe(200)
  }, 30_000)

  test('uploads go to R2, are resized by the Images binding, and stream back', async () => {
    const signedIn = await dispatch(
      '/api/auth/sign-in/email',
      jsonPost({ email: ADMIN.email, password: ADMIN.password }),
      '203.0.113.99',
    )
    const cookie = cookieFrom(signedIn)
    const form = new FormData()
    form.append('file', new File([await testPng(700, 350)], 'Harbour.png'))
    form.append('altText', 'A harbour')
    // Encoded here, because Miniflare's fetch doesn't accept Bun's FormData object.
    const encoded = new Request('http://localhost/', { method: 'POST', body: form })
    const created = await dispatch('/api/media', {
      method: 'POST',
      headers: { cookie, 'content-type': encoded.headers.get('content-type') ?? '' },
      body: await encoded.arrayBuffer(),
    })
    expect(created.status, await created.clone().text()).toBe(201)
    const item = (await created.json()) as UploadedMedia
    expect([item.width, item.height]).toEqual([700, 350])
    expect(item.url.startsWith('http://localhost:8787/media/')).toBe(true)
    expect(item.variants.map((variant) => [variant.format, variant.width, variant.height])).toEqual(
      [
        ['webp', 320, 160],
        ['avif', 320, 160],
        ['webp', 640, 320],
        ['avif', 640, 320],
        ['webp', 700, 350],
        ['avif', 700, 350],
      ],
    )

    const bucket = await miniflare.getR2Bucket('MEDIA_BUCKET')
    const listed = await bucket.list()
    expect(listed.objects.length).toBe(7)

    const path = item.url.slice('http://localhost:8787'.length)
    const served = await dispatch(path)
    expect(served.status).toBe(200)
    expect(served.headers.get('content-type')).toBe('image/png')
    expect((await served.arrayBuffer()).byteLength).toBe(item.size)

    const partial = await dispatch(path, { headers: { range: 'bytes=1-3' } })
    expect(partial.status).toBe(206)
    // The PNG signature's "PNG".
    expect(await partial.text()).toBe('PNG')

    const variant = item.variants[1]
    const copy = await dispatch(variant?.url.slice('http://localhost:8787'.length) ?? '')
    expect(copy.headers.get('content-type')).toBe('image/avif')
    expect((await copy.arrayBuffer()).byteLength).toBe(variant?.size ?? -1)

    const removed = await dispatch(`/api/media/${item.id}`, {
      method: 'DELETE',
      headers: { cookie },
    })
    expect(removed.status).toBe(204)
    expect((await bucket.list()).objects.length).toBe(0)
    expect((await dispatch(path)).status).toBe(404)
  }, 60_000)

  test('public reads are cached in KV and cleared by an edit', async () => {
    const signedIn = await dispatch(
      '/api/auth/sign-in/email',
      jsonPost({ email: ADMIN.email, password: ADMIN.password }),
      '203.0.113.98',
    )
    const cookie = cookieFrom(signedIn)
    const created = await dispatch(
      '/api/posts',
      jsonPost(
        {
          type: 'post',
          slug: 'cached-at-the-edge',
          title: 'Before',
          contentAst: { type: 'doc', content: [] },
          status: 'published',
          publishedAt: '2020-01-01T00:00:00Z',
        },
        { cookie },
      ),
    )
    const post = (await created.json()) as { id: string; version: number }
    const read = async () => {
      const response = await dispatch(`/api/posts/${post.id}`)
      return {
        cache: response.headers.get('x-cache'),
        title: ((await response.json()) as { title: string }).title,
      }
    }

    expect(await read()).toEqual({ cache: 'miss', title: 'Before' })
    // The write to KV runs after the response, through waitUntil.
    const kv = await miniflare.getKVNamespace('CACHE')
    const deadline = Date.now() + 5000
    while ((await kv.list()).keys.length === 0 && Date.now() < deadline) await Bun.sleep(20)
    expect((await kv.list()).keys.length).toBeGreaterThan(0)
    expect(await read()).toEqual({ cache: 'hit', title: 'Before' })

    const edited = await dispatch(`/api/posts/${post.id}`, {
      ...jsonPost({ version: post.version, title: 'After' }, { cookie }),
      method: 'PATCH',
    })
    expect(edited.status).toBe(200)
    expect(await read()).toEqual({ cache: 'miss', title: 'After' })
  }, 30_000)

  test('the admin is served from static assets, with its own security policy', async () => {
    const page = await dispatch('/admin/')
    expect(page.status).toBe(200)
    const html = await page.text()
    expect(html).toContain('<div id="root"></div>')
    expect(page.headers.get('content-security-policy')).toContain("script-src 'self'")

    const deepLink = await dispatch('/admin/posts/anything')
    expect(await deepLink.text()).toBe(html)

    const script = /src="(\/admin\/assets\/[^"]+\.js)"/.exec(html)?.[1] ?? ''
    expect(script).not.toBe('')
    const bundle = await dispatch(script)
    expect(bundle.status).toBe(200)
    expect(bundle.headers.get('cache-control')).toContain('immutable')
    await bundle.arrayBuffer()

    expect((await dispatch('/admin/assets/missing-0000.js')).status).toBe(404)
    // The API still answers ahead of the assets.
    expect((await dispatch('/health')).status).toBe(200)
  }, 30_000)

  test('sign-in limits count by the address Cloudflare reports', async () => {
    const attempt = (ip: string) =>
      dispatch(
        '/api/auth/sign-in/email',
        jsonPost({ email: ADMIN.email, password: 'wrong password here' }),
        ip,
      )
    let last: Response | undefined
    for (let i = 0; i < 7; i += 1) last = await attempt('198.51.100.1')
    expect(last?.status).toBe(429)
    expect((await attempt('198.51.100.2')).status).toBe(401)
  }, 30_000)
})

describe('wrangler configuration', () => {
  const toml = readFileSync(here('../wrangler.toml'), 'utf8')

  test('points at the SQLite migrations, which all exist', () => {
    const relative = /migrations_dir = "(.+)"/.exec(toml)?.[1] ?? ''
    const files = readdirSync(resolve(here('..'), relative))
    expect(files.filter((file) => file.endsWith('.sql')).length).toBeGreaterThanOrEqual(2)
  })

  test('enables nodejs_compat, which the Worker cannot start without', () => {
    expect(toml).toContain('nodejs_compat')
  })
})
