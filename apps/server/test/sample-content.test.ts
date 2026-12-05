import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { engineNames } from '@funa-cms/db/testing'
import { newId } from '@funa-cms/shared'
import { sampleArticles, samplePages } from '../src/sample/articles'
import type { SitePage } from '../src/services/site'
import { ADMIN, startTestServer, type TestServer } from './helpers'

type Json = Record<string, unknown>

describe.each(engineNames)('%s', (name) => {
  let server: TestServer
  let admin = ''

  beforeAll(async () => {
    server = await startTestServer(name)
    await server.setUp()
    admin = await server.signIn(ADMIN.email, ADMIN.password)
  }, 60_000)
  afterAll(() => server.stop())

  const call = async (method: string, path: string, body?: unknown, cookie = admin) =>
    server.request(path, {
      method,
      headers: {
        cookie,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  const json = async <T = Json>(method: string, path: string, body?: unknown): Promise<T> => {
    const response = await call(method, path, body)
    if (!response.ok)
      throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`)
    return (await response.json()) as T
  }
  const page = async (path: string) =>
    (await (
      await server.request(`/api/site/page?path=${encodeURIComponent(path)}`)
    ).json()) as SitePage
  const menus = async () =>
    (
      await json<{ value: Record<string, { label: string; children: { label: string }[] }[]> }>(
        'GET',
        '/api/settings/nav.menus',
      )
    ).value

  test('adds a whole demo site in one go, reusing what the site has, and takes only that away', async () => {
    // The site already has a Travel category with a post of its own, a Contact page and a footer.
    const travel = await json<{ id: string }>('POST', '/api/taxonomies/category/terms', {
      name: 'Travel',
    })
    const own = await json<{ id: string }>('POST', '/api/posts', {
      type: 'post',
      slug: 'my-own-trip',
      title: 'My own trip',
      contentAst: { type: 'doc', content: [] },
      status: 'published',
      publishedAt: new Date(Date.now() - 86_400_000).toISOString(),
    })
    await json('PUT', `/api/posts/${own.id}/terms`, { termIds: [travel.id] })
    const contact = await json<{ id: string }>('POST', '/api/posts', {
      type: 'page',
      slug: 'contact',
      title: 'My contact page',
      contentAst: { type: 'doc', content: [] },
      status: 'published',
      publishedAt: new Date(Date.now() - 86_400_000).toISOString(),
    })
    const footer = [
      {
        id: newId(),
        label: 'Mine',
        target: { kind: 'url', url: '/mine' },
        openInNewTab: false,
        children: [],
      },
    ]
    await json('PUT', '/api/settings/nav.menus', { value: { primary: [], footer } })

    expect(await json('GET', '/api/sample-content')).toMatchObject({ added: false })
    const added = await call('POST', '/api/sample-content')
    expect(added.status).toBe(201)
    expect(await added.json()).toEqual({
      posts: sampleArticles.length,
      pages: samplePages.length,
      categories: 5,
      menus: ['primary'],
    })
    expect(await json('GET', '/api/sample-content')).toMatchObject({
      added: true,
      posts: sampleArticles.length,
      pages: samplePages.length,
    })
    expect((await call('POST', '/api/sample-content')).status).toBe(409)

    // The articles are published, newest first, each in its category with its tags.
    const home = await page('/')
    const items = (home.route as unknown as { listing: { items: Json[]; totalItems: number } })
      .listing
    expect(items.totalItems).toBe(sampleArticles.length + 1)
    // The site's own post, from yesterday, then the newest article.
    const newest = [...sampleArticles].sort((x, y) => x.daysAgo - y.daysAgo)[0]
    expect(items.items.slice(0, 2).map((item) => item['title'])).toEqual([
      'My own trip',
      newest?.title,
    ])
    const lisbonPath = items.items.find(
      (item) => item['title'] === 'Three days in Lisbon on foot',
    )?.['path']
    const lisbon = await page(lisbonPath as string)
    const route = lisbon.route as unknown as {
      kind: string
      post: { contentHtml: string; terms: { name: string }[]; category: { name: string } }
      related: Json[]
    }
    expect(route.kind).toBe('post')
    expect(route.post.contentHtml).toContain('<h2>Day one: Alfama and the castle</h2>')
    expect(route.post.contentHtml).toContain(
      '<blockquote><p>Every climb in Lisbon ends in a viewpoint.',
    )
    expect(route.post.terms.map((term) => term.name).sort()).toEqual([
      'City guides',
      'Travel',
      'Walking',
    ])
    expect(route.post.category.name).toBe('Travel')
    // The existing Travel category was used, so the site's own trip is related to it.
    expect(route.related.map((item) => item['title'])).toContain('My own trip')

    // Pages nest, and the one whose address was taken got the next free one.
    expect((await page('/about/team')).route.kind).toBe('post')
    expect((await page('/contact-2')).route.kind).toBe('post')
    expect(
      ((await page('/contact')).route as unknown as { post: { title: string } }).post.title,
    ).toBe('My contact page')

    // The empty main menu was filled, with a dropdown; the site's own footer menu wasn't touched.
    const filled = await menus()
    expect(filled['primary']?.map((item) => item.label)).toEqual([
      'Home',
      'Topics',
      'About',
      'Services',
      'Contact',
    ])
    expect(filled['primary']?.[1]?.children.map((item) => item.label)).toContain('Food & Drink')
    expect(filled['footer']?.map((item) => item.label)).toEqual(['Mine'])

    // Taken away: every sample post and page, and the categories and tags it made, but not the site's.
    const removed = await call('DELETE', '/api/sample-content')
    expect(removed.status).toBe(200)
    expect(await removed.json()).toEqual({
      posts: sampleArticles.length,
      pages: samplePages.length,
      menus: ['primary'],
    })
    const after = (await page('/')).route as unknown as { listing: { items: Json[] } }
    expect(after.listing.items.map((item) => item['title'])).toEqual(['My own trip'])
    expect((await page('/about/team')).route.kind).toBe('notFound')
    expect((await page('/contact')).route.kind).toBe('post')
    expect((await page('/category/travel')).route.kind).toBe('term')
    expect((await page('/category/design')).route.kind).toBe('notFound')
    expect((await page('/tag/walking')).route.kind).toBe('notFound')
    const emptied = await menus()
    expect(emptied['primary']).toEqual([])
    expect(emptied['footer']?.map((item) => item.label)).toEqual(['Mine'])
    expect(await json('GET', '/api/sample-content')).toMatchObject({ added: false })
    expect((await call('DELETE', '/api/sample-content')).status).toBe(404)

    expect((await call('DELETE', `/api/posts/${contact.id}`)).status).toBe(204)
  })

  test('a menu changed after the sample was added stays as it was changed', async () => {
    await json('PUT', '/api/settings/nav.menus', { value: { primary: [], footer: [] } })
    await json('POST', '/api/sample-content')
    const filled = await menus()
    const changed = {
      ...filled,
      footer: [
        ...(filled['footer'] ?? []),
        {
          id: newId(),
          label: 'Shop',
          target: { kind: 'url', url: '/shop' },
          openInNewTab: false,
          children: [],
        },
      ],
    }
    await json('PUT', '/api/settings/nav.menus', { value: changed })
    const removed = await json<{ menus: string[] }>('DELETE', '/api/sample-content')
    expect(removed.menus).toEqual(['primary'])
    expect((await menus())['footer']?.map((item) => item.label)).toContain('Shop')
  })

  test('only those who may import a site can add or remove it', async () => {
    const editor = await server.userWithRole('editor')
    expect((await call('GET', '/api/sample-content', undefined, editor.cookie)).status).toBe(403)
    expect((await call('POST', '/api/sample-content', undefined, editor.cookie)).status).toBe(403)
    expect((await call('DELETE', '/api/sample-content', undefined, editor.cookie)).status).toBe(403)
    expect((await server.request('/api/sample-content', { method: 'POST' })).status).toBe(401)
  })
})
