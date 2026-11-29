import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { MetaTag } from '@funa-cms/core-sdk'
import { engineNames, removeDir } from '@funa-cms/db/testing'
import { newId } from '@funa-cms/shared'
import { createApp } from '../src/app'
import { createMemoryStore } from '../src/cache/store'
import { createSharpProcessor } from '../src/media/sharp'
import { createLocalStorage } from '../src/media/storage-local'
import { absolutizeHtml, cdata, xmlText } from '../src/services/discovery'
import { openGraphLocale, socialImage, summarize, textOf } from '../src/services/seo'
import { startTestServer, type TestServer } from './helpers'
import { testPng } from './images'

type Json = Record<string, unknown>
const ORIGIN = 'http://localhost:3000'
const doc = (...content: Json[]) => ({ type: 'doc', content })
const paragraph = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] })

/** The value of one kind of tag, for short assertions. */
const metaOf = (tags: MetaTag[], key: string) =>
  tags
    .filter((tag) => tag.kind === 'meta' && tag.key === key)
    .map((tag) => (tag as { content: string }).content)
const titleOf = (tags: MetaTag[]) => tags.find((tag) => tag.kind === 'title')?.text
const linksOf = (tags: MetaTag[], rel: string) =>
  tags
    .filter((tag) => tag.kind === 'link' && tag.rel === rel)
    .map((tag) => (tag as { href: string }).href)
const jsonLdOf = (tags: MetaTag[]) =>
  tags.filter((tag) => tag.kind === 'jsonld').map((tag) => (tag as { data: Json }).data)

describe('helpers', () => {
  test('descriptions are plain words, cut at a word with an ellipsis', () => {
    expect(textOf('<p>One &amp; <strong>two</strong></p><script>x()</script><p>three</p>')).toBe(
      'One & two three',
    )
    expect(summarize('short')).toBe('short')
    const long = 'word '.repeat(100)
    const cut = summarize(long)
    expect(cut.length).toBeLessThanOrEqual(160)
    expect(cut.endsWith('word…')).toBe(true)
  })

  test('OpenGraph locales use underscores and keep only a region', () => {
    expect(openGraphLocale('en')).toBe('en')
    expect(openGraphLocale('fr-CA')).toBe('fr_CA')
    expect(openGraphLocale('zh-Hant-TW')).toBe('zh_TW')
    expect(openGraphLocale('es-419')).toBe('es_419')
  })

  test('shared images avoid AVIF and come as close to 1200 wide as there is', () => {
    const image = {
      url: '/media/a.png',
      width: 3000,
      height: 1500,
      alt: '',
      variants: [
        { format: 'avif', width: 1280, height: 640, url: '/a-1280.avif' },
        { format: 'webp', width: 640, height: 320, url: '/a-640.webp' },
        { format: 'webp', width: 1280, height: 640, url: '/a-1280.webp' },
        { format: 'webp', width: 320, height: 160, url: '/a-320.webp' },
      ],
    }
    expect(socialImage(image)).toEqual({ url: '/a-1280.webp', width: 1280, height: 640 })
    expect(
      socialImage({ ...image, variants: [image.variants[3] as (typeof image.variants)[number]] }),
    ).toEqual({
      url: '/media/a.png',
      width: 3000,
      height: 1500,
    })
  })

  test('XML text is escaped, stripped of what XML forbids, and CDATA can’t be closed early', () => {
    expect(xmlText('a & b < c "d" \u0000\u0008e')).toBe('a &amp; b &lt; c &quot;d&quot; e')
    expect(cdata('x ]]> y')).toBe('<![CDATA[x ]]]]><![CDATA[> y]]>')
    // A lone half of a surrogate pair is dropped; a whole pair is kept.
    expect(xmlText('\uD800ok \u{1F600}')).toBe('ok \u{1F600}')
  })

  test('addresses in feed content are made absolute, other sites’ left alone', () => {
    const html =
      '<a href="/about">a</a><img src="/media/a.png" srcset="/media/a-320.webp 320w, https://cdn.example/b.webp 640w"><a href="//other.example/x">b</a><a href="https://x.example/">c</a>'
    expect(absolutizeHtml(html, 'https://site.example')).toBe(
      '<a href="https://site.example/about">a</a><img src="https://site.example/media/a.png" srcset="https://site.example/media/a-320.webp 320w, https://cdn.example/b.webp 640w"><a href="//other.example/x">b</a><a href="https://x.example/">c</a>',
    )
  })
})

