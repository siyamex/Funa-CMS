import { describe, expect, test } from 'bun:test'
import { defaultThemeLayout } from '@funa-cms/shared'
import {
  chooseTheme,
  defineTheme,
  formatDate,
  imageSources,
  jsonLdText,
  type PaginationItem,
  pageLanguage,
  pagination,
  type RenderableRoute,
  resolveTemplate,
  ThemeDefinitionError,
  type ThemeListing,
  type ThemePage,
  type ThemePost,
  templateCandidates,
} from '../src'

const listing = (page: number, totalPages: number, basePath = '/'): ThemeListing => ({
  items: [],
  page,
  totalPages,
  totalItems: totalPages * 10,
  basePath,
})

const post = (fields: Partial<ThemePost> = {}): ThemePost => ({
  id: '01J0000000000000000000000A',
  type: 'post',
  slug: 'hello',
  title: 'Hello',
  excerpt: null,
  path: '/2025/03/hello',
  publishedAt: '2025-03-15T10:00:00.000Z',
  updatedAt: '2025-03-15T10:00:00.000Z',
  author: null,
  featuredImage: null,
  category: null,
  readingMinutes: 1,
  contentHtml: '<p>Hi</p>',
  designed: false,
  templated: false,
  locale: null,
  direction: null,
  commentsOpen: true,
  terms: [],
  seo: null,
  ...fields,
})

const term = (taxonomy: string, slug: string): RenderableRoute => ({
  kind: 'term',
  taxonomy: { slug: taxonomy, name: taxonomy, hierarchical: false },
  term: { id: 'x', name: slug, slug, description: null, path: `/${taxonomy}/${slug}` },
  listing: listing(1, 1),
})

describe('template candidates', () => {
  test('follow the hierarchy, ending in index', () => {
    expect(templateCandidates({ kind: 'home', listing: listing(1, 1) })).toEqual(['home', 'index'])
    expect(
      templateCandidates({
        kind: 'post',
        post: post(),
        comments: null,
        related: [],
        previous: null,
        next: null,
      }),
    ).toEqual(['single-post-hello', 'single-post', 'single', 'singular', 'index'])
    expect(
      templateCandidates({
        kind: 'post',
        post: post({ type: 'page', slug: 'about' }),
        comments: null,
        related: [],
        previous: null,
        next: null,
      }),
    ).toEqual(['page-about', 'page', 'singular', 'index'])
    expect(templateCandidates(term('category', 'news'))).toEqual([
      'category-news',
      'category',
      'archive',
      'index',
    ])
    expect(templateCandidates(term('tag', 'go'))).toEqual(['tag-go', 'tag', 'archive', 'index'])
    expect(templateCandidates(term('genre', 'jazz'))).toEqual([
      'taxonomy-genre-jazz',
      'taxonomy-genre',
      'taxonomy',
      'archive',
      'index',
    ])
    expect(
      templateCandidates({
        kind: 'author',
        author: { id: 'a', name: 'A', image: null, path: '/author/a' },
        listing: listing(1, 1),
      }),
    ).toEqual(['author', 'archive', 'index'])
    expect(
      templateCandidates({
        kind: 'archive',
        postType: { slug: 'book', singular: 'Book', plural: 'Books' },
        listing: listing(1, 1),
      }),
    ).toEqual(['archive-book', 'archive', 'index'])
    expect(templateCandidates({ kind: 'notFound' })).toEqual(['404', 'index'])
    // A search's results are a list, as an archive's are.
    expect(templateCandidates({ kind: 'search', query: 'sea', listing: listing(1, 1) })).toEqual([
      'search',
      'archive',
      'index',
    ])
  })
})

