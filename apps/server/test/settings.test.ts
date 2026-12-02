import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { definePlugin } from '@funa-cms/core-sdk'
import { commonQueries } from '@funa-cms/db/common'
import { engineNames, startEngine } from '@funa-cms/db/testing'
import { parseSetting, type Role, settingsDefaults } from '@funa-cms/shared'
import { eq } from 'drizzle-orm'
import { createApp } from '../src/app'
import { withClientIp } from '../src/client-ip'
import { parseConfig } from '../src/config'
import { createLocalStorage } from '../src/media/storage-local'
import { createRuntime, createRuntimeHolder, type Runtime } from '../src/runtime'
import { ADMIN, SETUP_TOKEN, startTestServer, type TestServer, testEnv } from './helpers'

type Json = Record<string, unknown>

const errorCode = async (response: Response) =>
  ((await response.json()) as { error: { code: string } }).error.code

async function eventually(check: () => boolean, timeoutMs = 3000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!check()) {
    if (Date.now() > deadline) throw new Error('Condition was not met in time')
    await Bun.sleep(5)
  }
}

describe.each(engineNames)('%s', (name) => {
  let server: TestServer
  const users = {} as Record<Role, { id: string; cookie: string }>

  const send = (method: string, path: string, role: Role | 'anon', body?: unknown) =>
    server.request(path, {
      method,
      headers: {
        ...(role === 'anon' ? {} : { cookie: users[role].cookie }),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })

  const put = (key: string, value: unknown, role: Role = 'super_admin') =>
    send('PUT', `/api/settings/${key}`, role, { value })

  const general = () => ({ ...settingsDefaults['site.general'], url: 'https://example.com' })

  // Fonts are files in the library, so this server can keep uploads.
  const uploads = mkdtempSync(join(tmpdir(), 'of settings '))

  beforeAll(async () => {
    server = await startTestServer(
      name,
      {},
      { media: { storage: createLocalStorage(uploads), images: null } },
    )
    await server.setUp()
    for (const role of ['super_admin', 'editor', 'author', 'contributor', 'subscriber'] as const) {
      users[role] = await server.userWithRole(role)
    }
  }, 60_000)

  afterAll(async () => {
    await server.stop()
    rmSync(uploads, { recursive: true, force: true })
  })

  describe('access', () => {
    test.each(['editor', 'author', 'contributor', 'subscriber'] as const)(
      '%s can’t read or change settings',
      async (role) => {
        expect((await send('GET', '/api/settings', role)).status).toBe(403)
        expect((await send('GET', '/api/settings/site.general', role)).status).toBe(403)
        expect((await put('site.general', general(), role)).status).toBe(403)
      },
    )

    test('anonymous visitors get 401', async () => {
      expect((await send('GET', '/api/settings', 'anon')).status).toBe(401)
      const response = await send('PUT', '/api/settings/site.general', 'anon', { value: general() })
      expect(response.status).toBe(401)
    })

    test('a super admin can read them all, without internal bookkeeping', async () => {
      const { db, schema } = commonQueries(server.handle)
      await db
        .insert(schema.settings)
        .values({ key: 'system.internal', value: { secret: true } })
        .onConflictDoNothing()

      const response = await send('GET', '/api/settings', 'super_admin')
      const { values } = (await response.json()) as { values: Json }
      expect(values).toHaveProperty(['site.general'])
      expect(values).toHaveProperty(['plugins.active'])
      expect(values).not.toHaveProperty(['system.internal'])

      expect((await send('GET', '/api/settings/system.internal', 'super_admin')).status).toBe(404)
      expect((await put('system.internal', { secret: false })).status).toBe(404)
    })
  })

  describe('updating', () => {
    test('saves a valid value, and reads it back', async () => {
      const value = { ...general(), title: 'مدونتي', direction: 'rtl' }
      expect((await put('site.general', value)).status).toBe(200)
      const read = await send('GET', '/api/settings/site.general', 'super_admin')
      expect(((await read.json()) as { value: unknown }).value).toEqual(value)
      await put('site.general', general())
    })

    test.each<[string, string, unknown]>([
      ['a blank site title', 'site.general', { title: '' }],
      ['a dangerous site URL', 'site.general', { url: 'javascript:alert(1)' }],
      ['an unknown field', 'site.general', { surprise: true }],
      ['the wrong type', 'theme.active', 'not an object'],
    ])('refuses %s, and keeps what was there', async (_label, key, change) => {
      const before = await (await send('GET', `/api/settings/${key}`, 'super_admin')).text()
      const value =
        typeof change === 'object' && key === 'site.general' ? { ...general(), ...change } : change
      const response = await put(key, value)
      expect(response.status).toBe(400)
      expect(await (await send('GET', `/api/settings/${key}`, 'super_admin')).text()).toBe(before)
    })

    test('a menu can’t link to javascript:', async () => {
      const item = {
        id: 'a',
        label: 'A',
        target: { kind: 'url', url: 'javascript:alert(1)' },
        openInNewTab: false,
        children: [],
      }
      expect((await put('nav.menus', { primary: [item] })).status).toBe(400)
    })

    test('absurdly nested values get a clean error, not a crash', async () => {
      let deep: unknown = 1
      for (let i = 0; i < 5000; i += 1) deep = { children: [deep] }
      const response = await put('nav.menus', { primary: [deep] })
      expect(response.status).toBe(400)
      expect(await errorCode(response)).toBe('setting_too_deep')
    })

    test('unknown keys are refused, so typos can’t create settings', async () => {
      expect((await put('site.generall', {})).status).toBe(404)
      expect((await put('nope', {})).status).toBe(404)
      expect((await put('__proto__.polluted', {})).status).toBe(404)
    })

    test('a value is required', async () => {
      const response = await send('PUT', '/api/settings/site.general', 'super_admin', {})
      expect(response.status).toBe(400)
    })

    test('plugins keep their settings under their own prefix', async () => {
      const key = 'plugin.seo.options'
      expect((await send('GET', `/api/settings/${key}`, 'super_admin')).status).toBe(404)
      expect((await put(key, { enabled: true })).status).toBe(200)
      const read = await send('GET', `/api/settings/${key}`, 'super_admin')
      expect(((await read.json()) as { value: unknown }).value).toEqual({ enabled: true })
    })

    test('plugin settings are bounded, and refuse null characters', async () => {
      expect((await put('plugin.seo.big', 'x'.repeat(70_000))).status).toBe(400)
      expect((await put('plugin.seo.bad', 'bad\u0000value')).status).toBe(400)
    })

    test('changes are announced to plugins', async () => {
      let seen: Json | undefined
      const remove = server.runtime.hooks.addAction('settings:onChange', (event) => {
        seen = event as unknown as Json
      })
      try {
        await put('plugin.seo.announced', { n: 1 })
        await eventually(() => seen !== undefined)
        expect(seen?.['key']).toBe('plugin.seo.announced')
        expect(seen?.['value']).toEqual({ n: 1 })
        expect(seen?.['previous']).toBeNull()
      } finally {
        remove()
      }
    })

    test('a plugin that isn’t installed can’t be activated', async () => {
      const response = await put('plugins.active', [{ slug: 'ghost', options: {} }])
      expect(response.status).toBe(400)
      expect(await errorCode(response)).toBe('unknown_plugin')
    })
  })

  describe('public settings', () => {
    test('anyone can read what themes need', async () => {
      await put('site.general', { ...general(), title: 'Public title' })
      const response = await send('GET', '/api/settings/public', 'anon')
      expect(response.status).toBe(200)
      const body = (await response.json()) as {
        site: { title: string }
        comments: { requireSignIn: boolean }
        theme: { slug: string }
      }
      expect(body.site.title).toBe('Public title')
      expect(body.comments.requireSignIn).toBe(false)
      expect(body.theme.slug).toBe('default')
    })

    test('private values stay private', async () => {
      await put('theme.active', {
        slug: 'default',
        options: { apiKey: 'sk-very-secret', palette: 'forest', accent: '#AA3300' },
      })
      // The palette and accent are public, as every page's styles show them; nothing else is.
      const theme = (
        (await (await send('GET', '/api/settings/public', 'anon')).json()) as {
          theme: unknown
        }
      ).theme
      expect(theme).toEqual({ slug: 'default', style: { palette: 'forest', accent: '#AA3300' } })
      await put('plugin.seo.secret', { token: 'also-very-secret' })
      await put('comments.policy', { requireSignIn: false, holdForModeration: true })
      const text = await (await send('GET', '/api/settings/public', 'anon')).text()
      expect(text).not.toContain('very-secret')
      expect(text).not.toContain('plugins')
      expect(text).not.toContain('holdForModeration')
    })

    test('a damaged value falls back to its default, rather than breaking the site', async () => {
      const { db, schema } = commonQueries(server.handle)
      await db
        .update(schema.settings)
        .set({ value: { broken: true } })
        .where(eq(schema.settings.key, 'site.general'))
      const response = await send('GET', '/api/settings/public', 'anon')
      expect(response.status).toBe(200)
      expect(((await response.json()) as { site: { title: string } }).site.title).toBe(
        settingsDefaults['site.general'].title,
      )
      await put('site.general', general())
    })
  })

  describe('the site’s own fonts, and a theme’s direction', () => {
    const upload = async (bytes: Uint8Array<ArrayBuffer>, name: string) => {
      const form = new FormData()
      form.append('file', new File([bytes], name, { type: 'application/octet-stream' }))
      const response = await server.request('/api/media', {
        method: 'POST',
        headers: { cookie: users.super_admin.cookie },
        body: form,
      })
      expect(response.status).toBe(201)
      return (await response.json()) as { id: string; url: string; mimeType: string }
    }
    const fontBytes = () => new Uint8Array([0x77, 0x4f, 0x46, 0x32, 0, 1, 0, 0, 0, 0, 0, 0])

    test('are kept, checked to be fonts, and given to the theme with their addresses', async () => {
      const font = await upload(fontBytes(), 'brand.woff2')
      expect(font.mimeType).toBe('font/woff2')
      const families = [
        {
          id: 'brand',
          name: 'Brand Sans',
          faces: [{ mediaId: font.id, weight: 400, style: 'normal' }],
        },
      ]
      expect((await put('theme.fonts', { families })).status).toBe(200)
      // An editor manages the site's look only through the theme.
      expect((await put('theme.fonts', { families }, 'editor')).status).toBe(403)

      // A PDF isn't a font, and a file that isn't there can't be one.
      const pdf = await upload(
        new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]),
        'doc.pdf',
      )
      const notFont = await put('theme.fonts', {
        families: [{ ...families[0], faces: [{ mediaId: pdf.id, weight: 400, style: 'normal' }] }],
      })
      expect(notFont.status).toBe(400)
      expect(((await notFont.json()) as { error: { code: string } }).error.code).toBe(
        'font_not_font',
      )
      const missing = await put('theme.fonts', {
        families: [
          {
            ...families[0],
            faces: [{ mediaId: '01J00000000000000000000000', weight: 400, style: 'normal' }],
          },
        ],
      })
      expect(((await missing.json()) as { error: { code: string } }).error.code).toBe(
        'font_not_found',
      )
      // Names CSS can't take safely are refused.
      const named = await put('theme.fonts', {
        families: [{ ...families[0], name: 'Brand"; }' }],
      })
      expect(named.status).toBe(400)

      await put('theme.active', {
        slug: 'default',
        options: { headingFont: 'brand', direction: 'rtl' },
      })
      const shown = (await (await server.request('/api/site/page?path=%2F')).json()) as {
        site: { direction: string }
        theme: { options: Record<string, unknown>; fonts: unknown[] }
      }
      expect(shown.site.direction).toBe('rtl')
      expect(shown.theme.options).toEqual({ headingFont: 'brand', direction: 'rtl' })
      expect(shown.theme.fonts).toEqual([
        {
          id: 'brand',
          name: 'Brand Sans',
          faces: [{ url: font.url, weight: 400, style: 'normal', format: 'woff2' }],
        },
      ])
      await put('theme.active', { slug: 'default', options: {} })
      await put('theme.fonts', { families: [] })
    })
  })
})