describe.each(engineNames)('%s', (name) => {
  let server: TestServer
  let admin = ''
  let dir = ''
  let authorId = ''
  let imageId = ''
  let otherImageId = ''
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
  type Created = { id: string; version: number; path: string | null }
  const create = (fields: Json) =>
    send<Created>('POST', '/api/posts', {
      type: 'post',
      contentAst: doc(paragraph('Body')),
      ...fields,
    })
  const published = (at = '2025-06-01T10:00:00Z') => ({ status: 'published', publishedAt: at })
  const headAt = async (path: string) => {
    const response = await server.request(`/api/site/page?path=${encodeURIComponent(path)}`)
    expect(response.status).toBe(200)
    return ((await response.json()) as { head: MetaTag[] }).head
  }
  const upload = async (width: number, height: number, alt: string) => {
    const form = new FormData()
    form.append(
      'file',
      new File([await testPng(width, height)], 'image.png', { type: 'image/png' }),
    )
    form.append('altText', alt)
    const response = await server.request('/api/media', {
      method: 'POST',
      headers: { cookie: admin },
      body: form,
    })
    if (response.status !== 201) throw new Error(`Upload failed: ${response.status}`)
    return ((await response.json()) as { id: string }).id
  }
  const get = (path: string) => server.request(path)

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'of seo '))
    server = await startTestServer(
      name,
      {},
      {
        cache: { store: createMemoryStore({ maxBytes: 8 * 1024 * 1024 }), ttlSeconds: 3600 },
        media: {
          storage: createLocalStorage(dir),
          images: createSharpProcessor({ maxPixels: 8_000_000 }),
        },
      },
    )
    await server.setUp()
    admin = await server.signIn('ada@example.com', 'correct horse battery')
    authorId = (await send<{ id: string }>('GET', '/api/me')).id
    imageId = await upload(1600, 800, 'A harbour')
    otherImageId = await upload(1300, 700, 'Chosen for sharing')
  }, 60_000)

  afterAll(async () => {
    await server.stop()
    await removeDir(dir)
  })

  describe('head tags', () => {
    test('the home page names the site, points at itself and its feed, and says it’s a website', async () => {
      const head = await headAt('/')
      expect(titleOf(head)).toBe('My Site')
      expect(linksOf(head, 'canonical')).toEqual([`${ORIGIN}/`])
      expect(metaOf(head, 'og:type')).toEqual(['website'])
      expect(metaOf(head, 'og:site_name')).toEqual(['My Site'])
      expect(metaOf(head, 'og:locale')).toEqual(['en'])
      expect(metaOf(head, 'robots')).toEqual([])
      expect(linksOf(head, 'alternate')).toEqual([`${ORIGIN}/feed`])
      expect(jsonLdOf(head)).toEqual([
        {
          '@context': 'https://schema.org',
          '@type': 'WebSite',
          name: 'My Site',
          url: `${ORIGIN}/`,
        },
      ])
    })

    test('a post is an article, described by its excerpt, shown with its featured image', async () => {
      const post = await create({
        slug: `harbour-${tag}`,
        title: 'The harbour',
        excerpt: 'Boats, mostly.',
        featuredImageId: imageId,
        ...published(),
      })
      const category = await send<{ id: string }>('POST', '/api/taxonomies/category/terms', {
        name: `Sea ${tag}`,
      })
      await send('PUT', `/api/posts/${post.id}/terms`, { termIds: [category.id] })
      const head = await headAt(post.path as string)
      expect(titleOf(head)).toBe('The harbour – My Site')
      expect(metaOf(head, 'description')).toEqual(['Boats, mostly.'])
      expect(metaOf(head, 'og:title')).toEqual(['The harbour'])
      expect(metaOf(head, 'og:type')).toEqual(['article'])
      expect(linksOf(head, 'canonical')).toEqual([`${ORIGIN}${post.path}`])
      expect(metaOf(head, 'article:published_time')).toEqual(['2025-06-01T10:00:00.000Z'])
      expect(metaOf(head, 'article:section')).toEqual([`Sea ${tag}`])
      // The 1280-wide WebP copy: closest to 1200 in a format social sites read.
      expect(metaOf(head, 'og:image')[0]).toMatch(new RegExp(`^${ORIGIN}/media/.*-1280w\\.webp$`))
      expect(metaOf(head, 'og:image:width')).toEqual(['1280'])
      expect(metaOf(head, 'og:image:alt')).toEqual(['A harbour'])
      expect(metaOf(head, 'twitter:card')).toEqual(['summary_large_image'])
      const [article] = jsonLdOf(head)
      expect(article).toMatchObject({
        '@type': 'BlogPosting',
        headline: 'The harbour',
        datePublished: '2025-06-01T10:00:00.000Z',
        author: { '@type': 'Person', name: 'Ada', url: `${ORIGIN}/author/${authorId}` },
      })
    })

    test('without an excerpt, the description is the start of the text', async () => {
      const words = 'Lorem ipsum dolor sit amet '.repeat(20)
      const post = await create({
        slug: `wordy-${tag}`,
        title: 'Wordy',
        contentAst: doc(paragraph(words)),
        ...published(),
      })
      const [description] = metaOf(await headAt(post.path as string), 'description')
      expect(description?.startsWith('Lorem ipsum dolor sit amet Lorem')).toBe(true)
      expect(description?.endsWith('…')).toBe(true)
      expect(description?.length).toBeLessThanOrEqual(160)
      expect(metaOf(await headAt(post.path as string), 'twitter:card')).toEqual(['summary'])
    })

    test('a post’s own SEO settings win: title, description, canonical, noindex, sharing image', async () => {
      const post = await create({
        slug: `tuned-${tag}`,
        title: 'Tuned',
        featuredImageId: imageId,
        meta: {
          seo: {
            title: 'A better title',
            description: 'Chosen words',
            canonicalUrl: 'https://elsewhere.example/original',
            noIndex: true,
            ogImageId: otherImageId,
          },
        },
        ...published(),
      })
      const head = await headAt(post.path as string)
      expect(titleOf(head)).toBe('A better title')
      expect(metaOf(head, 'og:title')).toEqual(['A better title'])
      expect(metaOf(head, 'description')).toEqual(['Chosen words'])
      expect(linksOf(head, 'canonical')).toEqual(['https://elsewhere.example/original'])
      expect(metaOf(head, 'robots')).toEqual(['noindex'])
      expect(metaOf(head, 'og:image:alt')).toEqual(['Chosen for sharing'])
    })

    test('a category names itself and its page, and offers its own feed', async () => {
      const category = await send<{ id: string; slug: string }>(
        'POST',
        '/api/taxonomies/category/terms',
        {
          name: `Rivers ${tag}`,
          description: 'Running water',
        },
      )
      const general = await send<{ value: Json }>('GET', '/api/settings/site.general')
      await send('PUT', '/api/settings/site.general', {
        value: { ...general.value, postsPerPage: 1 },
      })
      try {
        for (const n of [1, 2]) {
          const post = await create({
            slug: `river-${n}-${tag}`,
            title: `River ${n}`,
            ...published(),
          })
          await send('PUT', `/api/posts/${post.id}/terms`, { termIds: [category.id] })
        }
        const first = await headAt(`/category/${category.slug}`)
        expect(titleOf(first)).toBe(`Rivers ${tag} – My Site`)
        expect(metaOf(first, 'description')).toEqual(['Running water'])
        expect(linksOf(first, 'alternate')).toEqual([
          `${ORIGIN}/feed`,
          `${ORIGIN}/category/${category.slug}/feed`,
        ])
        const second = await headAt(`/category/${category.slug}/page/2`)
        expect(titleOf(second)).toBe(`Rivers ${tag}, page 2 – My Site`)
        expect(linksOf(second, 'canonical')).toEqual([`${ORIGIN}/category/${category.slug}/page/2`])
      } finally {
        await send('PUT', '/api/settings/site.general', { value: general.value })
      }
    })

    test('a missing page asks not to be indexed and claims no address', async () => {
      const head = await headAt(`/nothing-${tag}`)
      expect(titleOf(head)).toBe('Page not found – My Site')
      expect(metaOf(head, 'robots')).toEqual(['noindex'])
      expect(linksOf(head, 'canonical')).toEqual([])
    })

    test('plugins can change the tags, and what they return is checked', async () => {
      const add = (tags: MetaTag[]) => [
        ...tags,
        { kind: 'meta', attribute: 'name', key: 'plugin', content: 'here' } as MetaTag,
      ]
      server.runtime.hooks.addFilter('seo:metaTags', add)
      try {
        expect(metaOf(await headAt(`/plugin-${tag}`), 'plugin')).toEqual(['here'])
      } finally {
        server.runtime.hooks.removeFilter('seo:metaTags', add)
      }
    })
  })

  describe('feeds', () => {
    test('the site feed lists published blog posts, newest first, with absolute addresses', async () => {
      const older = await create({
        slug: `feed-old-${tag}`,
        title: 'Old & gold',
        excerpt: 'Before',
        ...published('2026-01-02T00:00:00Z'),
      })
      const newer = await create({
        slug: `feed-new-${tag}`,
        title: 'New',
        contentAst: doc(paragraph('Has ]]> in it'), {
          type: 'image',
          attrs: { src: '/media/x.png', alt: 'x' },
        }),
        ...published('2026-01-03T00:00:00Z'),
      })
      // Scheduled far ahead, so it would come first if anything unpublished got in.
      await create({
        slug: `feed-later-${tag}`,
        title: 'Draft only',
        status: 'scheduled',
        publishedAt: '2099-01-01T00:00:00Z',
      })
      await create({
        type: 'page',
        slug: `feed-page-${tag}`,
        title: 'A page',
        ...published('2026-01-04T00:00:00Z'),
      })

      const response = await get('/feed')
      expect(response.status).toBe(200)
      expect(response.headers.get('content-type')).toBe('application/rss+xml; charset=utf-8')
      const xml = await response.text()
      expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"')).toBe(
        true,
      )
      expect(xml).toContain(
        `<atom:link href="${ORIGIN}/feed" rel="self" type="application/rss+xml"/>`,
      )
      expect(xml).not.toContain('Draft only')
      expect(xml).not.toContain('A page')
      expect(xml.indexOf(`<guid isPermaLink="false">${newer.id}</guid>`)).toBeLessThan(
        xml.indexOf(`<guid isPermaLink="false">${older.id}</guid>`),
      )
      expect(xml).toContain('<title>Old &amp; gold</title>')
      expect(xml).toContain(`<link>${ORIGIN}${older.path}</link>`)
      expect(xml).toContain('<pubDate>Sat, 03 Jan 2026 00:00:00 GMT</pubDate>')
      expect(xml).toContain('<dc:creator><![CDATA[Ada]]></dc:creator>')
      expect(xml).toContain(`src="${ORIGIN}/media/x.png"`)
      expect(xml).toContain('Has ]]]]><![CDATA[> in it')
    })

    test('a new post shows in the feed at once, though the feed was cached', async () => {
      await get('/feed')
      expect((await get('/feed')).headers.get('x-cache')).toBe('hit')
      const post = await create({
        slug: `fresh-feed-${tag}`,
        title: `Fresh ${tag}`,
        ...published('2026-02-01T00:00:00Z'),
      })
      const xml = await (await get('/feed')).text()
      expect(xml).toContain(`<guid isPermaLink="false">${post.id}</guid>`)
    })

    test('categories and authors have feeds; anything else of that shape is left for the site', async () => {
      const term = await send<{ id: string; slug: string }>(
        'POST',
        '/api/taxonomies/category/terms',
        {
          name: `Tides ${tag}`,
        },
      )
      const post = await create({
        slug: `tide-${tag}`,
        title: 'Tide',
        ...published('2026-03-01T00:00:00Z'),
      })
      await send('PUT', `/api/posts/${post.id}/terms`, { termIds: [term.id] })
      const termFeed = await (await get(`/category/${term.slug}/feed`)).text()
      expect(termFeed).toContain(`<title>My Site – Tides ${tag}</title>`)
      expect(termFeed).toContain(`<guid isPermaLink="false">${post.id}</guid>`)
      expect(termFeed).toContain('<category><![CDATA[Tides')

      const authorFeed = await get(`/author/${authorId.toLowerCase()}/feed`)
      expect(authorFeed.status).toBe(200)
      expect(await authorFeed.text()).toContain(`<guid isPermaLink="false">${post.id}</guid>`)
      expect((await get(`/author/${newId()}/feed`)).status).toBe(404)

      // No site renderer in these tests, so what's left for the website is a plain 404 here.
      expect((await get(`/category/nowhere-${tag}/feed`)).headers.get('content-type')).toContain(
        'json',
      )
      expect((await get('/about/team/feed')).headers.get('content-type')).toContain('json')
    })
  })

  test('feed-shaped addresses that aren’t feeds reach the website; real feeds never do', async () => {
    const seen: string[] = []
    const app = createApp({
      config: server.config,
      getRuntime: async () => server.runtime,
      site: {
        render: async (request) => {
          seen.push(new URL(request.url).pathname)
          return new Response('from the website')
        },
      },
    })
    const fetchPath = (path: string) => app.fetch(new Request(`${ORIGIN}${path}`))
    expect(await (await fetchPath('/about/team/feed')).text()).toBe('from the website')
    expect(await (await fetchPath(`/category/nowhere-${tag}/feed`)).text()).toBe('from the website')
    expect((await fetchPath('/feed')).headers.get('content-type')).toContain('rss')
    expect((await fetchPath('/robots.txt')).headers.get('content-type')).toContain('text/plain')
    expect(seen).toEqual(['/about/team/feed', `/category/nowhere-${tag}/feed`])
  })
  describe('sitemaps and robots.txt', () => {
    test('the index lists every part, and each part lists what search engines should find', async () => {
      const visible = await create({ slug: `mapped-${tag}`, title: 'Mapped', ...published() })
      const hidden = await create({
        slug: `unmapped-${tag}`,
        title: 'Hidden',
        meta: { seo: { noIndex: true } },
        ...published(),
      })
      const elsewhere = await create({
        slug: `copied-${tag}`,
        title: 'Copied',
        meta: { seo: { canonicalUrl: 'https://original.example/post' } },
        ...published(),
      })
      const draft = await create({ slug: `draft-map-${tag}`, title: 'Draft' })
      const page = await create({
        type: 'page',
        slug: `mapped-page-${tag}`,
        title: 'Page',
        ...published(),
      })
      const emptyTerm = await send<{ slug: string }>('POST', '/api/taxonomies/tag/terms', {
        name: `Unused ${tag}`,
      })

      const mappedTerm = await send<{ id: string; slug: string }>(
        'POST',
        '/api/taxonomies/category/terms',
        {
          name: `Mapped ${tag}`,
        },
      )
      await send('PUT', `/api/posts/${visible.id}/terms`, { termIds: [mappedTerm.id] })
      const index = await get('/sitemap.xml')
      expect(index.status).toBe(200)
      expect(index.headers.get('content-type')).toBe('application/xml; charset=utf-8')
      const indexXml = await index.text()
      expect(indexXml).toContain(
        '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
      )
      expect(indexXml).toContain(`<loc>${ORIGIN}/sitemap.xml?part=home</loc>`)
      expect(indexXml).toContain(
        `<loc>${ORIGIN}/sitemap.xml?part=posts&amp;type=post&amp;page=1</loc>`,
      )
      expect(indexXml).toContain(
        `<loc>${ORIGIN}/sitemap.xml?part=posts&amp;type=page&amp;page=1</loc>`,
      )
      expect(indexXml).toContain(
        `<loc>${ORIGIN}/sitemap.xml?part=terms&amp;taxonomy=category&amp;page=1</loc>`,
      )
      expect(indexXml).toContain(`<loc>${ORIGIN}/sitemap.xml?part=authors&amp;page=1</loc>`)

      // Each engine returns the newest date its own way; all must come out as a real, recent date.
      expect(indexXml).toMatch(/type=post&amp;page=1<\/loc><lastmod>20[2-9]\d-\d\d-\d\dT/)
      const posts = await (await get('/sitemap.xml?part=posts&type=post&page=1')).text()
      expect(posts).toContain(`<loc>${ORIGIN}${visible.path}</loc>`)
      expect(posts).toMatch(/<lastmod>\d{4}-\d\d-\d\dT[\d:.]+Z<\/lastmod>/)
      expect(posts).not.toContain(hidden.path as string)
      expect(posts).not.toContain(elsewhere.path as string)
      expect(posts).not.toContain(`draft-map-${tag}`)
      expect(draft.path).toBeNull()
      expect(await (await get('/sitemap.xml?part=posts&type=page&page=1')).text()).toContain(
        `<loc>${ORIGIN}${page.path}</loc>`,
      )
      expect(await (await get('/sitemap.xml?part=home')).text()).toContain(`<loc>${ORIGIN}/</loc>`)
      expect(
        await (await get('/sitemap.xml?part=terms&taxonomy=category&page=1')).text(),
      ).toContain(`<loc>${ORIGIN}/category/${mappedTerm.slug}</loc>`)
      const tags = await (await get('/sitemap.xml?part=terms&taxonomy=tag&page=1')).text()
      expect(tags).not.toContain(emptyTerm.slug)
      expect(await (await get('/sitemap.xml?part=authors&page=1')).text()).toContain(
        `<loc>${ORIGIN}/author/${authorId}</loc>`,
      )
    })

    test('a part that doesn’t exist is a 404', async () => {
      for (const query of [
        'part=posts&type=post&page=99',
        'part=posts&type=nonsense&page=1',
        'part=terms&taxonomy=nowhere',
        'part=whatever',
        'page=0',
        'unexpected=1',
      ]) {
        expect({ query, status: (await get(`/sitemap.xml?${query}`)).status }).toEqual({
          query,
          status: 404,
        })
      }
    })

    test('robots.txt keeps crawlers out of the admin and API, and points at the sitemap', async () => {
      const response = await get('/robots.txt')
      expect(response.headers.get('content-type')).toBe('text/plain; charset=utf-8')
      expect(await response.text()).toBe(
        `User-agent: *\nDisallow: /admin/\nDisallow: /api/\n\nSitemap: ${ORIGIN}/sitemap.xml\n`,
      )
    })

    test('a site that discourages search engines says so everywhere, at once', async () => {
      const post = await create({ slug: `private-${tag}`, title: 'Private', ...published() })
      // Cached first, so the setting must clear what was cached.
      await get('/robots.txt')
      await get('/sitemap.xml')
      await headAt(post.path as string)
      const general = await send<{ value: Json }>('GET', '/api/settings/site.general')
      await send('PUT', '/api/settings/site.general', {
        value: { ...general.value, discourageSearchEngines: true },
      })
      try {
        expect(await (await get('/robots.txt')).text()).toBe('User-agent: *\nDisallow: /\n')
        expect((await get('/sitemap.xml')).status).toBe(404)
        expect(metaOf(await headAt(post.path as string), 'robots')).toEqual(['noindex, nofollow'])
        expect(metaOf(await headAt('/'), 'robots')).toEqual(['noindex, nofollow'])
      } finally {
        await send('PUT', '/api/settings/site.general', { value: general.value })
      }
      expect(await (await get('/robots.txt')).text()).toContain('Sitemap:')
    })
  })
})
