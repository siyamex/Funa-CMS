import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { definePlugin, type PluginCheck, SDK_API_VERSION } from '@funa-cms/core-sdk'
import type { Role } from '@funa-cms/shared'
import { createPluginUploadStore } from '../src/plugin-uploads/store'
import { readZip, ZipError } from '../src/plugin-uploads/zip'
import { ADMIN, startTestServer, type TestServer } from './helpers'
import { makeZip, pluginZip } from './zip'

const limits = { files: 50, unpackedBytes: 1024 * 1024, pathLength: 200 }

describe('reading a zip', () => {
  test('stored and deflated files, with a folder taken as given', async () => {
    const zip = await makeZip([
      { name: 'a.txt', data: 'plain' },
      { name: 'dir/b.txt', data: 'squashed '.repeat(50), deflate: true },
      { name: 'dir/', data: '' },
    ])
    const files = await readZip(zip, limits)
    expect([...files.keys()]).toEqual(['a.txt', 'dir/b.txt'])
    expect(new TextDecoder().decode(files.get('dir/b.txt'))).toBe('squashed '.repeat(50))
  })

  test('refuses what could escape, hide, or overflow', async () => {
    const refusals: [string, Promise<Uint8Array<ArrayBuffer>>][] = [
      ['isn’t a zip', Promise.resolve(new TextEncoder().encode('hello'))],
      ['isn’t a path', makeZip([{ name: '../evil.js', data: 'x' }])],
      ['isn’t a path', makeZip([{ name: '/etc/passwd', data: 'x' }])],
      ['isn’t a path', makeZip([{ name: 'a\\b.js', data: 'x' }])],
      ['encrypted', makeZip([{ name: 'a.js', data: 'x', flags: 1 }])],
      ['is a link', makeZip([{ name: 'a.js', data: '/etc/passwd', link: true }])],
      ['damaged', makeZip([{ name: 'a.js', data: 'x', crc: 1234 }])],
      // Says it's small, unpacks large: stopped while unpacking.
      [
        'larger than the zip says',
        makeZip([{ name: 'a.js', data: 'x'.repeat(5000), deflate: true, size: 10 }]),
      ],
      ['more than 1 MB', makeZip([{ name: 'a.js', data: 'x', size: 2 * 1024 * 1024 }])],
      [
        'twice',
        makeZip([
          { name: 'a.js', data: 'x' },
          { name: 'a.js', data: 'y' },
        ]),
      ],
    ]
    for (const [reason, zip] of refusals) {
      const error = await readZip(await zip, limits).catch((caught: unknown) => caught)
      expect(error).toBeInstanceOf(ZipError)
      expect((error as Error).message).toContain(reason)
    }
    const many = makeZip(
      Array.from({ length: 51 }, (_, index) => ({ name: `f${index}.js`, data: 'x' })),
    )
    await expect(readZip(await many, limits)).rejects.toThrow('more than 50 files')
  })
})

const manifest = (changes: Record<string, unknown> = {}) => ({
  slug: 'hello-upload',
  name: 'Hello upload',
  version: '1.0.0',
  author: 'Ada',
  apiVersion: SDK_API_VERSION,
  server: 'server.js',
  requires: { hooks: ['seo:metaTags'] },
  ...changes,
})

/** Server code needing nothing but itself: a plugin adding a meta tag to every page. */
const code = (version = '1.0.0', slug = 'hello-upload') => `
export default {
  slug: ${JSON.stringify(slug)},
  name: 'Hello upload',
  version: ${JSON.stringify(version)},
  apiVersion: ${SDK_API_VERSION},
  setup({ hooks }) {
    hooks.addFilter('seo:metaTags', (tags) => [...tags, { kind: 'meta', attribute: 'name', key: 'x-hello', content: ${JSON.stringify(version)} }])
  },
}
`

