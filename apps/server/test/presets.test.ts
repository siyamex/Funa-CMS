import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { engineNames } from '@funa-cms/db/testing'
import { councilPreset } from '@funa-cms/preset-council/server'
import { createMemoryStore } from '../src/cache/store'
import { ADMIN, startTestServer, type TestServer } from './helpers'

interface Report {
  created: string[]
  kept: string[]
}
interface Page {
  id: string
  slug: string
  title: string
  version: number
}

describe.each(engineNames)('%s: a site preset', (name) => {
  let server: TestServer
  let admin = ''
  let editor = ''

  const send = (method: string, path: string, body?: unknown, cookie = admin) =>
    server.request(path, {
      method,
      headers: { 'content-type': 'application/json', cookie, origin: 'http://localhost' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  const json = async <T>(response: Response): Promise<T> => {
    const text = await response.text()
    expect(response.ok, text).toBe(true)
    return JSON.parse(text) as T
  }
  const get = async <T>(path: string) => json<T>(await send('GET', path))
  const apply = async (language: string) =>
    json<Report>(await send('POST', '/api/plugins/council/starter', { language }))
  const pages = async () => (await get<{ items: Page[] }>('/api/posts?type=page&limit=50')).items
  const setting = async <T>(key: string) => (await get<{ value: T }>(`/api/settings/${key}`)).value
  const sitePage = async (path: string) =>
    (await server.request(`/api/site/page?path=${encodeURIComponent(path)}`)).text()

  beforeAll(async () => {
    server = await startTestServer(
      name,
      {},
      {
        installedPlugins: [councilPreset],
        reloadable: true,
        cache: { store: createMemoryStore({ maxBytes: 8 * 1024 * 1024 }), ttlSeconds: 3600 },
      },
    )
    await server.setUp()
    admin = await server.signIn(ADMIN.email, ADMIN.password)
    editor = (await server.userWithRole('editor')).cookie
    await json(
      await send('PUT', '/api/settings/plugins.active', {
        value: [{ slug: 'council', options: {} }],
      }),
    )
  }, 60_000)
  afterAll(() => server.stop())

  test('switching it on adds nothing to the site by itself', async () => {
    expect(await pages()).toHaveLength(0)
    const offers = await get<{ items: unknown[] }>('/api/plugins/starters')
    expect(offers.items).toMatchObject([{ plugin: 'council', applied: null }])
  })

  test('only someone who manages the site may apply it', async () => {
    const refused = await send('POST', '/api/plugins/council/starter', { language: 'en' }, editor)
    expect(refused.status).toBe(403)
    expect((await send('POST', '/api/plugins/council/starter', { language: 'fr' })).status).toBe(
      400,
    )
    expect((await send('POST', '/api/plugins/nothing/starter', { language: 'en' })).status).toBe(
      404,
    )
  })

  test('applied in Dhivehi it sets the site up right to left', async () => {
    // Read first, so there's a cached copy for applying to clear.
    expect(await sitePage('/')).toContain('"direction":"ltr"')
    const report = await apply('dv')
    expect(await sitePage('/')).toContain('"direction":"rtl"')
    expect(report.created).toEqual(
      expect.arrayContaining(['language', 'theme', 'page:about', 'menu', 'term:notice-type/jobs']),
    )
    expect(await setting<object>('site.general')).toMatchObject({ locale: 'dv', direction: 'rtl' })
    expect((await pages()).map((page) => page.slug).sort()).toEqual([
      'about',
      'contact',
      'services',
    ])
    const menus = await setting<{ primary: { label: string }[] }>('nav.menus')
    expect(menus.primary).toHaveLength(6)
    expect(menus.primary[1]?.label).toBe('އިޢުލާނުތައް')
  })

  test('applied again it adds nothing, keeps edits and brings nothing back', async () => {
    const before = await pages()
    const edited = before.find((page) => page.slug === 'about')
    await json(
      await send('PATCH', `/api/posts/${edited?.id}`, {
        title: 'Mine now',
        version: edited?.version,
      }),
    )
    // Twice: into the bin, then for good.
    const gone = before.find((page) => page.slug === 'contact')
    await send('DELETE', `/api/posts/${gone?.id}`)
    await send('DELETE', `/api/posts/${gone?.id}`)
    const menus = await setting<{ primary: unknown[] }>('nav.menus')
    await json(
      await send('PUT', '/api/settings/nav.menus', {
        value: { primary: menus.primary.slice(0, 2) },
      }),
    )

    expect((await apply('dv')).created).toEqual([])
    const after = await pages()
    expect(after.map((page) => page.slug).sort()).toEqual(['about', 'services'])
    expect(after.find((page) => page.slug === 'about')?.title).toBe('Mine now')
    expect((await setting<{ primary: unknown[] }>('nav.menus')).primary).toHaveLength(2)
  })

  test('a tender shows its facts and documents, escaped, and its list clears when it changes', async () => {
    const made = await json<{ id: string; version: number }>(
      await send('POST', '/api/posts', {
        type: 'tender',
        contentAst: { type: 'doc', content: [] },
        slug: 'jetty',
        title: 'Jetty repairs',
        status: 'published',
        publishedAt: new Date(Date.now() - 1000).toISOString(),
        meta: {
          tenderNumber: '(IUL)123/2026/<b>',
          deadline: '2026-12-31T13:00',
          attachments: [{ url: '/media/tender.pdf', name: 'Bid "form".pdf' }],
        },
      }),
    )
    const page = await sitePage('/tender/jetty')
    expect(page).toContain('of-facts')
    expect(page).toContain('31/12/2026 13:00')
    expect(page).toContain('/media/tender.pdf')
    const { route } = JSON.parse(page) as { route: { post: { contentHtml: string } } }
    expect(route.post.contentHtml).toContain('&lt;b&gt;')
    expect(route.post.contentHtml).not.toContain('<b>')
    expect(await sitePage('/tender/')).toContain('Jetty repairs')
    await json(
      await send('PATCH', `/api/posts/${made.id}`, {
        title: 'Jetty rebuild',
        version: made.version,
      }),
    )
    expect(await sitePage('/tender/')).toContain('Jetty rebuild')

    const bad = await send('POST', '/api/posts', {
      type: 'tender',
      contentAst: { type: 'doc', content: [] },
      slug: 'bad',
      title: 'Bad',
      meta: { attachments: [{ url: 'javascript:alert(1)', name: 'x' }] },
    })
    expect(bad.status).toBe(400)
    expect(await bad.text()).toContain('attachments')
  })

  test('switching it off deletes nothing', async () => {
    await json(await send('PUT', '/api/settings/plugins.active', { value: [] }))
    expect(await get<object>('/api/posts?type=tender')).toMatchObject({
      items: [{ slug: 'jetty' }],
    })
    expect(await pages()).toHaveLength(2)
    const terms = await get<{ items: unknown[] }>('/api/taxonomies/notice-type/terms')
    expect(terms.items).toHaveLength(3)
  })
})
