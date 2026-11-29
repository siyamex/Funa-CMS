import { afterAll, beforeAll, describe, expect, spyOn, test } from 'bun:test'
import { definePlugin, html, SDK_API_VERSION } from '@funa-cms/core-sdk'
import { engineNames } from '@funa-cms/db/testing'
import { z } from 'zod'
import { redrawForPlugins } from '../src/services/plugin-redraw'
import { runScheduledTasks } from '../src/services/scheduler'
import { ADMIN, startTestServer, type TestServer } from './helpers'

/**
 * Plugins' blocks: registered by a plugin's server half, checked when a post is saved, drawn on the
 * site inside core's box with the block's design, previewed for the page builder, and kept as they
 * are while the plugin is off. And plugins' own post settings, checked against what they registered.
 */
type Json = Record<string, unknown>

const acme = definePlugin({
  slug: 'acme',
  name: 'Acme',
  version: '1.0.0',
  apiVersion: SDK_API_VERSION,
  setup({ content }) {
    content.registerBlock({
      name: 'pricing',
      label: 'Pricing',
      attrs: z.strictObject({ plan: z.string().min(1).max(40), price: z.number().int().min(0) }),
      render: ({ plan, price }) => html`<p class="acme-plan">${plan}: ${price}</p>`,
    })
    content.registerBlock({
      name: 'broken',
      label: 'Broken',
      attrs: z.object({}),
      render: () => {
        throw new Error('This block always fails')
      },
    })
    content.extendPostMeta('page', { acmeRating: z.number().int().min(1).max(5).optional() })
  },
})

const pricing = (attrs: Json) => ({ type: 'acme:pricing', attrs })
const doc = (...content: Json[]) => ({ type: 'doc', content: [{ type: 'section', content }] })

