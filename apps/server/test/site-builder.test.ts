import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { commonQueries } from '@funa-cms/db/common'
import { engineNames } from '@funa-cms/db/testing'
import { defaultThemeLayout, MAX_PREVIEW_LINKS_PER_POST } from '@funa-cms/shared'
import { eq } from 'drizzle-orm'
import { createMemoryStore } from '../src/cache/store'
import { signStylePreview, verifyStylePreview } from '../src/services/previews'
import type { SitePage } from '../src/services/site'
import { ADMIN, startTestServer, type TestServer } from './helpers'

/**
 * The whole site, beyond its pages: a header and footer built with the page builder, a page as the
 * home page with another listing the posts, private links to drafts, and a look tried on under
 * the Theme page before it's saved.
 */
type Json = Record<string, unknown>
const text = (value: string) => ({ type: 'text', text: value })
const doc = (...content: Json[]) => ({ type: 'doc', content })
const paragraph = (value: string) => ({ type: 'paragraph', content: [text(value)] })
const section = (...content: Json[]) => ({ type: 'section', attrs: {}, content })
const now = () => new Date(Date.now() - 1000).toISOString()

describe.each(engineNames)('%s', (name) => {
  let server: TestServer
  let admin = ''
  let editor = ''
  let author = { id: '', cookie: '' }

  const call = (method: string, path: string, cookie: string, body?: unknown) =>
    server.request(path, {
      method,
      headers: {
        cookie,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  const send = async <T = Json>(method: string, path: string, body?: unknown, cookie = admin) => {
    const response = await call(method, path, cookie, body)
    if (!response.ok) {
      throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`)
    }
    return (response.status === 204 ? undefined : await response.json()) as T
  }
  const create = (fields: Json, cookie = admin) =>
    send<{ id: string; version: number; path: string | null }>(
      'POST',
      '/api/posts',
      { type: 'post', contentAst: doc(paragraph('Body')), ...fields },
      cookie,
    )
  const update = async (id: string, fields: Json) => {
    const current = await send<{ version: number }>('GET', `/api/posts/${id}`)
    return send<{ version: number; path: string | null }>('PATCH', `/api/posts/${id}`, {
      version: current.version,
      ...fields,
    })
  }
  const page = async (path: string, query: Record<string, string> = {}) => {
    const params = new URLSearchParams({ path, ...query })
    const response = await server.request(`/api/site/page?${params}`)
    expect(response.status).toBe(200)
    return { page: (await response.json()) as SitePage, headers: response.headers }
  }
  const route = async (path: string) => (await page(path)).page.route as Json & { kind: string }
  const setting = (key: string, value: unknown) => send('PUT', `/api/settings/${key}`, { value })

  beforeAll(async () => {
    server = await startTestServer(
      name,
      {},
      { cache: { store: createMemoryStore({ maxBytes: 8 * 1024 * 1024 }), ttlSeconds: 3600 } },
    )
    await server.setUp()
    admin = await server.signIn(ADMIN.email, ADMIN.password)
    editor = (await server.userWithRole('editor')).cookie
    author = await server.userWithRole('author')
    await setting('site.general', {
      title: 'Field Notes',
      tagline: 'Small things',
      url: 'https://notes.example',
      locale: 'en',
      direction: 'ltr',
      timezone: 'UTC',
      postsPerPage: 2,
      discourageSearchEngines: false,
    })
  }, 60_000)

  afterAll(async () => {
    await server?.stop()
  })

  describe('a header and footer of the site’s own', () => {
    let header = ''

    test('a draft changes nothing; published, it replaces the theme’s, drawn with the site’s details', async () => {
      const about = await create({ type: 'page', slug: 'about', title: 'About', ...published() })
      await setting('nav.menus', {
        primary: [
          {
            id: 'a',
            label: 'About us',
            target: { kind: 'post', postId: about.id },
            openInNewTab: false,
            children: [],
          },
        ],
      })
      const made = await create({
        type: 'part',
        slug: 'header',
        title: 'Header',
        contentAst: doc(
          section(
            { type: 'siteTitle', attrs: { tagline: true } },
            { type: 'siteMenu', attrs: { menu: 'primary' } },
          ),
        ),
      })
      header = made.id
      // A part has no address of its own.
      expect(made.path).toBeNull()
      expect((await page('/')).page.parts).toEqual({ header: null, footer: null, main: null })

      await update(header, published())
      const { parts } = (await page('/about')).page
      expect(parts.footer).toBeNull()
      expect(parts.header).toContain(
        '<a class="of-site-title__name" href="/" rel="home">Field Notes</a><p class="of-site-title__tagline">Small things</p>',
      )
      // The menu's link to a page is its address, marked as current on that page.
      expect(parts.header).toContain('<a href="/about" aria-current="page">About us</a>')
      expect((await page('/')).page.parts.header).toContain('<a href="/about">About us</a>')
    })

    test('follows the settings, though the page is cached', async () => {
      await page('/')
      await setting('site.general', {
        title: 'Field Notes, Renamed',
        tagline: 'Small things',
        url: 'https://notes.example',
        locale: 'en',
        direction: 'ltr',
        timezone: 'UTC',
        postsPerPage: 2,
        discourageSearchEngines: false,
      })
      expect((await page('/')).page.parts.header).toContain('>Field Notes, Renamed</a>')
    })

    test('a footer’s copyright line has this year', async () => {
      await create({
        type: 'part',
        slug: 'footer',
        title: 'Footer',
        contentAst: doc(section({ type: 'copyright', attrs: { text: 'All rights reserved.' } })),
        ...published(),
      })
      const year = new Date().getUTCFullYear()
      expect((await page('/')).page.parts.footer).toContain(
        `<p class="of-copyright">© ${year} Field Notes, Renamed All rights reserved.</p>`,
      )
    })

    test('an empty one leaves the theme’s, and unpublishing gives the theme’s back', async () => {
      await update(header, { contentAst: doc() })
      expect((await page('/')).page.parts.header).toBeNull()
      await update(header, {
        contentAst: doc(section({ type: 'siteTitle' })),
        status: 'draft',
        publishedAt: null,
      })
      expect((await page('/')).page.parts.header).toBeNull()
      await update(header, published())
      expect((await page('/')).page.parts.header).toContain('of-site-title')
    })

    test('there is one of each, named header or footer, and never an address', async () => {
      const response = await call('POST', '/api/posts', admin, {
        type: 'part',
        slug: 'sidebar',
        title: 'Sidebar',
        contentAst: doc(),
      })
      expect(response.status).toBe(400)
      expect(((await response.json()) as { error: { code: string } }).error.code).toBe(
        'invalid_site_part',
      )
      const twice = await call('POST', '/api/posts', admin, {
        type: 'part',
        slug: 'header',
        title: 'Another',
        contentAst: doc(),
      })
      expect(twice.status).toBe(409)
      const renamed = await call('PATCH', `/api/posts/${header}`, admin, {
        version: (await send<{ version: number }>('GET', `/api/posts/${header}`)).version,
        slug: 'banner',
      })
      expect(renamed.status).toBe(400)
      expect((await route('/header')).kind).toBe('notFound')
      expect((await route('/part/header')).kind).toBe('notFound')
    })

    test('only someone who manages the theme can change them', async () => {
      const made = await call('POST', '/api/posts', editor, {
        type: 'part',
        slug: 'footer',
        title: 'Mine',
        contentAst: doc(),
      })
      expect(made.status).toBe(403)
      const current = await send<{ version: number }>('GET', `/api/posts/${header}`)
      const edited = await call('PATCH', `/api/posts/${header}`, editor, {
        version: current.version,
        title: 'Changed',
      })
      expect(edited.status).toBe(403)
      expect((await call('DELETE', `/api/posts/${header}`, editor)).status).toBe(403)
    })
  })

  describe('a page as the home page', () => {
    let home = { id: '', version: 0 }
    let blog = { id: '', version: 0 }

    test('takes the front address once published, and its own address leads there', async () => {
      for (const n of [1, 2, 3]) {
        await create({ slug: `story-${n}`, title: `Story ${n}`, ...published() })
      }
      home = await create({ type: 'page', slug: 'welcome', title: 'Welcome' })
      blog = await create({ type: 'page', slug: 'blog', title: 'Blog', ...published() })
      await setting('site.reading', { homePage: home.id, postsPage: blog.id })

      // Not published yet, so the front address still lists the posts, and so does the blog page,
      // which only lists them once there's a home page.
      expect((await route('/')).kind).toBe('home')
      expect((await route('/blog')).kind).toBe('post')

      await update(home.id, published())
      const front = await route('/')
      expect(front.kind).toBe('post')
      expect((front['post'] as Json)['title']).toBe('Welcome')
      expect((front['post'] as Json)['path']).toBe('/')
      expect(await route('/welcome')).toEqual({ kind: 'redirect', location: '/' })
      expect((await route('/page/2')).kind).toBe('notFound')
      expect((await send<{ path: string }>('GET', `/api/posts/${home.id}`)).path).toBe('/')
      // Listed once in the sitemap, at the front address.
      const pages = await (await server.request('/sitemap.xml?part=posts&type=page&page=1')).text()
      expect(pages).not.toContain('<loc>https://notes.example/</loc>')
      expect(pages).not.toContain('/welcome')
      expect(pages).toContain('<loc>https://notes.example/blog</loc>')
    })

    test('the posts page lists them, a page at a time', async () => {
      const first = await route('/blog')
      expect(first.kind).toBe('home')
      const listing = first['listing'] as { basePath: string; totalPages: number; items: Json[] }
      expect(listing.basePath).toBe('/blog')
      expect(listing.items).toHaveLength(2)
      const second = await route('/blog/page/2')
      expect((second['listing'] as { page: number }).page).toBe(2)
      expect((await route('/blog/page/9')).kind).toBe('notFound')
    })

    test('menus link to the home page at the front address', async () => {
      await setting('nav.menus', {
        primary: [
          {
            id: 'h',
            label: 'Home',
            target: { kind: 'post', postId: home.id },
            openInNewTab: false,
            children: [],
          },
        ],
      })
      expect((await page('/blog')).page.menus['primary']?.[0]?.href).toBe('/')
    })

    test('only pages can be chosen, and not one page for both', async () => {
      const story = await create({ slug: 'not-a-page', title: 'Story', ...published() })
      const wrongType = await call('PUT', '/api/settings/site.reading', admin, {
        value: { homePage: story.id, postsPage: null },
      })
      expect(wrongType.status).toBe(400)
      expect(((await wrongType.json()) as { error: { code: string } }).error.code).toBe(
        'page_not_found',
      )
      const same = await call('PUT', '/api/settings/site.reading', admin, {
        value: { homePage: home.id, postsPage: home.id },
      })
      expect(same.status).toBe(400)
    })

    test('a home page taken back to a draft gives the front address back to the posts', async () => {
      await update(home.id, { status: 'draft', publishedAt: null })
      expect((await route('/')).kind).toBe('home')
      // And without a home page, the posts page is just a page again.
      expect((await route('/blog')).kind).toBe('post')
      await setting('site.reading', { homePage: null, postsPage: null })
      expect((await send<{ path: string }>('GET', `/api/posts/${home.id}`)).path).toBe('/welcome')
    })
  })

  describe('a private link to a draft', () => {
    let draft = { id: '', version: 0 }
    let token = ''

    test('shows the draft to anyone holding it, kept out of caches and search', async () => {
      draft = await create({ type: 'page', slug: 'coming-soon', title: 'Coming soon' })
      expect((await route('/coming-soon')).kind).toBe('notFound')

      const link = await send<{ token: string; url: string; expiresAt: string }>(
        'POST',
        `/api/posts/${draft.id}/preview-links`,
        { days: 3 },
      )
      token = link.token
      expect(link.url).toBe(`https://notes.example/?preview=${token}`)
      const days = (new Date(link.expiresAt).getTime() - Date.now()) / 86_400_000
      expect(days).toBeGreaterThan(2.9)
      expect(days).toBeLessThanOrEqual(3)

      const { page: shown, headers } = await page('/', { preview: token })
      expect(shown.preview).toEqual({ kind: 'draft' })
      expect(shown.route.kind).toBe('post')
      const post = (shown.route as { post: { title: string; path: string } }).post
      expect(post.title).toBe('Coming soon')
      expect(post.path).toBe('/coming-soon')
      expect(headers.get('cache-control')).toBe('private, no-store')
      expect(shown.head).toContainEqual({
        kind: 'meta',
        attribute: 'name',
        key: 'robots',
        content: 'noindex, nofollow',
      })
      // The site's header comes too, as the draft will sit in it.
      expect(shown.parts.header).toContain('of-site-title')
    })

    test('shows the latest saved version, and is listed for those who can edit', async () => {
      await update(draft.id, { title: 'Coming very soon' })
      const { page: shown } = await page('/', { preview: token })
      expect((shown.route as { post: { title: string } }).post.title).toBe('Coming very soon')
      const listed = await send<{ items: { token: string }[] }>(
        'GET',
        `/api/posts/${draft.id}/preview-links`,
      )
      expect(listed.items.map((item) => item.token)).toEqual([token])
    })

    test('stopping it works at once, and a made-up or expired one shows nothing', async () => {
      await send('DELETE', `/api/posts/${draft.id}/preview-links/${token}`)
      const stopped = (await page('/', { preview: token })).page
      expect(stopped.route.kind).toBe('notFound')
      expect(stopped.preview).toEqual({ kind: 'draft' })
      expect((await page('/', { preview: 'x'.repeat(43) })).page.route.kind).toBe('notFound')
      expect((await page('/', { preview: 'short' })).page.route.kind).toBe('notFound')
      const again = await call('DELETE', `/api/posts/${draft.id}/preview-links/${token}`, admin)
      expect(again.status).toBe(404)

      const old = await send<{ token: string }>('POST', `/api/posts/${draft.id}/preview-links`, {})
      const { db, schema } = commonQueries(server.handle)
      await db
        .update(schema.previewLinks)
        .set({ expiresAt: new Date(Date.now() - 1000) })
        .where(eq(schema.previewLinks.token, old.token))
      expect((await page('/', { preview: old.token })).page.route.kind).toBe('notFound')
    })

    test('a post has a handful at most, and expired ones make room', async () => {
      for (let n = 0; n < MAX_PREVIEW_LINKS_PER_POST; n += 1) {
        await send('POST', `/api/posts/${draft.id}/preview-links`, {})
      }
      const over = await call('POST', `/api/posts/${draft.id}/preview-links`, admin, {})
      expect(over.status).toBe(409)
      const tooLong = await call('POST', `/api/posts/${draft.id}/preview-links`, admin, {
        days: 31,
      })
      expect(tooLong.status).toBe(400)
    })

    test('only those who can edit the post can share it', async () => {
      const response = await call('POST', `/api/posts/${draft.id}/preview-links`, author.cookie, {})
      // An author can't even see someone else's draft.
      expect(response.status).toBe(404)
      const own = await create({ type: 'post', slug: 'authors-own', title: 'Mine' }, author.cookie)
      expect(
        (await call('POST', `/api/posts/${own.id}/preview-links`, author.cookie, {})).status,
      ).toBe(201)
      expect((await server.request(`/api/posts/${draft.id}/preview-links`)).status).toBe(401)
      // Reading isn't enough: an author can read a published page, but not share or list its links.
      const live = await create({
        type: 'page',
        slug: 'readable',
        title: 'Readable',
        ...published(),
      })
      expect(
        (await call('POST', `/api/posts/${live.id}/preview-links`, author.cookie, {})).status,
      ).toBe(403)
      expect((await call('GET', `/api/posts/${live.id}/preview-links`, author.cookie)).status).toBe(
        403,
      )
    })

    test('a link goes with its post', async () => {
      const gone = await create({ type: 'page', slug: 'short-lived', title: 'Short-lived' })
      const link = await send<{ token: string }>('POST', `/api/posts/${gone.id}/preview-links`, {})
      await send('DELETE', `/api/posts/${gone.id}`)
      expect((await page('/', { preview: link.token })).page.route.kind).toBe('notFound')
    })

    test('a draft header shows on the page asked for, in place of the live one', async () => {
      const footer = await send<{ items: { id: string; slug: string }[] }>(
        'GET',
        '/api/posts?type=part&limit=10',
      )
      const live = footer.items.find((item) => item.slug === 'footer') as { id: string }
      await update(live.id, {
        status: 'draft',
        publishedAt: null,
        contentAst: doc(section(paragraph('A new footer'))),
      })
      const link = await send<{ token: string }>('POST', `/api/posts/${live.id}/preview-links`, {})
      const shown = (await page('/blog', { preview: link.token })).page
      expect(shown.route.kind).toBe('post')
      expect((shown.route as { post: { title: string } }).post.title).toBe('Blog')
      expect(shown.parts.footer).toContain('A new footer')
      expect((await page('/blog')).page.parts.footer).toBeNull()
    })
  })

  describe('a look tried out on the Theme page', () => {
    test('shows the site in another theme and style, for half an hour, without saving', async () => {
      const response = await call('POST', '/api/site/style-preview', admin, {
        theme: 'harbor',
        options: { palette: 'sunrise', accent: '#123ABC', unknown: 'dropped' },
      })
      expect(response.status).toBe(201)
      const { token, expiresAt } = (await response.json()) as { token: string; expiresAt: string }
      const minutes = (new Date(expiresAt).getTime() - Date.now()) / 60_000
      expect(minutes).toBeGreaterThan(29)
      expect(minutes).toBeLessThanOrEqual(30)

      const { page: shown, headers } = await page('/', { stylePreview: token })
      expect(shown.theme).toEqual({
        slug: 'harbor',
        options: { palette: 'sunrise', accent: '#123ABC' },
        fonts: [],
        layout: defaultThemeLayout,
      })
      expect(shown.preview).toEqual({ kind: 'style' })
      expect(headers.get('cache-control')).toBe('private, no-store')
      // Nothing was saved.
      expect((await page('/')).page.theme.slug).toBe('default')
    })

    test('a forged, altered or stale token is ignored', async () => {
      const { token } = await signStylePreview(server.runtime, { slug: 'folio', options: {} })
      const [payload, signature] = token.split('.') as [string, string]
      const forged = `${Buffer.from(JSON.stringify({ t: 'gazette', o: {}, e: Date.now() + 60_000 })).toString('base64url')}.${signature}`
      for (const bad of [forged, `${payload}.${signature.slice(0, -2)}AA`, `${payload}`, 'a.b.c']) {
        const shown = (await page('/', { stylePreview: bad })).page
        expect(shown.theme.slug).toBe('default')
        expect(shown.preview).toBeNull()
      }
      expect(await verifyStylePreview(server.runtime, token)).toEqual({
        slug: 'folio',
        options: {},
        layout: defaultThemeLayout,
      })
      expect(await verifyStylePreview(server.runtime, token, Date.now() + 31 * 60_000)).toBeNull()
    })

    test('only someone who manages the theme can try one', async () => {
      const response = await call('POST', '/api/site/style-preview', editor, {
        theme: 'harbor',
        options: {},
      })
      expect(response.status).toBe(403)
    })
  })
})

function published() {
  return { status: 'published', publishedAt: now() }
}