describe('uploaded plugins', () => {
  let server: TestServer
  let readOnly: TestServer
  const dir = mkdtempSync(join(tmpdir(), 'of plugin uploads '))
  const readOnlyDir = mkdtempSync(join(tmpdir(), 'of plugin uploads off '))
  const cookies = {} as Record<Role, string>
  const kept = definePlugin({
    slug: 'kept',
    name: 'Kept',
    version: '2.0.0',
    apiVersion: SDK_API_VERSION,
    setup() {},
  })

  beforeAll(async () => {
    server = await startTestServer(
      'libsql',
      {},
      {
        installedPlugins: [kept],
        pluginUploads: createPluginUploadStore({ root: dir, installsAllowed: true }),
        reloadable: true,
      },
    )
    await server.setUp()
    cookies.super_admin = await server.signIn(ADMIN.email, ADMIN.password)
    cookies.editor = (await server.userWithRole('editor')).cookie
    readOnly = await startTestServer(
      'libsql',
      {},
      { pluginUploads: createPluginUploadStore({ root: readOnlyDir, installsAllowed: false }) },
    )
    await readOnly.setUp()
  }, 60_000)

  afterAll(async () => {
    await server.stop()
    await readOnly.stop()
    rmSync(dir, { recursive: true, force: true })
    rmSync(readOnlyDir, { recursive: true, force: true })
  })

  const send = (target: TestServer, path: string, zip: Uint8Array<ArrayBuffer>, cookie: string) => {
    const form = new FormData()
    form.append('file', new File([zip], 'plugin.zip', { type: 'application/zip' }))
    return target.request(path, { method: 'POST', headers: { cookie }, body: form })
  }
  const check = async (zip: Uint8Array<ArrayBuffer>) => {
    const response = await send(server, '/api/plugins/check', zip, cookies.super_admin)
    expect(response.status).toBe(200)
    return (await response.json()) as {
      checks: PluginCheck[]
      fits: boolean
      installable: boolean
      installNote: string | null
    }
  }
  const failures = (report: { checks: PluginCheck[] }) =>
    report.checks.filter((each) => each.status === 'fail').map((each) => each.title)

  test('only those who manage plugins and may write code can upload', async () => {
    const zip = await pluginZip(manifest(), code())
    expect((await send(server, '/api/plugins/check', zip, cookies.editor)).status).toBe(403)
    expect((await send(server, '/api/plugins/check', zip, '')).status).toBe(401)
  })

  test('a plugin that fits says so, and can be installed', async () => {
    const report = await check(await pluginZip(manifest(), code(), [], 'hello-upload/'))
    expect(failures(report)).toEqual([])
    expect(report.fits).toBe(true)
    expect(report.installable).toBe(true)
    expect(report.checks.map((each) => each.title)).toEqual([
      'funa-plugin.json',
      'Plugin API',
      'Where it runs',
      'Server code',
      'Hooks',
      'Its slug',
    ])
  })

  test('what’s wrong is said, with what to change', async () => {
    const missing = await check(await makeZip([{ name: 'server.js', data: code() }]))
    expect(failures(missing)).toEqual(['No funa-plugin.json'])
    expect(missing.checks[0]?.fix).toContain('Add a funa-plugin.json')

    const broken = await check(await pluginZip('{ "slug": ', code()))
    expect(failures(broken)).toEqual(['funa-plugin.json isn’t valid JSON'])

    const fields = await check(
      await pluginZip(manifest({ slug: 'Bad Slug', version: 'one', colour: 'red' }), code()),
    )
    expect(failures(fields).length).toBeGreaterThanOrEqual(3)
    expect(fields.checks.find((each) => each.title.includes('slug'))?.fix).toContain('lower case')

    const old = await check(await pluginZip(manifest({ apiVersion: SDK_API_VERSION + 5 }), code()))
    expect(old.checks.find((each) => each.title === 'Plugin API')?.fix).toContain('Update Funa CMS')

    const workersOnly = await check(
      await pluginZip(manifest({ requires: { platforms: ['workers'] } }), code()),
    )
    expect(failures(workersOnly)).toEqual(['Where it runs'])

    const imports = await check(
      await pluginZip(manifest(), `import _ from 'lodash'\nimport './helper.js'\n${code()}`),
    )
    const modules = imports.checks.find((each) => each.title === 'Modules it imports')
    expect(modules?.detail).toContain('“lodash”')
    expect(modules?.detail).toContain('“./helper.js”')
    expect(modules?.fix).toContain('bun build')

    const noDefault = await check(await pluginZip(manifest(), 'export const plugin = {}'))
    expect(failures(noDefault)).toEqual(['What it exports'])

    const hooks = await check(
      await pluginZip(
        manifest({ requires: { hooks: ['post:onTeleport', 'shop:onOrder'] } }),
        code(),
      ),
    )
    expect(failures(hooks)).toEqual(['Hooks'])
    expect(hooks.checks.find((each) => each.title === 'Hooks from other plugins')?.status).toBe(
      'warn',
    )

    const needs = await check(
      await pluginZip(manifest({ requires: { plugins: ['kept', 'shop-core'] } }), code()),
    )
    expect(failures(needs)).toEqual(['Needs “shop-core”'])
    expect(needs.checks.find((each) => each.title === 'Needs Kept')?.status).toBe('warn')

    const clash = await check(await pluginZip(manifest({ slug: 'kept' }), code('1.0.0', 'kept')))
    expect(failures(clash)).toEqual(['Its slug'])
  })

  test('where installing is off, the check still works and says how to allow it', async () => {
    const zip = await pluginZip(manifest(), code())
    const response = await send(
      readOnly,
      '/api/plugins/check',
      zip,
      await readOnly.signIn(ADMIN.email, ADMIN.password),
    )
    const report = (await response.json()) as {
      fits: boolean
      installable: boolean
      installNote: string
    }
    expect(report).toMatchObject({ fits: true, installable: false })
    expect(report.installNote).toContain('PLUGIN_UPLOADS=true')
    const install = await send(
      readOnly,
      '/api/plugins/install',
      zip,
      await readOnly.signIn(ADMIN.email, ADMIN.password),
    )
    expect(install.status).toBe(422)
  })

  test('installed, it loads, runs when turned on, updates, and is removed', async () => {
    const installed = await send(
      server,
      '/api/plugins/install',
      await pluginZip(manifest(), code()),
      cookies.super_admin,
    )
    expect(installed.status).toBe(201)

    const list = async () =>
      (
        (await (
          await server.request('/api/plugins', { headers: { cookie: cookies.super_admin } })
        ).json()) as { items: { slug: string; version: string; source: string; state: string }[] }
      ).items
    expect(await list()).toContainEqual(
      expect.objectContaining({ slug: 'hello-upload', source: 'upload', version: '1.0.0' }),
    )
    expect(await list()).toContainEqual(expect.objectContaining({ slug: 'kept', source: 'code' }))

    // Turned on, its code runs on every page.
    const on = await server.request('/api/settings/plugins.active', {
      method: 'PUT',
      headers: { cookie: cookies.super_admin, 'content-type': 'application/json' },
      body: JSON.stringify({ value: [{ slug: 'hello-upload', options: {} }] }),
    })
    expect(on.status).toBe(200)
    const tags = async () =>
      (
        (await (await server.request('/api/site/page?path=%2F')).json()) as {
          head: { key?: string; content?: string }[]
        }
      ).head.find((tag) => tag.key === 'x-hello')?.content
    expect(await tags()).toBe('1.0.0')

    // A newer version replaces it, and runs in its place.
    const update = await check(await pluginZip(manifest({ version: '1.1.0' }), code('1.1.0')))
    expect(update.checks.find((each) => each.title === 'Already uploaded')?.detail).toContain(
      'replaces Hello upload 1.0.0 with 1.1.0',
    )
    expect(
      (
        await send(
          server,
          '/api/plugins/install',
          await pluginZip(manifest({ version: '1.1.0' }), code('1.1.0')),
          cookies.super_admin,
        )
      ).status,
    ).toBe(201)
    expect(await tags()).toBe('1.1.0')

    // Code that doesn't match its manifest is never put in use, and the old version stays.
    const mismatch = await send(
      server,
      '/api/plugins/install',
      await pluginZip(manifest({ version: '1.2.0' }), code('9.9.9')),
      cookies.super_admin,
    )
    expect(mismatch.status).toBe(422)
    const body = (await mismatch.json()) as { report: { checks: PluginCheck[] } }
    expect(body.report.checks.at(-1)?.detail).toContain('differs from funa-plugin.json')
    expect(await tags()).toBe('1.1.0')

    // Removed: turned off, and gone.
    const removed = await server.request('/api/plugins/uploaded/hello-upload', {
      method: 'DELETE',
      headers: { cookie: cookies.super_admin },
    })
    expect(removed.status).toBe(204)
    expect((await list()).some((each) => each.slug === 'hello-upload')).toBe(false)
    expect(await tags()).toBeUndefined()
    const again = await server.request('/api/plugins/uploaded/hello-upload', {
      method: 'DELETE',
      headers: { cookie: cookies.super_admin },
    })
    expect(again.status).toBe(404)
  })
})
