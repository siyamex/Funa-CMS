import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { removeDir } from '@funa-cms/db/testing'
import { createApp } from '../src/app'
import { parseConfig } from '../src/config'
import { createDirectoryAssets, hasAdminBuild } from '../src/platform/admin-assets'
import type { Runtime } from '../src/runtime'
import { testEnv } from './helpers'

const INDEX =
  '<!doctype html><title>Admin</title><script type="module" src="/admin/assets/app-1a2b.js"></script>'

describe('serving the built admin', () => {
  let dir: string
  let outside: string

  // The admin route never touches the runtime, so none is built.
  const noRuntime = async (): Promise<Runtime> => {
    throw new Error('The admin route should not need the runtime')
  }
  const config = parseConfig({ ...testEnv, MEDIA_PUBLIC_URL: 'https://cdn.example.com/uploads' })

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'of admin build '))
    mkdirSync(join(dir, 'assets'))
    writeFileSync(join(dir, 'index.html'), INDEX)
    writeFileSync(join(dir, 'assets', 'app-1a2b.js'), 'console.log("admin")')
    writeFileSync(join(dir, '.env'), 'SECRET=1')
    // A file beside the build, which no path may reach.
    outside = mkdtempSync(join(tmpdir(), 'of outside '))
    writeFileSync(join(outside, 'secret.txt'), 'top secret')
  })

  afterAll(async () => {
    await removeDir(dir)
    await removeDir(outside)
  })

  const app = () =>
    createApp({ config, getRuntime: noRuntime, adminAssets: createDirectoryAssets(dir) })
  const get = (path: string) => app().fetch(new Request(`http://localhost:3000${path}`))

  test('the bare path redirects to the trailing slash', async () => {
    const response = await get('/admin')
    expect(response.status).toBe(301)
    expect(response.headers.get('location')).toBe('/admin/')
  })

  test('the page is served with a policy that only allows this origin’s scripts', async () => {
    const response = await get('/admin/')
    expect(response.status).toBe(200)
    expect(await response.text()).toBe(INDEX)
    expect(response.headers.get('content-type')).toContain('text/html')
    expect(response.headers.get('cache-control')).toBe('no-cache')
    const policy = response.headers.get('content-security-policy') ?? ''
    expect(policy).toContain("script-src 'self'")
    expect(policy).toContain("frame-ancestors 'none'")
    expect(policy).toContain("connect-src 'self'")
    // Only the site itself, for the Theme page's live preview, and the players the page builder shows:
    // videos and maps.
    expect(policy).toContain(
      "frame-src 'self' https://www.youtube-nocookie.com https://player.vimeo.com https://www.openstreetmap.org",
    )
    // Images can come from the CDN that serves uploads.
    expect(policy).toContain('https://cdn.example.com')
    expect(response.headers.get('x-frame-options')).toBe('DENY')
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
  })

  test('deep links get the page, so the app’s router can take over', async () => {
    for (const path of [
      '/admin/posts',
      '/admin/posts/01JC3Z8Y9K4M5N6P7Q8R9S0T1V',
      '/admin/sign-in',
    ]) {
      const response = await get(path)
      expect({ path, status: response.status }).toEqual({ path, status: 200 })
      expect(await response.text()).toBe(INDEX)
    }
  })

  test('hashed bundles are cached for a year', async () => {
    const response = await get('/admin/assets/app-1a2b.js')
    expect(response.status).toBe(200)
    expect(await response.text()).toBe('console.log("admin")')
    expect(response.headers.get('content-type')).toContain('javascript')
    expect(response.headers.get('cache-control')).toContain('immutable')
  })

  test('a missing file is a 404, not the page', async () => {
    expect((await get('/admin/assets/missing-9z.js')).status).toBe(404)
    expect((await get('/admin/favicon.ico')).status).toBe(404)
  })

  test('nothing outside the build, and no hidden file, can be reached', async () => {
    const name = outside.split(/[\\/]/).pop() ?? ''
    for (const path of [
      '/admin/.env',
      `/admin/..%2F${encodeURIComponent(name)}%2Fsecret.txt`,
      `/admin/../${name}/secret.txt`,
      '/admin/%2e%2e/%2e%2e/package.json',
      '/admin/assets/..%5C..%5Cpackage.json',
      '/admin/%E0%A4%A',
    ]) {
      const response = await get(path)
      const body = await response.text()
      expect({ path, leaked: body.includes('top secret') || body.includes('SECRET=') }).toEqual({
        path,
        leaked: false,
      })
      expect({ path, ok: response.status === 404 || body === INDEX }).toEqual({ path, ok: true })
    }
  })

  test('without a build, the server says how to make one', async () => {
    const unbuilt = createApp({ config, getRuntime: noRuntime, adminAssets: null })
    const response = await unbuilt.fetch(new Request('http://localhost:3000/admin/'))
    expect(response.status).toBe(503)
    expect(await response.text()).toContain('bun run --filter @funa-cms/admin build')
    expect(await hasAdminBuild(dir)).toBe(true)
    expect(await hasAdminBuild(outside)).toBe(false)
  })
})