describe('activating plugins without a restart', () => {
  const makePlugin = (slug: string, effects: string[]) =>
    definePlugin({
      slug,
      name: slug,
      version: '1.0.0',
      apiVersion: 1,
      setup({ hooks }) {
        effects.push(`setup:${slug}`)
        hooks.addFilter('post:afterRender', (html) => `${html}<!-- ${slug} -->`)
      },
      teardown() {
        effects.push(`teardown:${slug}`)
      },
    })

  const contentAst = { type: 'doc', content: [] }

  async function start(effects: string[]) {
    const engine = await startEngine('libsql')
    const config = parseConfig(testEnv)
    const broken = definePlugin({
      slug: 'broken',
      name: 'Broken',
      version: '1.0.0',
      apiVersion: 1,
      setup() {
        throw new Error('This plugin cannot start')
      },
    })
    let clock = 1_000_000
    const getRuntime = createRuntimeHolder(
      (requestReload) =>
        createRuntime({
          handle: engine.handle,
          config,
          quiet: true,
          installedPlugins: [makePlugin('shout', effects), broken],
          requestReload,
        }),
      { now: () => clock },
    )
    const app = createApp({ config, getRuntime })
    const send = (method: string, path: string, body?: unknown, cookie?: string) =>
      app.fetch(
        withClientIp(
          new Request(`http://localhost:3000${path}`, {
            method,
            headers: {
              ...(cookie ? { cookie } : {}),
              ...(body === undefined ? {} : { 'content-type': 'application/json' }),
            },
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          }),
          '10.9.9.9',
        ),
      )
    await send('POST', '/api/setup', { token: SETUP_TOKEN, ...ADMIN })
    const signedIn = await send('POST', '/api/auth/sign-in/email', {
      email: ADMIN.email,
      password: ADMIN.password,
    })
    const cookie = signedIn.headers.get('set-cookie')?.split(';')[0] ?? ''
    return {
      engine,
      getRuntime,
      send,
      cookie,
      advance: (ms: number) => {
        clock += ms
      },
    }
  }

  test('activating through the API takes effect on the next request', async () => {
    const effects: string[] = []
    const site = await start(effects)
    try {
      const activate = await site.send(
        'PUT',
        '/api/settings/plugins.active',
        { value: [{ slug: 'shout', options: {} }] },
        site.cookie,
      )
      expect(activate.status).toBe(200)

      const created = await site.send(
        'POST',
        '/api/posts',
        { type: 'post', slug: 'loud', title: 'x', contentAst },
        site.cookie,
      )
      expect(((await created.json()) as { contentHtml: string }).contentHtml).toBe('<!-- shout -->')
      expect(effects).toContain('setup:shout')
    } finally {
      await site.engine.stop()
    }
  })

  test('deactivating removes the plugin’s hooks and runs its teardown', async () => {
    const effects: string[] = []
    const site = await start(effects)
    try {
      const set = (value: unknown) =>
        site.send('PUT', '/api/settings/plugins.active', { value }, site.cookie)
      await set([{ slug: 'shout', options: {} }])
      await site.send('GET', '/api/settings/public')
      await set([])

      const created = await site.send(
        'POST',
        '/api/posts',
        { type: 'post', slug: 'quiet', title: 'x', contentAst },
        site.cookie,
      )
      expect(((await created.json()) as { contentHtml: string }).contentHtml).toBe('')
      await eventually(() => effects.includes('teardown:shout'))
    } finally {
      await site.engine.stop()
    }
  })

  test('another isolate picks the change up after its check interval, not before', async () => {
    const effects: string[] = []
    const site = await start(effects)
    try {
      const hasShout = async (runtime: Runtime) =>
        runtime.plugins.statuses().some((status) => status.slug === 'shout')
      await site.send('GET', '/api/settings/public')
      expect(await hasShout(await site.getRuntime())).toBe(false)

      // Written directly, as another isolate's API call would have done.
      const { db, schema } = commonQueries(site.engine.handle)
      await db
        .update(schema.settings)
        .set({ value: [{ slug: 'shout', options: {} }] })
        .where(eq(schema.settings.key, 'plugins.active'))

      site.advance(1000)
      expect(await hasShout(await site.getRuntime())).toBe(false)

      site.advance(31_000)
      expect(await hasShout(await site.getRuntime())).toBe(true)
    } finally {
      await site.engine.stop()
    }
  })

  test('a plugin that fails to start is reported, and the site keeps running', async () => {
    const original = console.error
    console.error = () => {}
    const site = await start([])
    try {
      const activate = await site.send(
        'PUT',
        '/api/settings/plugins.active',
        { value: [{ slug: 'broken', options: {} }] },
        site.cookie,
      )
      expect(activate.status).toBe(200)

      const list = await site.send('GET', '/api/plugins', undefined, site.cookie)
      const { items } = (await list.json()) as {
        items: { slug: string; state: string; message: string | null }[]
      }
      expect(items.find((item) => item.slug === 'shout')?.state).toBe('inactive')
      const broken = items.find((item) => item.slug === 'broken')
      expect(broken?.state).toBe('failed')
      expect(broken?.message).toContain('cannot start')

      expect((await site.send('GET', '/health')).status).toBe(200)
      expect((await site.send('GET', '/api/settings/public')).status).toBe(200)
    } finally {
      console.error = original
      await site.engine.stop()
    }
  })

  test('if rebuilding fails, the site stays on the working runtime', async () => {
    const original = console.error
    console.error = () => {}
    const engine = await startEngine('libsql')
    try {
      const config = parseConfig(testEnv)
      const { db, schema } = commonQueries(engine.handle)
      await db
        .insert(schema.settings)
        .values({ key: 'plugins.active', value: parseSetting('plugins.active', []) })
      let builds = 0
      let clock = 0
      let shouldFail = false
      const getRuntime = createRuntimeHolder(
        async (requestReload) => {
          builds += 1
          if (shouldFail) throw new Error('Database blip')
          return createRuntime({ handle: engine.handle, config, quiet: true, requestReload })
        },
        { now: () => clock },
      )
      const first = await getRuntime()
      expect(builds).toBe(1)

      await db
        .update(schema.settings)
        .set({ updatedAt: new Date(Date.now() + 5000) })
        .where(eq(schema.settings.key, 'plugins.active'))
      shouldFail = true
      clock += 60_000
      expect(await getRuntime()).toBe(first)
      expect(builds).toBe(2)

      shouldFail = false
      clock += 60_000
      expect(await getRuntime()).not.toBe(first)
      expect(builds).toBe(3)
    } finally {
      console.error = original
      await engine.stop()
    }
  })

  test('the first build failing isn’t remembered, so a later request can succeed', async () => {
    const engine = await startEngine('libsql')
    try {
      const config = parseConfig(testEnv)
      let fail = true
      const getRuntime = createRuntimeHolder(async (requestReload) => {
        if (fail) throw new Error('Database blip')
        return createRuntime({ handle: engine.handle, config, quiet: true, requestReload })
      })
      await expect(getRuntime()).rejects.toThrow('Database blip')
      fail = false
      expect((await getRuntime()).config).toBe(config)
    } finally {
      await engine.stop()
    }
  })

  test('simultaneous first requests share one build', async () => {
    const engine = await startEngine('libsql')
    try {
      const config = parseConfig(testEnv)
      let builds = 0
      const getRuntime = createRuntimeHolder(async (requestReload) => {
        builds += 1
        return createRuntime({ handle: engine.handle, config, quiet: true, requestReload })
      })
      const runtimes = await Promise.all(Array.from({ length: 5 }, () => getRuntime()))
      expect(builds).toBe(1)
      expect(new Set(runtimes).size).toBe(1)
    } finally {
      await engine.stop()
    }
  })
})
