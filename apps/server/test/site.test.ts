import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { engineNames, removeDir } from '@funa-cms/db/testing'
import { defaultThemeLayout, newId } from '@funa-cms/shared'
import { createMemoryStore } from '../src/cache/store'
import { createSharpProcessor } from '../src/media/sharp'
import { createLocalStorage } from '../src/media/storage-local'
import type { SitePage } from '../src/services/site'
import { ADMIN, startTestServer, type TestServer } from './helpers'
import { testPng } from './images'

type Json = Record<string, unknown>
const doc = (text: string) => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
})

describe.each(engineNames)('%s', (name) => {
  let server: TestServer
  let admin = ''
  let dir = ''
  const ids: Record<string, string> = {}
  const tag = newId().slice(-5).toLowerCase()

  const send = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const response = await server.request(path, {
      method,
      headers: {
        cookie: admin,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    if (!response.ok)
      throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`)
    return (response.status === 204 ? undefined : await response.json()) as T
  }
  const create = (fields: Json) =>
    send<{ id: string; version: number }>('POST', '/api/posts', {
      type: 'post',
      contentAst: doc('Body'),
      ...fields,
    })
  const published = (at: string) => ({ status: 'published', publishedAt: at })

  /** What a visitor's theme would get for `path`. */
  const page = async (path: string) => {
    const response = await server.request(`/api/site/page?path=${encodeURIComponent(path)}`)
    expect(response.status).toBe(200)
    return (await response.json()) as SitePage
  }
  const route = async (path: string) => (await page(path)).route as Json & { kind: string }

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'of site '))
    server = await startTestServer(
      name,
      {},
      {
        cache: { store: createMemoryStore({ maxBytes: 8 * 1024 * 1024 }), ttlSeconds: 3600 },
        media: {
          storage: createLocalStorage(dir),
          images: createSharpProcessor({ maxPixels: 4_000_000 }),
        },
      },
    )
    await server.setUp()
    admin = await server.signIn(ADMIN.email, ADMIN.password)

    const form = new FormData()
    form.append('file', new File([await testPng(800, 400)], 'cover.png', { type: 'image/png' }))
    form.append('altText', 'A cover')
    const upload = await server.request('/api/media', {
      method: 'POST',
      headers: { cookie: admin },
      body: form,
    })
    if (upload.status !== 201)
      throw new Error(`Upload failed: ${upload.status} ${await upload.text()}`)
    ids['image'] = ((await upload.json()) as { id: string }).id

    const category = await send<{ id: string }>('POST', '/api/taxonomies/category/terms', {
      name: `Travel ${tag}`,
    })
    const child = await send<{ id: string }>('POST', '/api/taxonomies/category/terms', {
      name: `Ferries ${tag}`,
      parentId: category.id,
    })
    ids['category'] = category.id
    ids['childCategory'] = child.id

    ids['hello'] = (
      await create({
        slug: `hello-${tag}`,
        title: 'Hello',
        featuredImageId: ids['image'],
        ...published('2025-03-15T10:00:00Z'),
      })
    ).id
    await send('PUT', `/api/posts/${ids['hello']}/terms`, { termIds: [category.id] })
    ids['older'] = (
      await create({ slug: `older-${tag}`, title: 'Older', ...published('2024-01-02T10:00:00Z') })
    ).id
    await send('PUT', `/api/posts/${ids['older']}/terms`, { termIds: [child.id] })
    await create({ slug: `draft-${tag}`, title: 'Draft' })
    await create({
      slug: `later-${tag}`,
      title: 'Later',
      status: 'scheduled',
      publishedAt: new Date(Date.now() + 86_400_000).toISOString(),
    })

    ids['about'] = (
      await create({
        type: 'page',
        slug: `about-${tag}`,
        title: 'About',
        ...published('2020-01-01T00:00:00Z'),
      })
    ).id
    ids['team'] = (
      await create({
        type: 'page',
        slug: 'team',
        title: 'Team',
        parentId: ids['about'],
        ...published('2020-01-01T00:00:00Z'),
      })
    ).id
    ids['secret'] = (await create({ type: 'page', slug: `secret-${tag}`, title: 'Secret' })).id
  }, 60_000)

  afterAll(async () => {
    await server.stop()
    await removeDir(dir)
  })

  test('the home page lists published posts, newest first, with bylines and images', async () => {
    const result = await page('/')
    expect(result.site.title).toBe('My Site')
    expect(result.route.kind).toBe('home')
    const listing = (
      result.route as unknown as { listing: { items: Json[]; page: number; totalPages: number } }
    ).listing
    const titles = listing.items.map((item) => item['title'])
    expect(titles.indexOf('Hello')).toBeLessThan(titles.indexOf('Older'))
    expect(titles).not.toContain('Draft')
    expect(titles).not.toContain('Later')
    const hello = listing.items.find((item) => item['title'] === 'Hello') as Json & {
      author: { name: string; path: string }
      featuredImage: { url: string; alt: string }
    }
    expect(hello['path']).toBe(`/2025/03/hello-${tag}`)
    expect(hello.author.name).toBe(ADMIN.name)
    expect(hello.author.path).toMatch(/^\/author\/[0-9A-Z]{26}$/)
    expect(hello.featuredImage.alt).toBe('A cover')
    expect(hello.featuredImage.url).toContain('/media/')
  })

  test('a post is found at its dated address, with its terms and comment state', async () => {
    const result = await route(`/2025/03/hello-${tag}`)
    expect(result.kind).toBe('post')
    const post = result['post'] as Json & { terms: Json[] }
    expect(post['contentHtml']).toBe('<p>Body</p>')
    expect(post['commentsOpen']).toBe(true)
    expect(post.terms).toEqual([
      {
        taxonomy: 'category',
        taxonomyName: 'Categories',
        name: `Travel ${tag}`,
        slug: `travel-${tag}`,
        path: `/category/travel-${tag}`,
      },
    ])
  })

  test('the theme gets the site’s palette, fonts and accent, without anything unusable', async () => {
    await send('PUT', '/api/settings/theme.active', {
      value: {
        slug: 'harbor',
        options: { palette: 'sunrise', font: 'Not An Id', accent: '#AA3300', extra: 'theirs' },
      },
    })
    try {
      expect((await page('/')).theme).toEqual({
        slug: 'harbor',
        options: { palette: 'sunrise', accent: '#AA3300' },
        fonts: [],
        layout: defaultThemeLayout,
      })
    } finally {
      await send('PUT', '/api/settings/theme.active', { value: { slug: 'default', options: {} } })
    }
  })

  test('a page laid out in sections says so, with a background image as a picture', async () => {
    const cover = ids['image'] ?? ''
    await create({
      type: 'page',
      slug: `designed-${tag}`,
      title: 'Designed',
      ...published('2025-03-01T10:00:00Z'),
      contentAst: {
        type: 'doc',
        content: [
          {
            type: 'section',
            attrs: { width: 'full', backgroundSrc: '/media/x.png', backgroundMediaId: cover },
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Over it' }] }],
          },
        ],
      },
    })
    const designed = (await route(`/designed-${tag}`))['post'] as Json
    expect(designed['designed']).toBe(true)
    expect(designed['contentHtml']).toContain(
      '<section class="of-section of-section--full of-pad-medium of-section--image of-on-light">',
    )
    // The background is the uploaded image, offered in its resized copies.
    expect(designed['contentHtml']).toContain(
      '<div class="of-section__media" aria-hidden="true"><picture><source',
    )
    const plain = (await route(`/2025/03/hello-${tag}`))['post'] as Json
    expect(plain['designed']).toBe(false)
  })

  test('any other spelling of an address redirects to the one true address', async () => {
    const canonical = `/2025/03/hello-${tag}`
    for (const path of [`/2024/01/hello-${tag}`, `/2025/03/HELLO-${tag}`, `${canonical}/`]) {
      expect({ path, route: await route(path) }).toEqual({
        path,
        route: { kind: 'redirect', location: canonical },
      })
    }
    expect(await route('/page/1')).toEqual({ kind: 'redirect', location: '/' })
    expect(await route(`/category/travel-${tag}/`)).toEqual({
      kind: 'redirect',
      location: `/category/travel-${tag}`,
    })
  })

  test('pages nest under their parents, and only published ones are found', async () => {
    expect((await route(`/about-${tag}`)).kind).toBe('post')
    const team = await route(`/about-${tag}/team`)
    expect((team['post'] as Json)['path']).toBe(`/about-${tag}/team`)
    expect((await route('/team')).kind).toBe('notFound')
    expect((await route(`/secret-${tag}`)).kind).toBe('notFound')
    expect((await route(`/2025/03/draft-${tag}`)).kind).toBe('notFound')
    expect((await route('/nothing/here/at/all')).kind).toBe('notFound')
    expect((await route('/%E0%A4%A')).kind).toBe('notFound')
  })

  test('a category lists its posts and those of the categories inside it', async () => {
    const parent = await route(`/category/travel-${tag}`)
    expect(parent.kind).toBe('term')
    const titles = (parent['listing'] as { items: Json[] }).items.map((item) => item['title'])
    expect(titles).toEqual(['Hello', 'Older'])
    const child = await route(`/category/ferries-${tag}`)
    expect((child['listing'] as { items: Json[] }).items.map((item) => item['title'])).toEqual([
      'Older',
    ])
    expect((await route('/category/nowhere')).kind).toBe('notFound')
  })

  test('an author’s page lists their posts, and accepts the id in any case', async () => {
    const home = await page('/')
    const author = ((
      home.route as unknown as { listing: { items: { author: { path: string } }[] } }
    ).listing.items[0]?.author.path ?? '') as string
    const result = await route(author)
    expect(result.kind).toBe('author')
    expect((result['author'] as Json)['name']).toBe(ADMIN.name)
    expect(await route(author.toLowerCase())).toEqual({ kind: 'redirect', location: author })
  })

  test('listings are paged by the site’s posts-per-page setting', async () => {
    const general = await send<{ value: Json }>('GET', '/api/settings/site.general')
    await send('PUT', '/api/settings/site.general', {
      value: { ...general.value, postsPerPage: 1 },
    })
    try {
      const first = await route('/')
      const listing = first['listing'] as { items: Json[]; totalPages: number }
      expect(listing.items.length).toBe(1)
      expect(listing.totalPages).toBeGreaterThanOrEqual(2)
      const second = await route('/page/2')
      expect((second['listing'] as { page: number }).page).toBe(2)
      expect((await route(`/page/${listing.totalPages + 1}`)).kind).toBe('notFound')
      expect((await route('/page/abc')).kind).toBe('notFound')
      expect((await route(`/category/travel-${tag}/page/2`)).kind).toBe('term')
    } finally {
      await send('PUT', '/api/settings/site.general', { value: general.value })
    }
  })

  test('menus get real links, and an unpublished page gives way to what was under it', async () => {
    const item = (label: string, target: Json, children: Json[] = []) => ({
      id: newId(),
      label,
      target,
      openInNewTab: false,
      children,
    })
    await send('PUT', '/api/settings/nav.menus', {
      value: {
        primary: [
          item('About us', { kind: 'post', postId: ids['about'] }, [
            item('Our team', { kind: 'post', postId: ids['team'] }),
          ]),
          item('Hidden', { kind: 'post', postId: ids['secret'] }, [
            item('Shop', { kind: 'url', url: 'https://shop.example.com' }),
          ]),
        ],
      },
    })
    const { menus } = await page('/')
    expect(menus['primary']).toEqual([
      {
        label: 'About us',
        href: `/about-${tag}`,
        openInNewTab: false,
        children: [
          { label: 'Our team', href: `/about-${tag}/team`, openInNewTab: false, children: [] },
        ],
      },
      { label: 'Shop', href: 'https://shop.example.com', openInNewTab: false, children: [] },
    ])
  })

  test('pages can’t take an address the site already uses', async () => {
    for (const slug of ['author', 'category', 'page', 'feed']) {
      const response = await server.request('/api/posts', {
        method: 'POST',
        headers: { cookie: admin, 'content-type': 'application/json' },
        body: JSON.stringify({ type: 'page', slug, title: slug, contentAst: doc('x') }),
      })
      expect({
        slug,
        code: ((await response.json()) as { error: { code: string } }).error.code,
      }).toEqual({
        slug,
        code: 'slug_reserved',
      })
    }
    // Beneath another page, the same slug is fine.
    await create({ type: 'page', slug: 'author', title: 'Nested', parentId: ids['about'] })
  })

  test('renaming a parent page moves its children, at once', async () => {
    const parent = await create({
      type: 'page',
      slug: `company-${tag}`,
      title: 'Company',
      ...published('2020-01-01T00:00:00Z'),
    })
    await create({
      type: 'page',
      slug: 'jobs',
      title: 'Jobs',
      parentId: parent.id,
      ...published('2020-01-01T00:00:00Z'),
    })
    expect((await route(`/company-${tag}/jobs`)).kind).toBe('post')
    await send('PATCH', `/api/posts/${parent.id}`, { version: parent.version, slug: `firm-${tag}` })
    expect((await route(`/company-${tag}/jobs`)).kind).toBe('notFound')
    expect((await route(`/firm-${tag}/jobs`)).kind).toBe('post')
  })

  test('cards carry each post’s main category and reading time; pages carry neither', async () => {
    const home = await page('/')
    const items = (home.route as unknown as { listing: { items: Json[] } }).listing.items
    const hello = items.find((item) => item['title'] === 'Hello')
    const older = items.find((item) => item['title'] === 'Older')
    expect(hello?.['category']).toEqual({
      name: `Travel ${tag}`,
      path: `/category/travel-${tag}`,
    })
    // A post in a sub-category is labelled with that one, the one it was put in.
    expect(older?.['category']).toEqual({
      name: `Ferries ${tag}`,
      path: `/category/ferries-${tag}`,
    })
    expect(hello?.['readingMinutes']).toBe(1)
    const about = await route(`/about-${tag}`)
    expect((about['post'] as Json)['category']).toBeNull()
    expect(about['related']).toEqual([])
    expect(about['previous']).toBeNull()
    expect(about['next']).toBeNull()
  })

  test('a post links on to related posts and the posts before and after it', async () => {
    const sailing = await send<{ id: string }>('POST', '/api/taxonomies/category/terms', {
      name: `Sailing ${tag}`,
    })
    const words = Array.from({ length: 450 }, (_, index) => `word${index}`).join(' ')
    const knots = await create({
      slug: `knots-${tag}`,
      title: 'Knots',
      contentAst: doc(words),
      ...published('2019-06-01T10:00:00Z'),
    })
    const tides = await create({
      slug: `tides-${tag}`,
      title: 'Tides',
      ...published('2019-06-02T10:00:00Z'),
    })
    const charts = await create({
      slug: `charts-${tag}`,
      title: 'Charts',
      ...published('2019-06-03T10:00:00Z'),
    })
    const unpublished = await create({ slug: `rigging-${tag}`, title: 'Rigging' })
    for (const each of [knots, tides, charts, unpublished]) {
      await send('PUT', `/api/posts/${each.id}/terms`, { termIds: [sailing.id] })
    }

    const shown = await route(`/2019/06/tides-${tag}`)
    const titles = (list: unknown) => (list as Json[]).map((item) => item['title'])
    // Newest first, never the post itself, never a draft.
    expect(titles(shown['related'])).toEqual(['Charts', 'Knots'])
    expect((shown['previous'] as Json)['title']).toBe('Knots')
    expect((shown['next'] as Json)['title']).toBe('Charts')
    expect((shown['previous'] as Json)['readingMinutes']).toBe(3)
    expect((shown['post'] as Json)['category']).toEqual({
      name: `Sailing ${tag}`,
      path: `/category/sailing-${tag}`,
    })

    // Every page carries the latest posts, leaving out the one shown, and the busiest categories.
    const tidesPage = await page(`/2019/06/tides-${tag}`)
    expect(tidesPage.recent.length).toBeLessThanOrEqual(4)
    expect(tidesPage.recent.map((item) => item.id)).not.toContain(tides.id)
    const topics = (await page('/')).topics
    expect(topics.length).toBeLessThanOrEqual(8)
    // The draft isn't counted.
    expect(topics[0]).toEqual({
      name: `Sailing ${tag}`,
      path: `/category/sailing-${tag}`,
      count: 3,
    })
  })

  test('the logo and social links set under Theme reach the theme, checked first', async () => {
    const empty = await page('/')
    expect(empty.site.logo).toBeNull()
    expect(empty.site.social).toEqual([])

    await send('PUT', '/api/settings/site.logo', {
      value: { mediaId: ids['image'], showTitle: true },
    })
    await send('PUT', '/api/settings/site.social', {
      value: {
        links: [
          { network: 'instagram', url: 'https://www.instagram.com/harbour' },
          { network: 'email', url: 'mailto:hello@harbour.example' },
          { network: 'rss', url: '/feed' },
        ],
      },
    })
    const result = await page('/')
    expect(result.site.logo?.showTitle).toBe(true)
    expect(result.site.logo?.image.url).toContain('/media/')
    expect(result.site.logo?.image.alt).toBe('A cover')
    expect(result.site.social).toEqual([
      { network: 'instagram', name: 'Instagram', url: 'https://www.instagram.com/harbour' },
      { network: 'email', name: 'Email', url: 'mailto:hello@harbour.example' },
      { network: 'rss', name: 'RSS feed', url: '/feed' },
    ])

    const put = (key: string, value: unknown, cookie = admin) =>
      server.request(`/api/settings/${key}`, {
        method: 'PUT',
        headers: { cookie, 'content-type': 'application/json' },
        body: JSON.stringify({ value }),
      })
    const codeOf = async (response: Response) =>
      ((await response.json()) as { error: { code: string } }).error.code
    const missing = await put('site.logo', { mediaId: newId(), showTitle: false })
    expect(missing.status).toBe(400)
    expect(await codeOf(missing)).toBe('logo_not_found')
    for (const links of [
      [{ network: 'x', url: 'javascript:alert(1)' }],
      [{ network: 'email', url: 'https://not-mail.example' }],
      [
        { network: 'x', url: 'https://x.com/a' },
        { network: 'x', url: 'https://x.com/b' },
      ],
      [{ network: 'myspace', url: 'https://myspace.com/a' }],
    ]) {
      expect((await put('site.social', { links })).status).toBe(400)
    }
    const editor = await server.userWithRole('editor')
    expect(
      (await put('site.logo', { mediaId: null, showTitle: false }, editor.cookie)).status,
    ).toBe(403)
    expect((await put('site.social', { links: [] }, editor.cookie)).status).toBe(403)

    await send('PUT', '/api/settings/site.logo', { value: { mediaId: null, showTitle: false } })
    expect((await page('/')).site.logo).toBeNull()
  })
})
