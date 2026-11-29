import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { commonQueries } from '@funa-cms/db/common'
import { engineNames } from '@funa-cms/db/testing'
import { eq } from 'drizzle-orm'
import { createMemoryStore } from '../src/cache/store'
import { fillSearchText } from '../src/services/scheduler'
import type { SitePage } from '../src/services/site'
import { ADMIN, startTestServer, type TestServer } from './helpers'

/**
 * The blog's own templates, built in the page builder: every blog post drawn in one with its details,
 * headings and related posts, every list of posts in another, and the site's search.
 */
type Json = Record<string, unknown>
const text = (value: string) => ({ type: 'text', text: value })
const paragraph = (value: string) => ({ type: 'paragraph', content: [text(value)] })
const heading = (level: number, value: string) => ({
  type: 'heading',
  attrs: { level },
  content: [text(value)],
})
const section = (...content: Json[]) => ({ type: 'section', attrs: {}, content })
const doc = (...content: Json[]) => ({ type: 'doc', content })
const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString()

describe.each(engineNames)('%s', (name) => {
  let server: TestServer
  let admin = ''
  const ids = { category: '', roses: '', tulips: '', kitchen: '', designed: '' }

  const send = async <T = Json>(method: string, path: string, body?: unknown) => {
    const response = await server.request(path, {
      method,
      headers: {
        cookie: admin,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    if (!response.ok) {
      throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`)
    }
    return (response.status === 204 ? undefined : await response.json()) as T
  }
  const create = (fields: Json) =>
    send<{ id: string; version: number; path: string }>('POST', '/api/posts', {
      type: 'post',
      meta: {},
      contentAst: doc(paragraph('Body')),
      ...fields,
    })
  const site = async (path: string) => {
    const response = await server.request(`/api/site/page?path=${encodeURIComponent(path)}`)
    expect(response.status).toBe(200)
    return (await response.json()) as SitePage
  }
  const postOf = (page: SitePage) =>
    (
      page.route as {
        post: { contentHtml: string; designed: boolean; templated: boolean; title: string }
      }
    ).post

  beforeAll(async () => {
    server = await startTestServer(
      name,
      {},
      { cache: { store: createMemoryStore({ maxBytes: 8 * 1024 * 1024 }), ttlSeconds: 3600 } },
    )
    await server.setUp()
    admin = await server.signIn(ADMIN.email, ADMIN.password)
    await send('PUT', '/api/settings/site.general', {
      value: {
        title: 'Field Notes',
        tagline: '',
        url: 'https://notes.example',
        locale: 'en',
        direction: 'ltr',
        timezone: 'UTC',
        postsPerPage: 2,
        discourageSearchEngines: false,
      },
    })
    const category = await send<{ id: string }>('POST', '/api/taxonomies/category/terms', {
      name: 'Gardens',
      slug: 'gardens',
    })
    ids.category = category.id
    const garden = await create({
      slug: 'roses',
      title: 'Growing roses',
      excerpt: 'Thorny but worth it',
      contentAst: doc(
        heading(2, 'Soil'),
        paragraph('Roses like rich soil.'),
        heading(3, 'Water'),
        paragraph('Often.'),
      ),
      status: 'published',
      publishedAt: at(30),
    })
    ids.roses = garden.id
    await send('PUT', `/api/posts/${garden.id}/terms`, { termIds: [category.id] })
    const tulips = await create({
      slug: 'tulips',
      title: 'Planting tulips',
      status: 'published',
      publishedAt: at(20),
    })
    ids.tulips = tulips.id
    await send('PUT', `/api/posts/${tulips.id}/terms`, { termIds: [category.id] })
    ids.kitchen = (
      await create({
        slug: 'bread',
        title: 'Baking bread',
        status: 'published',
        publishedAt: at(10),
      })
    ).id
    ids.designed = (
      await create({
        slug: 'designed',
        title: 'Laid out by hand',
        contentAst: doc(section(paragraph('My own sections'))),
        status: 'published',
        publishedAt: at(40),
      })
    ).id
  }, 60_000)
  afterAll(async () => {
    await server?.stop()
  })

  test('without templates, posts and lists are the theme’s, as before', async () => {
    const page = await site('/category/gardens')
    expect(page.parts.main).toBeNull()
    const roses = (await send<{ path: string }>('GET', `/api/posts/${ids.roses}`)).path
    const shown = postOf(await site(roses))
    expect(shown.templated).toBe(false)
    expect(shown.contentHtml).toBe(
      '<h2>Soil</h2><p>Roses like rich soil.</p><h3>Water</h3><p>Often.</p>',
    )
  })

  test('a post template draws every blog post with its details, contents and related posts', async () => {
    await create({
      type: 'part',
      slug: 'single',
      title: 'Blog posts',
      contentAst: doc(
        section(
          { type: 'postTitle', attrs: { level: 1 } },
          { type: 'postMeta', attrs: { date: true, author: false, readingTime: true } },
          { type: 'tableOfContents' },
          { type: 'postContent' },
          { type: 'shareLinks', attrs: { networks: ['email'] } },
          { type: 'postList', attrs: { source: 'related', count: 3 } },
        ),
      ),
      status: 'published',
      publishedAt: at(1),
    })
    const roses = (await send<{ path: string }>('GET', `/api/posts/${ids.roses}`)).path
    const shown = postOf(await site(roses))
    expect(shown.templated).toBe(true)
    expect(shown.designed).toBe(true)
    const html = shown.contentHtml
    expect(html).toContain('<h1 class="of-post-title">Growing roses</h1>')
    expect(html).toContain('1 min read')
    // Its headings have anchors, and the table of contents links to them.
    expect(html).toContain('<h2 id="soil">Soil</h2>')
    expect(html).toContain('<a href="#water">Water</a>')
    expect(html).toContain(`body=${encodeURIComponent(`https://notes.example${roses}`)}`)
    // Related: the other post in the same category, not itself, and not the unrelated one.
    expect(html).toContain('Planting tulips')
    expect(html).not.toContain(`<a href="${roses}">`)
    expect(html).not.toContain('Baking bread')
    // The post's own saved content, as feeds and the API give it, is unchanged.
    expect(
      (await send<{ contentHtml: string }>('GET', `/api/posts/${ids.roses}`)).contentHtml,
    ).toBe('<h2>Soil</h2><p>Roses like rich soil.</p><h3>Water</h3><p>Often.</p>')
  })

  test('a post with no category shows the latest posts as related; a post laid out by hand keeps its own', async () => {
    const bread = (await send<{ path: string }>('GET', `/api/posts/${ids.kitchen}`)).path
    const html = postOf(await site(bread)).contentHtml
    expect(html).toContain('Planting tulips')
    expect(html).not.toContain(`href="${bread}"`)
    const designed = (await send<{ path: string }>('GET', `/api/posts/${ids.designed}`)).path
    const own = postOf(await site(designed))
    expect(own.templated).toBe(false)
    expect(own.contentHtml).toContain('My own sections')
    // Pages aren't blog posts: they keep their own look too.
    const page = await create({
      type: 'page',
      slug: 'about',
      title: 'About',
      status: 'published',
      publishedAt: at(5),
    })
    expect(postOf(await site('/about')).templated).toBe(false)
    expect(page.id).toBeTruthy()
  })

  test('a list template draws every list of posts, with its title and page links', async () => {
    await create({
      type: 'part',
      slug: 'archive',
      title: 'Lists',
      contentAst: doc(
        section(
          { type: 'archiveTitle' },
          { type: 'postList', attrs: { source: 'listing' } },
          { type: 'pagination' },
        ),
      ),
      status: 'published',
      publishedAt: at(1),
    })
    const category = await site('/category/gardens')
    expect(category.parts.main).toContain(
      '<header class="of-archive-title"><p class="of-archive-title__kicker">Categories</p><h1>Gardens</h1></header>',
    )
    expect(category.parts.main).toContain('Growing roses')
    const home = await site('/')
    expect(home.parts.main).toContain('<h1>Field Notes</h1>')
    // Two to a page, so there are page links to the older ones.
    expect(home.parts.main).toContain('href="/page/2" rel="next">Older</a>')
    const second = await site('/page/2')
    expect(second.parts.main).toContain('<span class="of-archive-title__page"> · Page 2</span>')
    // A post is never a list.
    const roses = (await send<{ path: string }>('GET', `/api/posts/${ids.roses}`)).path
    expect((await site(roses)).parts.main).toBeNull()
  })

  test('search finds published posts by their words, a page at a time, kept out of search engines', async () => {
    const found = await site('/search/rose')
    expect(found.route.kind).toBe('search')
    const route = found.route as { query: string; listing: { items: { title: string }[] } }
    expect(route.query).toBe('rose')
    expect(route.listing.items.map((item) => item.title)).toEqual(['Growing roses'])
    expect(found.parts.main).toContain('Search results for “rose”')
    expect(found.parts.main).toContain('1 result')
    expect(found.head).toContainEqual({
      kind: 'meta',
      attribute: 'name',
      key: 'robots',
      content: 'noindex',
    })

    // Words in the content count too, and the case doesn't matter.
    const soil = (await site('/search/RICH%20SOIL')) as SitePage
    expect(soil.route).toEqual({ kind: 'redirect', location: '/search/rich%20soil' })
    const rich = (await site('/search/rich%20soil')).route as { listing: { items: unknown[] } }
    expect(rich.listing.items).toHaveLength(1)

    // Drafts and wildcards find nothing they shouldn't.
    await create({ slug: 'secret-roses', title: 'Secret roses', status: 'draft' })
    expect(
      ((await site('/search/secret')).route as { listing: { totalItems: number } }).listing
        .totalItems,
    ).toBe(0)
    expect(
      ((await site('/search/%25')).route as { listing: { totalItems: number } }).listing.totalItems,
    ).toBe(0)

    // Nothing asked yet; too long; and later pages.
    expect(((await site('/search')).route as { query: string }).query).toBe('')
    expect((await site(`/search/${'a'.repeat(101)}`)).route.kind).toBe('notFound')
    expect((await site('/search/ing/page/2')).route.kind).toBe('search')
  })

  test('search reads a post’s words, never its markup, posts saved before included', async () => {
    const made = await create({
      slug: 'supper',
      title: 'Supper',
      status: 'published',
      // Long ago, so it doesn't push newer posts out of the lists the next tests read.
      publishedAt: '2020-01-01T12:00:00.000Z',
      contentAst: doc({
        type: 'section',
        attrs: { padding: 'large' },
        content: [paragraph('Fish & chips by the harbour')],
      }),
    })
    const total = async (words: string) =>
      (
        (await site(`/search/${encodeURIComponent(words)}`)).route as {
          listing: { totalItems: number }
        }
      ).listing.totalItems
    expect(await total('fish & chips')).toBe(1)
    expect(await total('harbour')).toBe(1)
    // Its classes and its escaped characters' names aren't words in it.
    expect(await total('of-pad-large')).toBe(0)
    expect(await total('amp;')).toBe(0)

    // A post saved before words were kept is searched in its HTML, until the scheduler writes them.
    const { db, schema } = commonQueries(server.handle)
    await db.delete(schema.postSearch).where(eq(schema.postSearch.postId, made.id))
    expect(await total('section__inner')).toBe(1)
    expect(await fillSearchText(server.runtime)).toBe(1)
    expect(await total('of-section__inner')).toBe(0)
    expect(await total('section__inner')).toBe(0)
    expect(await total('by the harbour')).toBe(1)
    expect(await fillSearchText(server.runtime)).toBe(0)

    // Changed, its words change with it.
    const current = await send<{ version: number }>('GET', `/api/posts/${made.id}`)
    await send('PATCH', `/api/posts/${made.id}`, {
      version: current.version,
      contentAst: doc(paragraph('Cod and mushy peas')),
    })
    expect(await total('mushy peas')).toBe(1)
    expect(await total('chips by the')).toBe(0)
  })

  test('a header can show the latest posts and a search box anywhere', async () => {
    await create({
      type: 'part',
      slug: 'header',
      title: 'Header',
      contentAst: doc(
        section(
          { type: 'searchForm' },
          { type: 'postList', attrs: { source: 'recent', count: 1, layout: 'list' } },
        ),
      ),
      status: 'published',
      publishedAt: at(1),
    })
    const page = await site('/search/bread')
    expect(page.parts.header).toContain('value="bread"')
    expect(page.parts.header).toContain('Baking bread')
  })
})