describe('defineTheme', () => {
  const base = { slug: 'plain', name: 'Plain', version: '1.0.0' }

  test('needs an index template', () => {
    expect(() => defineTheme({ ...base, templates: { single: 'S' } })).toThrow(ThemeDefinitionError)
    expect(() => defineTheme({ ...base, templates: { single: 'S' } })).toThrow('`index`')
  })

  test('refuses a bad slug, version or menu location, naming each problem', () => {
    let message = ''
    try {
      defineTheme({
        slug: 'Not OK',
        name: ' ',
        version: 'one',
        menus: { 'Main Menu': 'Main' },
        templates: { index: 'I' },
      })
    } catch (error) {
      message = (error as Error).message
    }
    expect(message).toContain('slug:')
    expect(message).toContain('name:')
    expect(message).toContain('version:')
    expect(message).toContain('menus.Main Menu')
  })

  test('refuses an empty template', () => {
    expect(() =>
      defineTheme({ ...base, templates: { index: 'I', page: undefined as never } }),
    ).toThrow('template "page" is empty')
  })

  test('picks the most specific template the theme has', () => {
    const theme = defineTheme({
      ...base,
      menus: { primary: 'Main menu' },
      templates: { index: 'I', single: 'S', 'page-about': 'About', archive: 'A', '404': 'Missing' },
    })
    expect(theme.menus).toEqual({ primary: 'Main menu' })
    expect(
      resolveTemplate(theme, {
        kind: 'post',
        post: post(),
        comments: null,
        related: [],
        previous: null,
        next: null,
      }),
    ).toEqual({
      name: 'single',
      template: 'S',
    })
    expect(
      resolveTemplate(theme, {
        kind: 'post',
        post: post({ type: 'page', slug: 'about' }),
        comments: null,
        related: [],
        previous: null,
        next: null,
      }),
    ).toEqual({
      name: 'page-about',
      template: 'About',
    })
    expect(
      resolveTemplate(theme, {
        kind: 'post',
        post: post({ type: 'page', slug: 'team' }),
        comments: null,
        related: [],
        previous: null,
        next: null,
      }),
    ).toEqual({
      name: 'index',
      template: 'I',
    })
    expect(resolveTemplate(theme, term('category', 'news')).name).toBe('archive')
    expect(resolveTemplate(theme, { kind: 'home', listing: listing(1, 1) }).name).toBe('index')
    expect(resolveTemplate(theme, { kind: 'notFound' }).name).toBe('404')
  })

  test('the site’s theme is used, or the fallback when it is not installed', () => {
    const plain = defineTheme({ ...base, templates: { index: 'P' } })
    const fancy = defineTheme({ ...base, slug: 'fancy', templates: { index: 'F' } })
    expect(chooseTheme([plain, fancy], 'fancy', 'plain')).toBe(fancy)
    expect(chooseTheme([plain, fancy], 'gone', 'plain')).toBe(plain)
    expect(() => chooseTheme([fancy], 'gone', 'plain')).toThrow(ThemeDefinitionError)
  })
})

describe('page language', () => {
  const page = (route: ThemePage['route']): ThemePage => ({
    head: [],
    site: {
      title: 'S',
      tagline: '',
      url: 'https://x.test',
      locale: 'en',
      direction: 'ltr',
      timezone: 'UTC',
      logo: null,
      social: [],
    },
    menus: {},
    theme: { slug: 'default', options: {}, fonts: [], layout: defaultThemeLayout },
    parts: { header: null, footer: null, main: null },
    preview: null,
    customCss: null,
    recent: [],
    alerts: null,
    topics: [],
    route,
  })

  test('is the post’s own when it has one, else the site’s', () => {
    expect(pageLanguage(page({ kind: 'notFound' }))).toEqual({ lang: 'en', dir: 'ltr' })
    expect(
      pageLanguage(
        page({
          kind: 'post',
          post: post({ locale: 'ar', direction: 'rtl' }),
          comments: null,
          related: [],
          previous: null,
          next: null,
        }),
      ),
    ).toEqual({
      lang: 'ar',
      dir: 'rtl',
    })
    expect(
      pageLanguage(
        page({
          kind: 'post',
          post: post({ locale: 'fa' }),
          comments: null,
          related: [],
          previous: null,
          next: null,
        }),
      ),
    ).toEqual({
      lang: 'fa',
      dir: 'ltr',
    })
  })
})

