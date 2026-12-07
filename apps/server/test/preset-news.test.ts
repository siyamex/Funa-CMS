import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { engineNames } from '@funa-cms/db/testing'
import { newsPreset } from '@funa-cms/preset-news/server'
import { createMemoryStore } from '../src/cache/store'
import { ADMIN, startTestServer, type TestServer } from './helpers'

interface Item {
  title: string
  path: string
  author: { name: string; path: string | null } | null
}
interface SitePageBody {
  alerts: Item[] | null
  route: { kind: string; post?: Item; listing?: { items: Item[] } }
  menus: { primary: { href: string }[] }
  head: { kind: string; data?: { author?: { name: string; url?: string } } }[]
}

describe.each(engineNames)('%s: the news preset', (name) => {
  let server: TestServer
  let admin = ''

  const send = (method: string, path: string, body?: unknown) =>
    server.request(path, {
      method,
      headers: { 'content-type': 'application/json', cookie: admin, origin: 'http://localhost' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  const ok = async (response: Response) => {
    const text = await response.text()
    expect(response.ok, text).toBe(true)
    return JSON.parse(text)
  }
  const page = async (path: string) =>
    (await (
      await server.request(`/api/site/page?path=${encodeURIComponent(path)}`)
    ).json()) as SitePageBody
  const termId = async (taxonomy: string, slug: string) => {
    const { items } = await ok(await send('GET', `/api/taxonomies/${taxonomy}/terms`))
    return (items as { id: string; slug: string }[]).find((term) => term.slug === slug)?.id
  }
  const publish = async (title: string, hoursAgo: number, extra: Record<string, unknown> = {}) =>
    ok(
      await send('POST', '/api/posts', {
        type: 'post',
        title,
        slug: title.toLowerCase().replaceAll(' ', '-'),
        contentAst: { type: 'doc', content: [] },
        status: 'published',
        publishedAt: new Date(Date.now() - hoursAgo * 3_600_000).toISOString(),
        ...extra,
      }),
    )

  const mark = async (post: { id: string }, term: string | undefined) =>
    ok(await send('PUT', `/api/posts/${post.id}/terms`, { termIds: [term] }))

  beforeAll(async () => {
    server = await startTestServer(
      name,
      {},
      {
        installedPlugins: [newsPreset],
        reloadable: true,
        cache: { store: createMemoryStore({ maxBytes: 8 * 1024 * 1024 }), ttlSeconds: 3600 },
      },
    )
    await server.setUp()
    admin = await server.signIn(ADMIN.email, ADMIN.password)
  }, 60_000)
  afterAll(() => server.stop())

  test('has no breaking news until the preset is on', async () => {
    expect((await page('/')).alerts).toBeNull()
    await ok(
      await send('PUT', '/api/settings/plugins.active', { value: [{ slug: 'news', options: {} }] }),
    )
    await ok(await send('POST', '/api/plugins/news/starter', { language: 'en' }))
    const home = await page('/')
    expect(home.alerts).toEqual([])
    expect(home.menus.primary[0]?.href).toBe('/desk/local')
    expect((await page('/desk/local')).route.kind).not.toBe('redirect')
  })

  test('shows only fresh posts marked breaking', async () => {
    const breaking = await termId('highlight', 'breaking')
    await publish('Plain story', 1)
    await mark(await publish('Old alarm', 72), breaking)
    await mark(await publish('Storm warning', 2), breaking)
    expect((await page('/')).alerts?.map((item) => item.title)).toEqual(['Storm warning'])
  })

  test('shows a byline in place of the account, with no link to follow', async () => {
    const made = await publish('Wire story', 3, { meta: { byline: 'Island Wire' } })
    const listed = (await page('/')).route.listing?.items.find(
      (item) => item.title === 'Wire story',
    )
    expect(listed?.author?.name).toBe('Island Wire')
    const path = listed?.path ?? ''
    const one = await page(path)
    expect(one.route.post?.author).toMatchObject({ name: 'Island Wire', path: null })
    const marked = one.head.find((tag) => tag.kind === 'jsonld')?.data?.author
    expect(marked?.name).toBe('Island Wire')
    expect(marked?.url).toBeUndefined()

    await ok(await send('PATCH', `/api/posts/${made.id}`, { meta: {}, version: made.version }))
    const after = await page(path)
    expect(after.route.post?.author?.path).toStartWith('/author/')
  })
})
