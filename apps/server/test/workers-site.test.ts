import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createD1Database } from '@funa-cms/db/adapters/d1'
import { migrateDatabase } from '@funa-cms/db/migrate'
import { removeDir } from '@funa-cms/db/testing'
import { Miniflare } from 'miniflare'
import { ADMIN, SETUP_TOKEN, testEnv } from './helpers'

const here = (relative: string) => fileURLToPath(new URL(relative, import.meta.url))
const siteDir = here('../../site')

/** Runs a build step, failing the suite with its output if it fails. */
async function run(command: string[], cwd: string, env: Record<string, string> = {}) {
  const child = Bun.spawn(command, {
    cwd,
    env: { ...process.env, ...env },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [output, errors, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])
  if (exitCode !== 0) throw new Error(`${command.join(' ')} failed:\n${output}\n${errors}`)
}

/**
 * The whole site on Workers: the API Worker, which readers reach, passes pages to the website Worker
 * through its SITE binding, and the website asks the API for each page through its API binding, as
 * the two wrangler configs set them up. Both run in one workerd, with D1.
 */
describe('the website on Workers, beside the API Worker', () => {
  let miniflare: Miniflare
  let outDir = ''
  let cookie = ''

  const dispatch = (path: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers)
    headers.set('cf-connecting-ip', '203.0.113.9')
    return miniflare.dispatchFetch(`http://localhost:8787${path}`, {
      ...init,
      headers,
      redirect: 'manual',
    } as never) as unknown as Promise<Response>
  }
  const json = (path: string, body: unknown, extra: Record<string, string> = {}) =>
    dispatch(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...extra },
      body: JSON.stringify(body),
    })

  beforeAll(async () => {
    // wrangler won't bundle the API Worker without its `[assets]` folder, the admin's build.
    if (!existsSync(here('../../admin/dist/admin/index.html'))) {
      await run([process.execPath, 'run', 'build'], here('../../admin'))
    }
    // One build at a time, to keep memory down.
    outDir = mkdtempSync(join(tmpdir(), 'of api worker '))
    await run(
      [process.execPath, 'x', 'wrangler', 'deploy', '--dry-run', '--outdir', outDir],
      here('..'),
      { WRANGLER_SEND_METRICS: 'false' },
    )
    await run([process.execPath, 'run', 'build:worker'], siteDir, { ASTRO_TELEMETRY_DISABLED: '1' })

    miniflare = new Miniflare({
      workers: [
        {
          // The names the service bindings refer to, as in the two wrangler configs.
          name: 'funa-cms',
          modules: [
            {
              type: 'ESModule',
              path: 'worker.js',
              contents: readFileSync(join(outDir, 'worker.js'), 'utf8'),
            },
          ],
          compatibilityDate: '2026-01-01',
          compatibilityFlags: ['nodejs_compat'],
          d1Databases: { DB: 'site' },
          r2Buckets: ['MEDIA_BUCKET'],
          // No admin `[assets]` here. In one Miniflare, two Workers with assets each break the
          // second one's static files (every combination tried answered 500), though on Cloudflare
          // each Worker has its own. platforms.test.ts covers the admin's assets on their own.
          serviceBindings: { SITE: 'funa-cms-site' },
          bindings: {
            AUTH_SECRET: testEnv.AUTH_SECRET,
            BASE_URL: 'http://localhost:8787',
            SETUP_TOKEN,
          },
        },
        {
          name: 'funa-cms-site',
          modules: true,
          modulesRoot: join(siteDir, 'dist-worker', 'server'),
          scriptPath: join(siteDir, 'dist-worker', 'server', 'entry.mjs'),
          compatibilityDate: '2026-01-01',
          compatibilityFlags: ['nodejs_compat'],
          assets: {
            directory: join(siteDir, 'dist-worker', 'client'),
            binding: 'ASSETS',
            routerConfig: { has_user_worker: true },
          },
          serviceBindings: { API: 'funa-cms' },
        },
      ],
    })
    const binding = await miniflare.getD1Database('DB', 'funa-cms')
    await migrateDatabase(createD1Database(binding as unknown as D1Database))

    expect((await json('/api/setup', { token: SETUP_TOKEN, ...ADMIN })).status).toBe(201)
    const signedIn = await json('/api/auth/sign-in/email', {
      email: ADMIN.email,
      password: ADMIN.password,
    })
    cookie = signedIn.headers.get('set-cookie')?.split(';')[0] ?? ''
    const created = await json(
      '/api/posts',
      {
        type: 'post',
        slug: 'on-workers',
        title: 'On Workers',
        contentAst: {
          type: 'doc',
          content: [
            { type: 'paragraph', content: [{ type: 'text', text: 'Served from the edge.' }] },
          ],
        },
        status: 'published',
        publishedAt: '2026-05-01T10:00:00Z',
      },
      { cookie },
    )
    expect(created.status).toBe(201)
  }, 300_000)

  afterAll(async () => {
    await miniflare?.dispose()
    if (outDir) await removeDir(outDir)
  })

  test('a post is rendered by the website Worker, from data the API Worker sends it', async () => {
    const response = await dispatch('/2026/05/on-workers')
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8')
    const html = await response.text()
    expect(html).toContain('<title>On Workers – My Site</title>')
    expect(html).toContain('<p>Served from the edge.</p>')
    expect(html).toContain('<link rel="canonical" href="http://localhost:8787/2026/05/on-workers">')
    expect(html).toContain('action="/api/comments/form"')
  })

  test('the home page lists it, and its stylesheet and script come from the website’s assets', async () => {
    const html = await (await dispatch('/')).text()
    expect(html).toContain('<a href="/2026/05/on-workers">On Workers</a>')
    const css = /<link rel="stylesheet" href="([^"]+)"/.exec(html)?.[1] ?? ''
    const styles = await dispatch(css)
    expect({ css, status: styles.status }).toEqual({ css, status: 200 })
    expect(styles.headers.get('content-type')).toContain('text/css')
    await styles.arrayBuffer()
    const post = await (await dispatch('/2026/05/on-workers')).text()
    const script = /<script type="module" src="([^"]+)"/.exec(post)?.[1] ?? ''
    const scriptResponse = await dispatch(script)
    expect({ script, status: scriptResponse.status }).toEqual({ script, status: 200 })
    await scriptResponse.arrayBuffer()
  })

  test('other spellings redirect, missing pages are the theme’s 404', async () => {
    const redirect = await dispatch('/2026/04/on-workers?ref=x')
    expect(redirect.status).toBe(301)
    expect(redirect.headers.get('location')).toBe('/2026/05/on-workers?ref=x')
    await redirect.arrayBuffer()
    const missing = await dispatch('/no/such/page')
    expect(missing.status).toBe(404)
    expect(await missing.text()).toContain('<h1>Page not found</h1>')
  })

  test('the admin can list the website Worker’s themes through the API Worker', async () => {
    const response = await dispatch('/funa-cms-themes.json')
    expect(response.status).toBe(200)
    const { themes } = (await response.json()) as { themes: { slug: string }[] }
    // Every theme the website ships with, the default first.
    expect(themes.map((theme) => theme.slug)).toEqual([
      'default',
      'harbor',
      'folio',
      'gazette',
      'dhivehi',
      'store',
      'agency',
    ])
  })
  test('the API, admin, feed and sitemap are still answered by the API Worker', async () => {
    const feed = await dispatch('/feed')
    expect(feed.headers.get('content-type')).toBe('application/rss+xml; charset=utf-8')
    expect(await feed.text()).toContain('<title>On Workers</title>')
    const sitemap = await dispatch('/sitemap.xml?part=posts&type=post&page=1')
    expect(await sitemap.text()).toContain('<loc>http://localhost:8787/2026/05/on-workers</loc>')
    const api = await dispatch('/api/site/page?path=%2F')
    expect(api.headers.get('content-type')).toContain('application/json')
    await api.arrayBuffer()
    // Answered by the API Worker, not passed to the website: without its assets, it says so.
    const admin = await dispatch('/admin/')
    expect(admin.status).toBe(503)
    expect(await admin.text()).toContain('The admin has not been built')
  })

  test('a comment posted through the form comes back to the post', async () => {
    const page = (await (
      await dispatch('/api/posts?type=post', { headers: { cookie } })
    ).json()) as {
      items: { id: string; slug: string }[]
    }
    const postId = page.items.find((item) => item.slug === 'on-workers')?.id ?? ''
    const response = await dispatch('/api/comments/form', {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        origin: 'http://localhost:8787',
        cookie,
      },
      body: new URLSearchParams({ postId, content: 'Hello from the edge' }).toString(),
    })
    expect(response.status).toBe(303)
    const location = response.headers.get('location') ?? ''
    expect(location).toMatch(/^\/2026\/05\/on-workers\?comment=approved#comment-/)
    await response.arrayBuffer()
    const html = await (await dispatch('/2026/05/on-workers')).text()
    expect(html).toContain('Hello from the edge')
  })
})