describe.each(engineNames)('%s', (name) => {
  let server: TestServer
  let admin = ''
  let author = ''
  let subscriber = ''

  const call = (method: string, path: string, body: unknown, cookie = admin) =>
    server.request(path, {
      method,
      headers: { cookie, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  const send = async <T = Json>(method: string, path: string, body?: unknown, cookie = admin) => {
    const response = await call(method, path, body, cookie)
    if (!response.ok) {
      throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`)
    }
    return (await response.json()) as T
  }
  const page = (slug: string, content: Json, extra: Json = {}) =>
    call('POST', '/api/posts', { type: 'page', slug, title: slug, contentAst: content, ...extra })
  const activate = (active: boolean) =>
    send('PUT', '/api/settings/plugins.active', {
      value: active ? [{ slug: 'acme', options: {} }] : [],
    })

  beforeAll(async () => {
    server = await startTestServer(name, {}, { installedPlugins: [acme], reloadable: true })
    await server.setUp()
    admin = await server.signIn(ADMIN.email, ADMIN.password)
    author = (await server.userWithRole('author')).cookie
    subscriber = (await server.userWithRole('subscriber')).cookie
    await activate(true)
  }, 60_000)
  afterAll(() => server.stop())

  test('the server lists the blocks its active plugins draw', async () => {
    const { items } = await send<{ items: Json[] }>('GET', '/api/blocks', undefined, author)
    expect(items).toEqual([
      { type: 'acme:pricing', label: 'Pricing', plugin: 'acme' },
      { type: 'acme:broken', label: 'Broken', plugin: 'acme' },
    ])
    expect((await call('GET', '/api/blocks', undefined, '')).status).toBe(401)
  })

  let pricedId = ''
  test('a block is drawn in core’s box, with its design, and its values escaped', async () => {
    const response = await page(
      'prices',
      doc(pricing({ plan: 'Pro <b>', price: 9, design: { animation: 'fade' } })),
      { status: 'published', publishedAt: new Date(Date.now() - 1000).toISOString() },
    )
    expect(response.status).toBe(201)
    const saved = (await response.json()) as { id: string; contentHtml: string }
    pricedId = saved.id
    expect(saved.contentHtml).toContain(
      '<div class="of-block of-block--acme--pricing of-anim of-anim--fade" data-block="acme:pricing"><p class="acme-plan">Pro &lt;b&gt;: 9</p></div>',
    )
  })

  test('settings the plugin refuses are refused on saving, naming the block', async () => {
    const response = await page('bad-prices', doc(pricing({ plan: 'Pro', price: -1 })))
    expect(response.status).toBe(400)
    const body = (await response.json()) as { error: { code: string; message: string } }
    expect(body.error.code).toBe('invalid_block')
    expect(body.error.message).toStartWith('The block “Pricing” can’t use its settings: price:')
    // Settings it doesn't name are refused too, when its schema says so.
    expect((await page('extra', doc(pricing({ plan: 'Pro', price: 1, sneaky: 1 })))).status).toBe(
      400,
    )
  })

  test('a block whose drawing fails shows nothing, and the page still saves', async () => {
    const logged = spyOn(console, 'error').mockImplementation(() => {})
    try {
      const response = await page(
        'broken',
        doc(
          { type: 'acme:broken', attrs: {} },
          {
            type: 'paragraph',
            content: [{ type: 'text', text: 'Still here' }],
          },
        ),
      )
      expect(response.status).toBe(201)
      const saved = (await response.json()) as { contentHtml: string }
      expect(saved.contentHtml).not.toContain('data-block')
      expect(saved.contentHtml).toContain('Still here')
      expect(String(logged.mock.calls[0]?.[0])).toContain('[plugin:acme]')
    } finally {
      logged.mockRestore()
    }
  })

  test('the builder’s preview draws a block as the site would, for one device', async () => {
    const preview = await send<{ html: string; problem: string | null }>(
      'POST',
      '/api/blocks/preview',
      {
        type: 'acme:pricing',
        attrs: { plan: 'Team', price: 30, design: { phone: { paddingTop: 'large' } } },
        device: 'phone',
      },
      author,
    )
    expect(preview.problem).toBeNull()
    expect(preview.html).toContain('<p class="acme-plan">Team: 30</p>')
    expect(preview.html).toContain('of-block of-block--acme--pricing')
    // Settings it refuses say why, and draw nothing.
    const bad = await send<{ html: string; problem: string | null }>(
      'POST',
      '/api/blocks/preview',
      { type: 'acme:pricing', attrs: { plan: '' } },
      author,
    )
    expect(bad.html).toBe('')
    expect(bad.problem).toContain('plan')
    expect(
      (await call('POST', '/api/blocks/preview', { type: 'acme:nothing', attrs: {} }, author))
        .status,
    ).toBe(404)
    expect(
      (await call('POST', '/api/blocks/preview', { type: 'acme:pricing', attrs: {} }, subscriber))
        .status,
    ).toBe(403)
  })

  test('a plugin’s own post settings are checked against what it registered', async () => {
    expect((await page('rated', doc(), { meta: { acmeRating: 4 } })).status).toBe(201)
    expect((await page('overrated', doc(), { meta: { acmeRating: 9 } })).status).toBe(400)
  })

  test('switched off or on, posts showing its blocks are redrawn, keeping their versions', async () => {
    const before = await send<{ version: number; contentHtml: string }>(
      'GET',
      `/api/posts/${pricedId}`,
    )
    expect(before.contentHtml).toContain('acme-plan')
    const visit = async () =>
      (await server.request(`/api/site/page?path=${encodeURIComponent('/prices')}`)).text()
    // Seen by a visitor first, so a cached copy would show if the redraw didn't clear it.
    expect(await visit()).toContain('acme-plan')
    await activate(false)
    try {
      // Until the scheduler runs, the post is as it was.
      expect(
        (await send<{ contentHtml: string }>('GET', `/api/posts/${pricedId}`)).contentHtml,
      ).toContain('acme-plan')
      expect(await runScheduledTasks(await server.currentRuntime())).toBeDefined()
      const off = await send<{ version: number; contentHtml: string; contentAst: Json }>(
        'GET',
        `/api/posts/${pricedId}`,
      )
      expect(off.contentHtml).not.toContain('acme-plan')
      expect(off.version).toBe(before.version)
      expect(JSON.stringify(off.contentAst)).toContain('"type":"acme:pricing"')
      // Visitors are shown the change too, not a cached copy.
      expect(await visit()).not.toContain('acme-plan')
    } finally {
      await activate(true)
    }
    // A server still on the old set of plugins, such as one not yet reloaded, leaves it for one that is.
    expect(await redrawForPlugins(server.runtime)).toBe(0)
    expect(
      (await send<{ contentHtml: string }>('GET', `/api/posts/${pricedId}`)).contentHtml,
    ).not.toContain('acme-plan')
    await runScheduledTasks(await server.currentRuntime())
    const on = await send<{ version: number; contentHtml: string }>('GET', `/api/posts/${pricedId}`)
    expect(on.contentHtml).toContain('<p class="acme-plan">Pro &lt;b&gt;: 9</p>')
    expect(on.version).toBe(before.version)
    // Done: nothing is left for the scheduler.
    expect(await redrawForPlugins(await server.currentRuntime())).toBeNull()
  })

  test('switched off, its blocks are kept as they are, and drawn again when it’s back', async () => {
    await activate(false)
    try {
      expect((await send<{ items: unknown[] }>('GET', '/api/blocks')).items).toEqual([])
      expect(
        (await call('POST', '/api/blocks/preview', { type: 'acme:pricing', attrs: {} }, author))
          .status,
      ).toBe(404)
      const current = await send<{ version: number }>('GET', `/api/posts/${pricedId}`)
      const resaved = await send<{ version: number; contentAst: Json; contentHtml: string }>(
        'PATCH',
        `/api/posts/${pricedId}`,
        { version: current.version, title: 'Prices, renamed' },
      )
      expect(JSON.stringify(resaved.contentAst)).toContain('"type":"acme:pricing"')
      expect(resaved.contentHtml).not.toContain('acme-plan')
      // Nothing checks what no plugin draws.
      expect((await page('unchecked', doc(pricing({ price: 'lots' })))).status).toBe(201)

      await activate(true)
      const again = await send<{ version: number }>('GET', `/api/posts/${pricedId}`)
      const redrawn = await send<{ contentHtml: string }>('PATCH', `/api/posts/${pricedId}`, {
        version: again.version,
        title: 'Prices',
      })
      expect(redrawn.contentHtml).toContain('<p class="acme-plan">Pro &lt;b&gt;: 9</p>')
    } finally {
      await activate(true)
    }
  })
})