describe('pagination', () => {
  const shape = (items: PaginationItem[]) =>
    items
      .map((item) =>
        item.kind === 'gap' ? '…' : item.current ? `[${item.page}]` : String(item.page),
      )
      .join(' ')

  test('one page has no links', () => {
    expect(pagination(listing(1, 1))).toEqual({
      previous: null,
      next: null,
      items: [{ kind: 'page', page: 1, path: '/', current: true }],
    })
  })

  test('shows the ends, the neighbourhood, and gaps for what is left out', () => {
    expect(shape(pagination(listing(1, 20)).items)).toBe('[1] 2 3 … 20')
    expect(shape(pagination(listing(10, 20)).items)).toBe('1 … 8 9 [10] 11 12 … 20')
    expect(shape(pagination(listing(20, 20)).items)).toBe('1 … 18 19 [20]')
    // A gap of one page shows the page instead.
    expect(shape(pagination(listing(5, 20)).items)).toBe('1 2 3 4 [5] 6 7 … 20')
    expect(shape(pagination(listing(3, 6)).items)).toBe('1 2 [3] 4 5 6')
  })

  test('links follow the listing’s address', () => {
    const result = pagination(listing(2, 3, '/category/news'))
    expect(result.previous).toBe('/category/news')
    expect(result.next).toBe('/category/news/page/3')
    expect(pagination(listing(2, 3)).previous).toBe('/')
    expect(pagination(listing(2, 3, '/book/')).next).toBe('/book/page/3')
  })
})

describe('formatDate', () => {
  test('uses the site’s language and time zone', () => {
    // 23:30 UTC is already the next day in Tokyo.
    expect(formatDate('2025-03-15T23:30:00Z', 'en-US', 'UTC')).toBe('March 15, 2025')
    expect(formatDate('2025-03-15T23:30:00Z', 'en-US', 'Asia/Tokyo')).toBe('March 16, 2025')
    expect(formatDate('2025-03-15T10:00:00Z', 'de', 'UTC')).toBe('15. März 2025')
  })

  test('falls back instead of breaking the page', () => {
    expect(formatDate('2025-03-15T10:00:00Z', 'en-US', 'Mars/Olympus')).toBe('March 15, 2025')
    expect(formatDate('2025-03-15T10:00:00Z', '!!', 'UTC')).toBe('March 15, 2025')
    expect(formatDate('not a date', 'en', 'UTC')).toBe('')
  })
})

describe('imageSources', () => {
  const v = (format: string, width: number) => ({
    format,
    width,
    height: width / 2,
    url: `/media/a-${width}w.${format}`,
  })

  test('one source per format, best first, widths ascending', () => {
    const sources = imageSources({
      url: '/media/a.png',
      width: 1000,
      height: 500,
      alt: '',
      variants: [v('webp', 640), v('avif', 640), v('webp', 320), v('avif', 320), v('webp', 1000)],
    })
    expect(sources).toEqual([
      { type: 'image/avif', srcset: '/media/a-320w.avif 320w, /media/a-640w.avif 640w' },
      {
        type: 'image/webp',
        srcset: '/media/a-320w.webp 320w, /media/a-640w.webp 640w, /media/a-1000w.webp 1000w',
      },
    ])
  })

  test('the original joins the list for its own format, at its width', () => {
    const sources = imageSources({
      url: '/media/photo.JPG',
      width: 1000,
      height: 500,
      alt: '',
      variants: [v('jpeg', 640)],
    })
    expect(sources).toEqual([
      { type: 'image/jpeg', srcset: '/media/a-640w.jpeg 640w, /media/photo.JPG 1000w' },
    ])
  })

  test('no copies, no sources; and addresses can’t break the list', () => {
    expect(
      imageSources({ url: '/media/a.gif', width: 10, height: 10, alt: '', variants: [] }),
    ).toEqual([])
    const [source] = imageSources({
      url: '/media/a.png',
      width: null,
      height: null,
      alt: '',
      variants: [{ format: 'webp', width: 320, height: 160, url: '/media/a b,c.webp' }],
    })
    expect(source?.srcset).toBe('/media/a%20b%2Cc.webp 320w')
  })
})

describe('jsonLdText', () => {
  test('can’t end the script it sits in, and still parses to the same data', () => {
    const data = { headline: 'A </script><script>alert(1)</script> title next' }
    const text = jsonLdText(data)
    expect(text).not.toContain('<')
    expect(text).not.toContain(' ')
    expect(JSON.parse(text)).toEqual(data)
  })
})
