import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type {
  ThemeComment,
  ThemeDiscussion,
  ThemeListItem,
  ThemeMetaTag,
  ThemePage,
  ThemePost,
  ThemeRoute,
} from '@funa-cms/core-sdk'
import { defaultThemeLayout, themeLayoutSchema } from '@funa-cms/shared'

/**
 * Builds the site, runs it as it runs in production, and reads pages from it. The API is a stub that
 * answers with fixed data; the server's own tests and a compile-time check keep that data honest.
 */
const root = join(import.meta.dir, '..')
const entry = join(root, 'dist', 'server', 'entry.mjs')

const site = {
  title: 'Field Notes',
  tagline: 'Small things, written down',
  url: 'https://notes.example',
  locale: 'en',
  direction: 'ltr' as const,
  timezone: 'UTC',
  logo: null,
  social: [],
}

const item = (n: number, fields: Partial<ThemeListItem> = {}): ThemeListItem => ({
  id: `01J00000000000000000000${String(n).padStart(3, '0')}`,
  type: 'post',
  title: `Post ${n}`,
  excerpt: `About ${n}`,
  path: `/2025/03/post-${n}`,
  publishedAt: '2025-03-15T23:30:00.000Z',
  author: {
    id: '01J0000000000000000000000Z',
    name: 'Ada',
    path: '/author/01J0000000000000000000000Z',
  },
  featuredImage: null,
  category: null,
  readingMinutes: 1,
  ...fields,
})

const post: ThemePost = {
  ...item(1),
  slug: 'post-1',
  title: 'Hello <world>',
  contentHtml: '<p>First <strong>post</strong>.</p>',
  designed: false,
  templated: false,
  updatedAt: '2025-03-15T23:30:00.000Z',
  locale: 'ar',
  direction: 'rtl',
  commentsOpen: true,
  terms: [
    {
      taxonomy: 'category',
      taxonomyName: 'Categories',
      name: 'Travel',
      slug: 'travel',
      path: '/category/travel',
    },
    { taxonomy: 'tag', taxonomyName: 'Tags', name: 'Boats', slug: 'boats', path: '/tag/boats' },
  ],
  seo: null,
  featuredImage: {
    url: '/media/cover.png',
    width: 1600,
    height: 800,
    alt: 'A harbour',
    variants: [
      { format: 'webp', width: 640, height: 320, url: '/media/cover-640w.webp' },
      { format: 'avif', width: 640, height: 320, url: '/media/cover-640w.avif' },
    ],
  },
}

const menus = {
  primary: [
    {
      label: 'About',
      href: '/about',
      openInNewTab: false,
      children: [{ label: 'Team', href: '/about/team', openInNewTab: false, children: [] }],
    },
    { label: 'Shop', href: 'https://shop.example', openInNewTab: true, children: [] },
  ],
}

const comment = (n: number, fields: Partial<ThemeComment> = {}): ThemeComment => ({
  id: `01J0000000000000000000C${String(n).padStart(3, '0')}`,
  authorName: `Reader ${n}`,
  authorUrl: null,
  content: `Comment ${n}`,
  createdAt: '2025-03-16T09:00:00.000Z',
  canReply: true,
  replies: [],
  ...fields,
})

const discussion: ThemeDiscussion = {
  total: 3,
  page: 1,
  totalPages: 2,
  truncated: false,
  open: true,
  requireSignIn: false,
  threads: [
    comment(1, {
      authorName: 'Grace <script>',
      authorUrl: 'https://grace.example',
      content: 'First line\nsecond line\n\nNew paragraph <b>not bold</b>',
      replies: [comment(2, { authorName: 'Linus', canReply: false })],
    }),
    comment(3),
  ],
}

let pageFor: (path: string) => ThemePage | 'error' = () => 'error'
const asked: string[] = []
const askedQueries: string[] = []
/** The server works out the head; these stand in for what it would send. */
const titled = (text: string): ThemeMetaTag[] => [{ kind: 'title', text }]

const pageWith = (route: ThemeRoute, overrides: Partial<ThemePage> = {}): ThemePage => ({
  site,
  head: titled('Field Notes'),
  menus,
  theme: { slug: 'default', options: {}, fonts: [], layout: defaultThemeLayout },
  parts: { header: null, footer: null, main: null },
  preview: null,
  customCss: null,
  recent: [],
  alerts: null,
  topics: [],
  route,
  ...overrides,
})

/** Each new theme, the palette and pairing the site chose, and what its pages are known by. */
const THEMES = [
  {
    slug: 'harbor',
    options: { palette: 'sunrise', font: 'editorial' },
    accent: '#c2410c',
    body: 'class="harbor"',
    canvas: 'hb-main hb-canvas',
    listingPart: 'hb-card',
    css: '.hb-card',
  },
  {
    slug: 'folio',
    options: { palette: 'clay', font: 'mono' },
    accent: '#b4532a',
    body: 'class="folio"',
    canvas: 'fo-main fo-canvas',
    listingPart: 'fo-tile',
    css: '.fo-tile',
  },
  {
    slug: 'store',
    options: { palette: 'fresh', font: 'classic' },
    accent: '#15803d',
    body: 'class="store"',
    canvas: 'st-main st-canvas',
    listingPart: 'st-card',
    css: '.st-card',
  },
  {
    slug: 'agency',
    options: { palette: 'citrus', font: 'geometric' },
    accent: '#d9480f',
    body: 'class="agency"',
    canvas: 'ag-main ag-canvas',
    listingPart: 'ag-tile',
    css: '.ag-tile',
  },
  {
    slug: 'gazette',
    options: { palette: 'navy', font: 'modern', accent: '#00AA55' },
    accent: '#00aa55',
    body: 'class="gazette"',
    canvas: 'gz-main gz-canvas',
    listingPart: 'gz-lead',
    css: '.gz-masthead',
  },
] as const

const themedPages = Object.fromEntries(
  THEMES.flatMap(({ slug, options }) => {
    const theme = { slug, options: { ...options }, fonts: [], layout: defaultThemeLayout }
    return [
      [
        `/t/${slug}/home`,
        pageWith(
          {
            kind: 'home',
            listing: {
              items: [item(1), item(2, { featuredImage: null }), item(3)],
              page: 1,
              totalPages: 2,
              totalItems: 6,
              basePath: '/',
            },
          },
          { theme },
        ),
      ],
      [
        `/t/${slug}/post`,
        pageWith(
          { kind: 'post', post, comments: discussion, related: [], previous: null, next: null },
          { theme },
        ),
      ],
      [
        `/t/${slug}/designed`,
        pageWith(
          {
            kind: 'post',
            post: {
              ...post,
              type: 'page',
              title: 'Built',
              designed: true,
              featuredImage: null,
              contentHtml:
                '<section class="of-section of-section--full of-pad-large of-bg-accent"><div class="of-section__inner"><h2>Built here</h2></div></section>',
            },
            comments: null,
            related: [],
            previous: null,
            next: null,
          },
          { theme },
        ),
      ],
      [`/t/${slug}/missing`, pageWith({ kind: 'notFound' }, { theme })],
      [
        `/t/${slug}/rtl`,
        pageWith(
          { kind: 'notFound' },
          { theme, site: { ...site, locale: 'ar', direction: 'rtl' } },
        ),
      ],
    ]
  }),
) as Record<string, ThemePage>

/**
 * Pages with everything richer themes show: a logo and social links, the latest posts and busiest
 * topics, and a post with related posts and neighbours. Every theme is read with them.
 */
/**
 * What each theme shows of the kit's pieces. Every one has the logo, the menu's dropdowns, the phone
 * menu, covers, social links, sharing and related posts; these are the parts each lays out its own way.
 */
const RICH = [
  {
    slug: 'default',
    mark: true,
    cardMeta: true,
    recent: true,
    topics: true,
    author: true,
    nav: true,
    progress: true,
  },
  {
    slug: 'harbor',
    mark: true,
    cardMeta: true,
    recent: true,
    topics: true,
    author: true,
    nav: true,
    progress: true,
  },
  {
    slug: 'gazette',
    mark: false,
    cardMeta: true,
    recent: true,
    topics: true,
    author: true,
    nav: true,
    progress: true,
  },
  {
    slug: 'folio',
    mark: true,
    cardMeta: false,
    recent: false,
    topics: false,
    author: false,
    nav: false,
    progress: true,
  },
  {
    slug: 'store',
    mark: true,
    cardMeta: false,
    recent: false,
    topics: false,
    author: false,
    nav: false,
    progress: false,
  },
  {
    slug: 'agency',
    mark: true,
    cardMeta: false,
    recent: false,
    topics: true,
    author: true,
    nav: true,
    progress: true,
  },
] as const
const RICH_THEMES = RICH.map((theme) => theme.slug)
const logo = {
  image: {
    url: '/media/logo.png',
    width: 400,
    height: 100,
    alt: 'Field Notes',
    variants: [{ format: 'webp', width: 640, height: 160, url: '/media/logo-640w.webp' }],
  },
  showTitle: false,
}
const social = [
  { network: 'instagram' as const, name: 'Instagram', url: 'https://www.instagram.com/fieldnotes' },
  { network: 'email' as const, name: 'Email', url: 'mailto:hi@notes.example' },
]
const recent = [
  item(7, { title: 'Newest notes', category: { name: 'Travel', path: '/category/travel' } }),
  item(8, { title: 'Second newest' }),
]
const topics = [
  { name: 'Travel', path: '/category/travel', count: 4 },
  { name: 'Boats', path: '/category/boats', count: 1 },
]
const richPages = Object.fromEntries(
  RICH_THEMES.flatMap((slug) => {
    const theme = { slug, options: {}, fonts: [], layout: defaultThemeLayout }
    const extras = { theme, recent, topics }
    return [
      [
        `/t/${slug}/rich-home`,
        pageWith(
          {
            kind: 'home',
            listing: {
              items: [
                item(1, {
                  category: { name: 'Travel', path: '/category/travel' },
                  readingMinutes: 6,
                }),
                item(2, { featuredImage: null }),
              ],
              page: 1,
              totalPages: 1,
              totalItems: 2,
              basePath: '/',
            },
          },
          { ...extras, site: { ...site, social } },
        ),
      ],
      [
        `/t/${slug}/rich-post`,
        pageWith(
          {
            kind: 'post',
            post: { ...post, category: { name: 'Travel', path: '/category/travel' } },
            comments: null,
            related: [item(4, { title: 'A related one' })],
            previous: item(5, { title: 'The one before' }),
            next: item(6, { title: 'The one after', featuredImage: null }),
          },
          { ...extras, site: { ...site, logo, social } },
        ),
      ],
    ]
  }),
) as Record<string, ThemePage>

/** Pages arranged in the theme editor: their own home sections, and parts switched off. */
const arranged = themeLayoutSchema.parse({
  home: [
    { id: 'welcome', type: 'intro', hidden: true, settings: { heading: 'A hidden welcome' } },
    {
      id: 'hello',
      type: 'text',
      settings: { heading: 'Hello there', text: 'First.\n\nSecond <b>.' },
    },
    {
      id: 'book',
      type: 'cta',
      settings: { heading: 'Book a call', buttonLabel: 'Book now', buttonUrl: '/contact' },
    },
    { id: 'everything', type: 'latest', settings: { title: 'Everything we wrote' } },
  ],
  header: { sticky: false, search: false },
  post: { share: false, authorBox: false, related: false, postNav: false, readingBar: false },
})
/** Every theme laid out in sections, which the arranged pages are read in. */
const ARRANGED_THEMES = [...RICH_THEMES, 'dhivehi'] as const
const arrangedPages = Object.fromEntries(
  ARRANGED_THEMES.flatMap((slug) => {
    const theme = { slug, options: {}, fonts: [], layout: arranged }
    return [
      [
        `/t/${slug}/arranged`,
        pageWith(
          {
            kind: 'home',
            listing: {
              items: [item(1), item(2)],
              page: 1,
              totalPages: 1,
              totalItems: 2,
              basePath: '/',
            },
          },
          { theme, recent, topics },
        ),
      ],
      [
        `/t/${slug}/arranged-post`,
        pageWith(
          {
            kind: 'post',
            post: { ...post, category: { name: 'Travel', path: '/category/travel' } },
            comments: null,
            related: [item(4, { title: 'A related one' })],
            previous: item(5, { title: 'The one before' }),
            next: item(6, { title: 'The one after' }),
          },
          { theme, recent: [], topics },
        ),
      ],
    ]
  }),
) as Record<string, ThemePage>

const BUILT_LIST =
  '<section class="of-section of-section--contained of-pad-medium"><div class="of-section__inner"><header class="of-archive-title"><h1>Travel</h1></header></div></section>'
const TEMPLATED_POST =
  '<section class="of-section of-section--contained of-pad-medium"><div class="of-section__inner"><h1 class="of-post-title">Hello from the template</h1></div></section>'

const templatePages = Object.fromEntries(
  ['default', 'harbor', 'folio', 'gazette', 'store', 'agency'].flatMap((slug) => {
    const theme = { slug, options: {}, fonts: [], layout: defaultThemeLayout }
    const listing = {
      items: [item(1)],
      page: 1,
      totalPages: 1,
      totalItems: 1,
      basePath: '/search/garden',
    }
    return [
      [
        `/t/${slug}/built-list`,
        pageWith(
          {
            kind: 'term',
            taxonomy: { slug: 'category', name: 'Categories', hierarchical: true },
            term: {
              id: '01J0000000000000000000000T',
              name: 'Travel',
              slug: 'travel',
              description: null,
              path: '/category/travel',
            },
            listing: { ...listing, basePath: '/category/travel' },
          },
          { theme, parts: { header: null, footer: null, main: BUILT_LIST } },
        ),
      ],
      [
        `/t/${slug}/templated`,
        pageWith(
          {
            kind: 'post',
            post: {
              ...post,
              title: 'Hello',
              designed: true,
              templated: true,
              contentHtml: TEMPLATED_POST,
            },
            comments: discussion,
            related: [],
            previous: null,
            next: null,
          },
          { theme },
        ),
      ],
      [`/t/${slug}/search`, pageWith({ kind: 'search', query: 'garden', listing }, { theme })],
      [
        `/t/${slug}/search-empty`,
        pageWith(
          { kind: 'search', query: 'nothing', listing: { ...listing, items: [], totalItems: 0 } },
          { theme },
        ),
      ],
    ]
  }),
) as Record<string, ThemePage>

/** What each theme's own header and footer are known by, to see them give way to the site's. */
const OWN_PARTS = [
  { slug: 'default', header: 'class="site-header"', footer: 'class="site-footer"' },
  { slug: 'harbor', header: 'class="hb-header"', footer: 'class="hb-footer"' },
  { slug: 'folio', header: 'class="fo-header"', footer: 'class="fo-footer"' },
  { slug: 'gazette', header: 'class="gz-masthead"', footer: 'class="gz-footer"' },
  { slug: 'store', header: 'class="st-header"', footer: 'class="st-footer"' },
  { slug: 'agency', header: 'class="ag-header"', footer: 'class="ag-footer"' },
] as const

const BUILT_HEADER =
  '<section class="of-section of-section--wide"><div class="of-section__inner"><div class="of-site-title"><a class="of-site-title__name" href="/" rel="home">Field Notes</a></div></div></section>'
const BUILT_FOOTER =
  '<section class="of-section of-section--wide"><div class="of-section__inner"><p class="of-copyright">© 2026 Field Notes</p></div></section>'

/** As the server sends it: the site's CSS then the page's, with every `<` already escaped. */
const CUSTOM_CSS = 'body { --brand: teal }\n.of-section::after { content: "\\3c /style>" }'

/**
 * The Dhivehi theme, on a site whose settings still say English: everything the theme says is
 * Dhivehi, in Thaana, right to left, while what the site wrote shows as written.
 */
const dhivehiTheme = {
  slug: 'dhivehi',
  options: { palette: 'flag' },
  fonts: [],
  layout: defaultThemeLayout,
}
const dhivehiHome = {
  kind: 'home' as const,
  listing: {
    items: [
      item(1, { category: { name: 'Travel', path: '/category/travel' }, readingMinutes: 6 }),
      item(2, { category: { name: 'Travel', path: '/category/travel' } }),
      item(3),
    ],
    page: 1,
    totalPages: 2,
    totalItems: 6,
    basePath: '/',
  },
}
const dhivehiPost = (fields: Partial<ThemePost> = {}): ThemeRoute => ({
  kind: 'post',
  post: { ...post, category: { name: 'Travel', path: '/category/travel' }, ...fields },
  comments: discussion,
  related: [item(4, { title: 'A related one' })],
  previous: item(5, { title: 'The one before' }),
  next: item(6, { title: 'The one after' }),
})
const dhivehiListing = {
  items: [item(1)],
  page: 1,
  totalPages: 1,
  totalItems: 1,
  basePath: '/search/garden',
}
const dhivehiPages: Record<string, ThemePage> = {
  '/t/dhivehi/dv-home': pageWith(dhivehiHome, {
    theme: dhivehiTheme,
    recent,
    topics,
    site: { ...site, social },
  }),
  '/t/dhivehi/dv-post': pageWith(dhivehiPost(), { theme: dhivehiTheme, recent, topics }),
  '/t/dhivehi/dv-post-dhivehi': pageWith(dhivehiPost({ locale: null, direction: null }), {
    theme: dhivehiTheme,
    recent,
    topics,
  }),
  '/t/dhivehi/dv-post-english': pageWith(dhivehiPost({ locale: 'en', direction: 'ltr' }), {
    theme: dhivehiTheme,
    recent,
    topics,
  }),
  '/t/dhivehi/dv-missing': pageWith({ kind: 'notFound' }, { theme: dhivehiTheme, recent }),
  '/t/dhivehi/dv-search': pageWith(
    { kind: 'search', query: 'garden', listing: dhivehiListing },
    { theme: dhivehiTheme },
  ),
  '/t/dhivehi/dv-search-empty': pageWith(
    { kind: 'search', query: 'nothing', listing: { ...dhivehiListing, items: [], totalItems: 0 } },
    { theme: dhivehiTheme },
  ),
  '/t/dhivehi/dv-built': pageWith(
    { kind: 'notFound' },
    { theme: dhivehiTheme, parts: { header: BUILT_HEADER, footer: BUILT_FOOTER, main: null } },
  ),
  '/t/dhivehi/dv-previewed': pageWith(
    { kind: 'post', post, comments: null, related: [], previous: null, next: null },
    { theme: dhivehiTheme, preview: { kind: 'draft' } },
  ),
}

const builtPages = Object.fromEntries(
  OWN_PARTS.flatMap(({ slug }) => [
    [
      `/t/${slug}/built`,
      pageWith(
        { kind: 'notFound' },
        {
          theme: { slug, options: {}, fonts: [], layout: defaultThemeLayout },
          parts: { header: BUILT_HEADER, footer: BUILT_FOOTER, main: null },
        },
      ),
    ],
    [
      `/t/${slug}/half`,
      pageWith(
        { kind: 'notFound' },
        {
          theme: { slug, options: {}, fonts: [], layout: defaultThemeLayout },
          parts: { header: null, footer: BUILT_FOOTER, main: null },
        },
      ),
    ],
    [
      `/t/${slug}/styled`,
      pageWith(
        { kind: 'notFound' },
        {
          theme: { slug, options: {}, fonts: [], layout: defaultThemeLayout },
          customCss: CUSTOM_CSS,
        },
      ),
    ],
    [
      `/t/${slug}/previewed`,
      pageWith(
        { kind: 'post', post, comments: null, related: [], previous: null, next: null },
        {
          theme: { slug, options: {}, fonts: [], layout: defaultThemeLayout },
          preview: { kind: 'draft' },
        },
      ),
    ],
  ]),
) as Record<string, ThemePage>

const routes: Record<string, ThemePage> = {
  ...themedPages,
  '/': pageWith({
    kind: 'home',
    listing: { items: [item(1), item(2)], page: 1, totalPages: 3, totalItems: 6, basePath: '/' },
  }),
  '/2025/03/post-1': pageWith(
    { kind: 'post', post, comments: discussion, related: [], previous: null, next: null },
    {
      head: [
        { kind: 'title', text: 'An early title' },
        { kind: 'meta', attribute: 'name', key: 'description', content: 'A "quoted" summary' },
        { kind: 'link', rel: 'canonical', href: 'https://notes.example/2025/03/post-1' },
        { kind: 'meta', attribute: 'property', key: 'og:title', content: 'Hello <world>' },
        {
          kind: 'link',
          rel: 'alternate',
          type: 'application/rss+xml',
          href: 'https://notes.example/feed',
        },
        {
          kind: 'jsonld',
          data: { '@type': 'BlogPosting', headline: '</script><script>alert(1)</script>' },
        },
        // A plugin's title, added after the server's, is the one used.
        { kind: 'title', text: 'Hello <world> – Field Notes' },
      ],
    },
  ),
  '/2025/03/closed': pageWith({
    kind: 'post',
    post: { ...post, path: '/2025/03/closed', commentsOpen: false },
    comments: { ...discussion, open: false, totalPages: 1 },
    related: [],
    previous: null,
    next: null,
  }),
  '/2025/03/quiet': pageWith({
    kind: 'post',
    post: { ...post, path: '/2025/03/quiet', commentsOpen: false },
    comments: { ...discussion, open: false, total: 0, totalPages: 1, threads: [] },
    related: [],
    previous: null,
    next: null,
  }),
  '/2025/03/members': pageWith({
    kind: 'post',
    post: { ...post, path: '/2025/03/members' },
    comments: { ...discussion, requireSignIn: true, totalPages: 1 },
    related: [],
    previous: null,
    next: null,
  }),
  '/old-address': pageWith({ kind: 'redirect', location: '/2025/03/post-1' }),
  '/category/travel': pageWith({
    kind: 'term',
    taxonomy: { slug: 'category', name: 'Categories', hierarchical: true },
    term: {
      id: 'T',
      name: 'Travel',
      slug: 'travel',
      description: 'Going places',
      path: '/category/travel',
    },
    listing: {
      items: [item(3)],
      page: 1,
      totalPages: 1,
      totalItems: 1,
      basePath: '/category/travel',
    },
  }),
  '/about': pageWith({
    kind: 'post',
    post: {
      ...post,
      type: 'page',
      slug: 'about',
      title: 'About us',
      path: '/about',
      locale: null,
      direction: null,
    },
    comments: null,
    related: [],
    previous: null,
    next: null,
  }),
  '/welcome': pageWith({
    kind: 'post',
    post: {
      ...post,
      type: 'page',
      slug: 'welcome',
      title: 'Welcome',
      path: '/welcome',
      locale: null,
      direction: null,
      featuredImage: null,
      designed: true,
      contentHtml:
        '<section class="of-section of-section--full of-pad-large of-bg-accent"><div class="of-section__inner"><h2 class="of-align-center">Hello</h2></div></section>',
    },
    comments: null,
    related: [],
    previous: null,
    next: null,
  }),
  '/caf%C3%A9': pageWith(
    { kind: 'notFound' },
    { site: { ...site, locale: 'he', direction: 'rtl' } },
  ),
  '/themed': pageWith(
    { kind: 'notFound' },
    { theme: { slug: 'not-installed', options: {}, fonts: [], layout: defaultThemeLayout } },
  ),
  '/own-fonts': pageWith(
    { kind: 'notFound' },
    {
      theme: {
        slug: 'store',
        options: { headingFont: 'brand', bodyFont: 'naskh' },
        layout: defaultThemeLayout,
        fonts: [
          {
            id: 'brand',
            name: 'Brand Sans',
            faces: [
              { url: '/media/2026/11/brand.woff2', weight: 700, style: 'normal', format: 'woff2' },
            ],
          },
          {
            id: 'naskh',
            name: 'نسخ',
            faces: [
              { url: '/media/2026/11/naskh.ttf', weight: 400, style: 'normal', format: 'truetype' },
            ],
          },
        ],
      },
    },
  ),
  ...builtPages,
  ...templatePages,
  ...richPages,
  ...arrangedPages,
  ...dhivehiPages,
}

let api: ReturnType<typeof Bun.serve> | undefined
let siteProcess: ReturnType<typeof Bun.spawn> | undefined
let base = ''

const get = (path: string, init: RequestInit = {}) =>
  fetch(`${base}${path}`, { redirect: 'manual', ...init })

beforeAll(async () => {
  api = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch(request) {
      const url = new URL(request.url)
      if (url.pathname !== '/api/site/page') return new Response('Not found', { status: 404 })
      const path = url.searchParams.get('path') ?? ''
      asked.push(path)
      askedQueries.push(url.search)
      const page = pageFor(path)
      if (page === 'error') return Response.json({ error: { code: 'internal' } }, { status: 500 })
      return Response.json(page)
    },
  })

  const build = Bun.spawnSync([process.execPath, 'x', 'astro', 'build'], {
    cwd: root,
    env: { ...process.env, ASTRO_TELEMETRY_DISABLED: '1' },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  if (build.exitCode !== 0 || !existsSync(entry)) {
    throw new Error(`astro build failed:\n${build.stdout.toString()}\n${build.stderr.toString()}`)
  }

  const port = 20_000 + Math.floor(Math.random() * 20_000)
  siteProcess = Bun.spawn([process.execPath, entry], {
    cwd: root,
    env: {
      ...process.env,
      ASTRO_TELEMETRY_DISABLED: '1',
      HOST: '127.0.0.1',
      PORT: String(port),
      API_URL: `http://127.0.0.1:${api.port}`,
    },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  base = `http://127.0.0.1:${port}`
  const deadline = Date.now() + 20_000
  for (;;) {
    try {
      await fetch(`${base}/_ready-check`, { redirect: 'manual' })
      break
    } catch {
      if (Date.now() > deadline || siteProcess.exitCode !== null) {
        throw new Error(
          `The site did not start: ${await new Response(siteProcess.stderr as ReadableStream).text()}`,
        )
      }
      await Bun.sleep(100)
    }
  }
  routes['/category/travel'] = {
    ...(routes['/category/travel'] as ThemePage),
    head: titled('Travel – Field Notes'),
  }
  pageFor = (path) =>
    routes[path] ??
    pageWith(
      { kind: 'notFound' },
      {
        head: [
          ...titled('Page not found – Field Notes'),
          { kind: 'meta', attribute: 'name', key: 'robots', content: 'noindex' },
        ],
      },
    )
}, 180_000)

afterAll(async () => {
  siteProcess?.kill()
  await siteProcess?.exited
  api?.stop(true)
})

describe('the default theme', () => {
  test('the home page lists posts, in the site’s language, with its menus and pages', async () => {
    const response = await get('/')
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8')
    const html = await response.text()
    expect(html).toContain('<html lang="en" dir="ltr">')
    expect(html).toContain('<title>Field Notes</title>')
    expect(html).toContain('<a href="/2025/03/post-1">Post 1</a>')
    expect(html).toContain('<a href="/2025/03/post-2">Post 2</a>')
    // Dates in the site's time zone and language.
    expect(html).toContain('<time datetime="2025-03-15T23:30:00.000Z">March 15, 2025</time>')
    expect(html).toContain('<a href="/author/01J0000000000000000000000Z">Ada</a>')
    // Nested menus, and links that open elsewhere say so safely.
    expect(html).toMatch(
      /<a href="\/about"[^>]*>\s*About\s*<\/a>\s*<ul class="submenu">\s*<li>\s*<a href="\/about\/team"/,
    )
    expect(html).toMatch(
      /<a href="https:\/\/shop\.example" target="_blank" rel="noopener noreferrer"/,
    )
    // Three pages: links to the others, and "older" goes to page 2.
    expect(html).toContain('<a class="pagination-step" href="/page/2" rel="next">')
    expect(html).toContain('aria-current="page" aria-label="Page 1"')
  })

  test('the stylesheet is served, and is the theme’s', async () => {
    const html = await (await get('/')).text()
    const href = /<link rel="stylesheet" href="([^"]+)"/.exec(html)?.[1]
    expect(href).toBeDefined()
    const css = await get(href as string)
    expect(css.status).toBe(200)
    expect(css.headers.get('content-type')).toContain('text/css')
    expect(await css.text()).toContain('margin-inline')
  })

  test('a post shows its content, image copies, terms, and its own language', async () => {
    const response = await get('/2025/03/post-1')
    expect(response.status).toBe(200)
    const html = await response.text()
    expect(html).toContain('<title>Hello &lt;world&gt; – Field Notes</title>')
    expect(html).toContain('<h1>Hello &lt;world&gt;</h1>')
    expect(html).toContain('<div class="entry-content"><p>First <strong>post</strong>.</p></div>')
    // The page is the site's language; the article is the post's.
    expect(html).toContain('<html lang="en" dir="ltr">')
    expect(html).toMatch(/<article class="entry entry-post" lang="ar" dir="rtl"[ >]/)
    expect(html).toContain('<source type="image/avif" srcset="/media/cover-640w.avif 640w"')
    expect(html).toContain('<source type="image/webp" srcset="/media/cover-640w.webp 640w"')
    expect(html).toMatch(
      /<img src="\/media\/cover\.png" alt="A harbour" width="1600" height="800" loading="eager"/,
    )
    expect(html).toContain('<a href="/category/travel" rel="tag">Travel</a>')
    expect(html).toContain('<a href="/tag/boats" rel="tag">Boats</a>')
  })

  test('a page laid out in sections gets the whole width, and its title stays for screen readers', async () => {
    const html = await (await get('/welcome')).text()
    expect(html).toMatch(/<main id="content" class="canvas"/)
    expect(html).toContain('<h1 class="visually-hidden">Welcome</h1>')
    expect(html).toContain(
      '<div class="designed-content"><section class="of-section of-section--full of-pad-large of-bg-accent">',
    )
    expect(html).not.toContain('entry-header')
    // The layout blocks' styles come with the theme's.
    const href = /<link rel="stylesheet" href="([^"]+)"/.exec(html)?.[1]
    const css = await (await get(href as string)).text()
    expect(css).toContain('.of-section__inner')
    expect(css).toContain('--of-color-accent')
    // A page of text keeps the reading column.
    expect(await (await get('/about')).text()).toMatch(/<main id="content" class="wrap"/)
  })

  test('a page leaves out the date and terms, and marks its menu link as current', async () => {
    const html = await (await get('/about')).text()
    expect(html).toContain('<h1>About us</h1>')
    expect(html).not.toContain('<time')
    expect(html).not.toContain('rel="tag"')
    expect(html).toMatch(/<a href="\/about" aria-current="page"/)
  })

  test('a category shows its name, description and posts', async () => {
    const html = await (await get('/category/travel')).text()
    expect(html).toContain('<title>Travel – Field Notes</title>')
    expect(html).toContain('<p class="kicker">Categories</p>')
    expect(html).toContain('<p class="page-description">Going places</p>')
    expect(html).toContain('Post 3')
    expect(html).not.toContain('class="pagination"')
  })

  test('a request for an icon nobody set is empty, not an error', async () => {
    const response = await get('/favicon.ico')
    expect(response.status).toBe(204)
  })

  test('old addresses redirect permanently, keeping the query', async () => {
    const response = await get('/old-address?utm_source=mail')
    expect(response.status).toBe(301)
    expect(response.headers.get('location')).toBe('/2025/03/post-1?utm_source=mail')
  })

  test('a missing page is a 404 with the theme’s page, kept out of search', async () => {
    const response = await get('/nowhere')
    expect(response.status).toBe(404)
    const html = await response.text()
    expect(html).toContain('<h1>Page not found</h1>')
    expect(html).toContain('<meta name="robots" content="noindex">')
  })

  test('the API gets the address exactly as the reader sent it, and right-to-left sites say so', async () => {
    const response = await get('/caf%C3%A9')
    expect(asked).toContain('/caf%C3%A9')
    expect(await response.text()).toContain('<html lang="he" dir="rtl">')
  })

  test('the site’s own fonts are given to the page, for headings and text', async () => {
    const html = await (await get('/own-fonts')).text()
    expect(html).toContain(
      '@font-face{font-family:"funa-brand";src:url("/media/2026/11/brand.woff2") format("woff2");font-weight:700',
    )
    expect(html).toContain('format("truetype")')
    expect(html).toContain('--theme-font-heading:"funa-brand"')
    expect(html).toContain('--theme-font-body:"funa-naskh"')
  })

  test('a theme that isn’t installed falls back to the default', async () => {
    const response = await get('/themed')
    expect(response.status).toBe(404)
    expect(await response.text()).toContain('<h1>Page not found</h1>')
  })

  test('pages carry the security headers, and HEAD works', async () => {
    const response = await get('/', { method: 'HEAD' })
    expect(response.status).toBe(200)
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(response.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin')
    expect(await response.text()).toBe('')
  })

  test('when the API fails, readers get a plain 503 to retry, not a crash', async () => {
    const original = pageFor
    pageFor = () => 'error'
    try {
      const response = await get('/')
      expect(response.status).toBe(503)
      expect(response.headers.get('retry-after')).toBe('30')
      expect(await response.text()).toContain('Temporarily unavailable')
    } finally {
      pageFor = original
    }
  })
})

describe.each(THEMES)('the $slug theme', (theme) => {
  const page = async (name: string) => {
    const response = await get(`/t/${theme.slug}/${name}`)
    return { status: response.status, html: await response.text() }
  }

  test('lists posts its own way, in the palette and fonts the site chose', async () => {
    const { status, html } = await page('home')
    expect(status).toBe(200)
    expect(html).toContain(`<body ${theme.body}>`)
    expect(html).toContain(theme.listingPart)
    expect(html).toContain('href="/2025/03/post-1"')
    expect(html).toContain('href="/2025/03/post-3"')
    // The choice is written as variables on :root, in the head.
    expect(html).toMatch(/<style>:root\{--of-color-background:#[0-9a-f]{6};/)
    expect(html).toContain(`--of-color-accent:${theme.accent}`)
    expect(html).toContain('--theme-font-heading:')
    // A link to the next page.
    expect(html).toContain('href="/page/2"')
  })

  test('shows a post with its picture, terms and comments', async () => {
    const { status, html } = await page('post')
    expect(status).toBe(200)
    expect(html).toContain('Hello &lt;world&gt;</h1>')
    expect(html).toContain('<p>First <strong>post</strong>.</p>')
    expect(html).toContain('srcset="/media/cover-640w.webp 640w"')
    expect(html).toContain('href="/category/travel"')
    // Comments come from the kit: escaped, threaded, with the form.
    expect(html).toContain('Grace &lt;script&gt;')
    expect(html).toContain('class="comment-form"')
    expect(html).toMatch(/<article class="[^"]*" lang="ar" dir="rtl">/)
  })

  test('gives a page built in sections the whole width', async () => {
    const { html } = await page('designed')
    expect(html).toContain(`<main id="content" class="${theme.canvas}"`)
    expect(html).toContain('<h1 class="visually-hidden">Built</h1>')
    expect(html).toContain('<h2>Built here</h2>')
  })

  test('says plainly when nothing is at an address, in either direction', async () => {
    const missing = await page('missing')
    expect(missing.status).toBe(404)
    expect(missing.html.toLowerCase()).toMatch(/not found|not here/)
    const rtl = await page('rtl')
    expect(rtl.html).toContain('<html lang="ar" dir="rtl">')
  })

  test('its stylesheet carries its own look, the kit’s and the layout blocks’', async () => {
    const { html } = await page('home')
    const hrefs = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map(
      (match) => match[1],
    )
    expect(hrefs.length).toBeGreaterThan(0)
    let css = ''
    for (const href of hrefs) css += await (await get(href as string)).text()
    expect(css).toContain(theme.css)
    expect(css).toContain('.comment-form')
    expect(css).toContain('.of-section__inner')
  })
})

describe('comments', () => {
  test('show as threads, escaped, with paragraphs, links that earn nothing, and reply links', async () => {
    const html = await (await get('/2025/03/post-1')).text()
    expect(html).toContain('<h2 id="comments-title">3 comments</h2>')
    expect(html).toContain('<li id="comment-01J0000000000000000000C001" class="comment">')
    // Replies sit inside their parent's item.
    expect(html).toMatch(
      /id="comment-01J0000000000000000000C001"[\s\S]*<ol class="comment-list">[\s\S]*id="comment-01J0000000000000000000C002"/,
    )
    expect(html).toContain(
      '<a href="https://grace.example" rel="nofollow ugc noopener">Grace &lt;script&gt;</a>',
    )
    expect(html).toContain(
      '<p>First line<br>second line</p><p>New paragraph &lt;b&gt;not bold&lt;/b&gt;</p>',
    )
    expect(html).toContain('href="?replyto=01J0000000000000000000C001#respond"')
    // Too deep to reply to.
    expect(html).not.toContain('replyto=01J0000000000000000000C002')
    expect(html).toContain('<a href="/2025/03/post-1?cpage=2#comments" rel="next">')
  })

  test('the form posts to the API, with the post, an empty reply target and the bot trap', async () => {
    const html = await (await get('/2025/03/post-1')).text()
    expect(html).toMatch(
      /<form method="post" action="\/api\/comments\/form" class="comment-form" data-comment-form data-require-sign-in="false">/,
    )
    expect(html).toContain('<input type="hidden" name="postId" value="01J00000000000000000000001">')
    expect(html).toContain('<input type="hidden" name="parentId" value>')
    expect(html).toMatch(
      /<input id="comment-name" name="authorName" autocomplete="name" maxlength="100" required>/,
    )
    expect(html).toContain('<div class="trap" aria-hidden="true">')
    // The form's script is bundled and served.
    const script = /<script type="module" src="([^"]+)"/.exec(html)?.[1]
    expect(script).toBeDefined()
    expect((await get(script as string)).status).toBe(200)
  })

  test('replying names who, and the form carries the reply target', async () => {
    const html = await (await get('/2025/03/post-1?replyto=01J0000000000000000000C003')).text()
    expect(html).toContain('Reply to Reader 3')
    expect(html).toContain(
      '<input type="hidden" name="parentId" value="01J0000000000000000000C003">',
    )
    expect(html).toContain('<a class="respond-cancel" href="/2025/03/post-1#respond">')
    // Not a comment id, or one that can't be replied to: an ordinary comment form.
    for (const asked of ['nonsense', '01J0000000000000000000C002']) {
      const plain = await (await get(`/2025/03/post-1?replyto=${asked}`)).text()
      expect(plain).toContain('<input type="hidden" name="parentId" value>')
    }
  })

  test('what happened after posting is shown above the form', async () => {
    expect(await (await get('/2025/03/post-1?comment=pending')).text()).toContain(
      'Your comment will appear once it has been approved.',
    )
    expect(await (await get('/2025/03/post-1?comment_error=rate_limited')).text()).toContain(
      'You’re commenting very quickly.',
    )
    expect(await (await get('/2025/03/post-1?comment_error=%3Cscript%3E')).text()).toContain(
      'Your comment couldn’t be posted. Please try again.',
    )
    // Unknown notices are ignored rather than echoed.
    expect(await (await get('/2025/03/post-1?comment=%3Cb%3E')).text()).not.toContain(
      'role="status"',
    )
  })

  test('the page of comments asked for is passed to the API', async () => {
    await get('/2025/03/post-1?cpage=2')
    expect(askedQueries.at(-1)).toContain('commentPage=2')
    await get('/2025/03/post-1?cpage=zero')
    expect(askedQueries.at(-1)).not.toContain('commentPage')
  })

  test('closed posts keep their comments without a form; with none, there is no section', async () => {
    const closed = await (await get('/2025/03/closed')).text()
    expect(closed).toContain('Comment 3')
    expect(closed).toContain('<p class="comments-closed">Comments are closed.</p>')
    expect(closed).not.toContain('class="comment-form"')
    expect(closed).not.toContain('replyto=')
    const quiet = await (await get('/2025/03/quiet')).text()
    expect(quiet).not.toContain('id="comments"')
    // Pages have no comments at all.
    expect(await (await get('/about')).text()).not.toContain('id="comments"')
  })

  test('where signing in is needed, the form says so and links back to the post', async () => {
    const html = await (await get('/2025/03/members')).text()
    expect(html).toContain('href="/admin/sign-in?return=%2F2025%2F03%2Fmembers%23respond"')
    expect(html).toContain('data-require-sign-in="true"')
    // Signed-in readers have no name to give, so the fields aren't required.
    expect(html).toMatch(
      /<input id="comment-name" name="authorName" autocomplete="name" maxlength="100">/,
    )
  })
})

describe.each(OWN_PARTS)('the site’s own header and footer in the $slug theme', (theme) => {
  test('take the place of the theme’s, as the server drew them', async () => {
    const html = await (await get(`/t/${theme.slug}/built`)).text()
    expect(html).toContain(
      `<header class="of-site-part of-site-part--header" data-fk-section="built-header" data-fk-label="built">${BUILT_HEADER}</header>`,
    )
    expect(html).toContain(
      `<footer class="of-site-part of-site-part--footer" data-fk-section="built-footer" data-fk-label="built">${BUILT_FOOTER}</footer>`,
    )
    expect(html).not.toContain(theme.header)
    expect(html).not.toContain(theme.footer)
    // Still one main landmark, and the skip link still leads to it.
    expect(html).toContain('href="#content"')
    expect(html.match(/<main /g)).toHaveLength(1)
  })

  test('a site with only a footer of its own keeps the theme’s header', async () => {
    const html = await (await get(`/t/${theme.slug}/half`)).text()
    expect(html).toContain(theme.header)
    expect(html).not.toContain(theme.footer)
    expect(html).toContain('of-site-part--footer')
  })

  test('a preview says so, and only a preview does', async () => {
    const previewed = await (await get(`/t/${theme.slug}/previewed`)).text()
    expect(previewed).toContain('<p class="of-preview-bar" role="note">')
    expect(previewed).toContain('It isn’t public yet.')
    const live = await (await get(`/t/${theme.slug}/built`)).text()
    expect(live).not.toContain('of-preview-bar')
  })
})

describe.each(OWN_PARTS)('the site’s own CSS in the $slug theme', (theme) => {
  test('comes after every stylesheet, first in the body, exactly as sent', async () => {
    const html = await (await get(`/t/${theme.slug}/styled`)).text()
    const style = `<style data-of-custom-css>${CUSTOM_CSS}</style>`
    expect(html).toContain(style)
    const at = html.indexOf(style)
    // Astro writes the theme's stylesheets at the end of the head; this wins over them.
    expect(html.lastIndexOf('rel="stylesheet"')).toBeLessThan(at)
    expect(html.indexOf('<body')).toBeLessThan(at)
    expect(html.indexOf('</style>', at)).toBe(at + style.length - '</style>'.length)
  })

  test('a site without any leaves nothing', async () => {
    const html = await (await get(`/t/${theme.slug}/built`)).text()
    expect(html).not.toContain('data-of-custom-css')
  })
})

describe.each(OWN_PARTS)('the $slug theme’s pages', (theme) => {
  test('load the layout blocks’ script once, which makes tabs, sliders and lightboxes work', async () => {
    const html = await (await get(`/t/${theme.slug}/built`)).text()
    const scripts = [
      ...html.matchAll(/<script type="module"(?: src="([^"]+)")?>([\s\S]*?)<\/script>/g),
    ]
    // A theme may add its own script beside it, for its menus; the blocks' comes exactly once.
    const codes = await Promise.all(
      scripts.map(async ([, src, inline]) =>
        src ? await (await get(src)).text() : (inline ?? ''),
      ),
    )
    const blocks = codes.filter((code) => code.includes('of-tabs__list'))
    expect(blocks).toHaveLength(1)
    for (const part of ['of-slider__controls', 'of-lightbox']) {
      expect(blocks[0]).toContain(part)
    }
  })
})

describe.each(OWN_PARTS)('the blog’s own templates in the $slug theme', (theme) => {
  test('a list the site built fills the page, in place of the theme’s', async () => {
    const html = await (await get(`/t/${theme.slug}/built-list`)).text()
    expect(html).toContain(BUILT_LIST)
    // The theme's own list of the same posts isn't there too.
    expect(html).not.toContain('href="/2025/03/post-1"')
    expect(html.match(/<main /g)).toHaveLength(1)
  })

  test('a post drawn in the site’s template keeps its comments, and has one title', async () => {
    const html = await (await get(`/t/${theme.slug}/templated`)).text()
    expect(html).toContain(TEMPLATED_POST)
    expect(html.match(/<h1/g)).toHaveLength(1)
    expect(html).toContain('Grace &lt;script&gt;')
  })

  test('a search says what was searched for, lists what matched, and can be searched again', async () => {
    const html = await (await get(`/t/${theme.slug}/search`)).text()
    expect(html).toContain('Search results for “garden”')
    expect(html).toContain('href="/2025/03/post-1"')
    expect(html).toMatch(/<form class="of-search" role="search" action="\/search" method="get">/)
    expect(html).toContain('value="garden"')
    const empty = await (await get(`/t/${theme.slug}/search-empty`)).text()
    expect(empty).toContain('Nothing matched. Try other words.')
  })
})

describe('searching', () => {
  test('a search box’s words lead to the search’s own address', async () => {
    const response = await get('/search?q=%20garden%20tools%20')
    expect(response.status).toBe(302)
    expect(response.headers.get('location')).toBe('/search/garden%20tools')
    const nothing = await get('/search?q=')
    expect(nothing.headers.get('location')).toBe('/search')
  })
})

describe('private previews', () => {
  test('a preview link’s token goes to the API, and the page is kept out of caches and search', async () => {
    const response = await get('/?preview=abc_DEF-123')
    expect(askedQueries.at(-1)).toContain('preview=abc_DEF-123')
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(response.headers.get('x-robots-tag')).toBe('noindex, nofollow')
    // The address carries the token, so it mustn't travel to other sites in the Referer header.
    expect(response.headers.get('referrer-policy')).toBe('no-referrer')
  })

  test('a look tried out on the Theme page goes to the API the same way', async () => {
    const response = await get('/category/travel?style-preview=payload.signature')
    expect(askedQueries.at(-1)).toContain('stylePreview=payload.signature')
    expect(response.headers.get('cache-control')).toBe('private, no-store')
  })

  test('an ordinary page passes neither on, and may be cached as before', async () => {
    const response = await get('/category/travel')
    expect(askedQueries.at(-1)).not.toContain('preview')
    expect(response.headers.get('cache-control')).toBeNull()
    expect(response.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin')
  })

  test('a value far too long to be a token is not passed on', async () => {
    await get(`/?preview=${'a'.repeat(300)}`)
    expect(askedQueries.at(-1)).not.toContain('preview')
  })
})

describe('the head', () => {
  test('every tag the server sends is written, escaped, with JSON-LD that can’t break out', async () => {
    const html = await (await get('/2025/03/post-1')).text()
    const head = html.slice(0, html.indexOf('</head>'))
    expect(head.match(/<title>/g)?.length).toBe(1)
    expect(head).toContain('<title>Hello &lt;world&gt; – Field Notes</title>')
    expect(head).toContain('<meta name="description" content="A &quot;quoted&quot; summary">')
    expect(head).toContain('<link rel="canonical" href="https://notes.example/2025/03/post-1">')
    // Inside a quoted attribute only quotes and ampersands need escaping.
    expect(head).toContain('<meta property="og:title" content="Hello <world>">')
    expect(head).toContain(
      '<link rel="alternate" href="https://notes.example/feed" type="application/rss+xml">',
    )
    const jsonLd = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(head)?.[1] ?? ''
    expect(jsonLd).not.toContain('</script>')
    expect(JSON.parse(jsonLd)).toEqual({
      '@type': 'BlogPosting',
      headline: '</script><script>alert(1)</script>',
    })
  })
})

describe('the theme list', () => {
  test('the admin can ask which themes are installed', async () => {
    const response = await get('/funa-cms-themes.json')
    expect(response.status).toBe(200)
    const { themes } = (await response.json()) as {
      themes: {
        slug: string
        name: string
        menus: Record<string, string>
        style: {
          palettes: { id: string; colors: Record<string, string>; dark: unknown }[]
          fonts: { id: string; heading: string }[]
        } | null
      }[]
    }
    expect(themes.map((theme) => [theme.slug, theme.name])).toEqual([
      ['default', 'Default'],
      ['harbor', 'Harbor'],
      ['folio', 'Folio'],
      ['gazette', 'Gazette'],
      ['dhivehi', 'Dhivehi News'],
      ['store', 'Store'],
      ['agency', 'Agency'],
    ])
    // Each says what kind of site it suits, for the admin's gallery to filter by.
    expect(themes.map((theme) => (theme as unknown as { category: string }).category)).toEqual([
      'blog',
      'business',
      'portfolio',
      'news',
      'news',
      'shop',
      'agency',
    ])
    expect(themes[0]?.menus).toEqual({ primary: 'Main menu', footer: 'Footer' })
    // Every theme offers palettes and fonts, with what the admin needs to show them.
    for (const theme of themes) {
      expect(theme.style?.palettes.length).toBeGreaterThanOrEqual(3)
      expect(theme.style?.fonts.length).toBeGreaterThanOrEqual(3)
      expect(theme.style?.palettes[0]?.colors['accent']).toMatch(/^#[0-9a-f]{6}$/)
    }
    expect(
      themes.find((theme) => theme.slug === 'harbor')?.style?.palettes.map((p) => p.id),
    ).toEqual(['harbor', 'sunrise', 'meadow', 'graphite'])
  })
})

describe.each(RICH)('the $slug theme’s richer pieces', (theme) => {
  const { slug } = theme

  test('the front page: the menu’s dropdowns, the phone menu, covers, social links and footer', async () => {
    const html = await (await get(`/t/${slug}/rich-home`)).text()
    if (theme.mark) {
      // No logo chosen: a mark from the site's initials, beside its name.
      expect(html).toContain('<span class="fk-mark" aria-hidden="true">FN</span>')
      expect(html).toContain('<span class="fk-brand-name">Field Notes</span>')
    }
    // The nested menu opens as a dropdown, with a button for keyboards and touch.
    expect(html).toMatch(
      /<button type="button" class="fk-sub-toggle" aria-expanded="false" aria-label="About: show the links under it">/,
    )
    expect(html).toContain(
      '<ul class="fk-sub"><li class="fk-sub-item"><a class="fk-sub-link" href="/about/team">Team</a>',
    )
    expect(html).toContain('<details class="fk-mobile">')
    // A post without a picture gets artwork, which screen readers skip.
    expect(html).toMatch(/class="fk-cover fk-cover--art fk-art-[a-z]+[^"]*"/)
    if (theme.cardMeta) {
      // Cards say their category and how long they take.
      expect(html).toContain('<a class="fk-chip" href="/category/travel">Travel</a>')
      expect(html).toContain('6 min read')
    }
    if (theme.recent) {
      expect(html).toContain('<a class="fk-recent-title" href="/2025/03/post-7">Newest notes</a>')
    }
    if (theme.topics) {
      expect(html).toMatch(
        /<a class="fk-topic" href="\/category\/travel">\s*Travel\s*<span class="fk-topic-count">\s*4/,
      )
    }
    // The site's profiles, each named; email isn't a website, so it opens in place.
    expect(html).toContain(
      'href="https://www.instagram.com/fieldnotes" title="Instagram" rel="me noopener" target="_blank"',
    )
    expect(html).toMatch(/href="mailto:hi@notes\.example" title="Email">/)
    expect(html).toContain('data-fk-top')
  })

  test('a post: its logo, sharing, author, neighbours and related posts', async () => {
    const html = await (await get(`/t/${slug}/rich-post`)).text()
    // The logo replaces the name, which becomes its text alternative; the sharp copy is used.
    expect(html).toContain(
      '<img class="fk-brand-logo" src="/media/logo-640w.webp" alt="Field Notes"',
    )
    expect(html).not.toContain('<span class="fk-brand-name">Field Notes</span>')
    expect(html).toContain(
      'href="https://x.com/intent/post?url=https%3A%2F%2Fnotes.example%2F2025%2F03%2Fpost-1&amp;text=Hello%20%3Cworld%3E"',
    )
    expect(html).toContain('data-fk-copy="https://notes.example/2025/03/post-1"')
    expect(html).toContain('A related one')
    if (theme.author) {
      expect(html).toContain('<aside class="fk-author" aria-label="About the author">')
    }
    if (theme.nav) {
      expect(html).toMatch(
        /<a class="fk-postnav-link fk-postnav-previous" href="\/2025\/03\/post-5" rel="prev">/,
      )
      expect(html).toContain('<span class="fk-postnav-title">The one after</span>')
    } else if (theme.slug === 'folio') {
      // Folio leads on to the next piece of work with a banner of its own.
      expect(html).toContain('<a class="fo-next" href="/2025/03/post-6" rel="next">')
    }
    if (theme.progress) {
      expect(html).toContain('<div class="fk-progress" hidden aria-hidden="true">')
      expect(html).toContain('data-fk-article')
    }
  })
})

describe.each(ARRANGED_THEMES)('the %s theme, arranged in the theme editor', (slug) => {
  test('draws the home sections in the order chosen, leaving out hidden ones', async () => {
    const html = await (await get(`/t/${slug}/arranged`)).text()
    expect(html).not.toContain('A hidden welcome')
    const hello = html.indexOf('Hello there')
    const book = html.indexOf('Book a call')
    const posts = html.indexOf('href="/2025/03/post-1"')
    expect(hello).toBeGreaterThan(-1)
    expect(book).toBeGreaterThan(hello)
    expect(posts).toBeGreaterThan(book)
    // The text block's paragraphs, escaped: it's plain text, never HTML.
    expect(html).toContain('<p>First.</p>')
    expect(html).toContain('<p>Second &lt;b&gt;.</p>')
    expect(html).toContain('href="/contact"')
    // Each section says what it is, for the theme editor to find it in the preview.
    expect(html).toContain('data-fk-section="hello" data-fk-label="text"')
    expect(html).toContain('data-fk-section="book" data-fk-label="cta"')
    expect(html).toContain('data-fk-section="header"')
    // The header doesn't stay at the top, and offers no search.
    expect(html).not.toContain('data-fk-header')
    expect(html).not.toContain('class="fk-mobile-search"')
  })

  test('a post leaves out the parts switched off', async () => {
    const html = await (await get(`/t/${slug}/arranged-post`)).text()
    expect(html).toContain('<p>First <strong>post</strong>.</p>')
    expect(html).not.toContain('data-fk-copy')
    expect(html).not.toContain('class="fk-author"')
    expect(html).not.toContain('class="fk-progress"')
    expect(html).not.toContain('A related one')
    expect(html).not.toContain('The one after')
    expect(html).toContain('data-fk-section="post"')
  })
})

describe('the Dhivehi News theme', () => {
  const html = async (name: string) => (await get(`/t/dhivehi/${name}`)).text()
  /** Words of the theme's own, which the Dhivehi theme never says in English. */
  const ENGLISH = [
    'Skip to content',
    '>Search<',
    'Latest',
    'min read',
    'Newer',
    'Older',
    'Share',
    'Copy link',
    'Written by',
    'About the author',
    'Comments',
    'Leave a comment',
    'Post comment',
    'Back to top',
    'show the links under it',
    'Topics',
    'More stories',
    'Page not found',
    'March',
  ]
  const thaana = /[ހ-޿]/

  test('every page is Dhivehi and right to left, whatever the site’s settings say', async () => {
    const page = await html('dv-home')
    expect(page).toContain('<html lang="dv" dir="rtl">')
    expect(page).toContain('<body class="dhivehi">')
    expect(page).toContain('<a class="skip-link" href="#content">ސީދާ ލިޔުމަށް</a>')
    expect(page).toContain(`--of-color-accent:#c8102e`)
    for (const english of ENGLISH) expect(page, english).not.toContain(english)
    // Today, in Dhivehi, with the day's name.
    expect(page).toMatch(
      /<p class="dh-dateline"><time datetime="[^"]+">[ހ-޿]+، \d+ [ހ-޿]+ \d{4}<\/time>/,
    )
  })

  test('the front page: the freshest headlines, the lead story, the news by section and the sections', async () => {
    const page = await html('dv-home')
    expect(page).toContain('ތާޒާ ޚަބަރު')
    expect(page).toContain('<a href="/2025/03/post-7">Newest notes</a>')
    // The lead story, then the next one numbered beside it under the section's Dhivehi title.
    expect(page).toContain('fk-card--overlay')
    expect(page).toContain('މުހިންމު ޚަބަރުތައް')
    expect(page.indexOf('href="/2025/03/post-1"')).toBeLessThan(
      page.indexOf('href="/2025/03/post-2"'),
    )
    expect(page).toContain('6 މިނިޓުގެ ކިޔުމެއް')
    expect(page).toContain('15 މާރިޗު 2025')
    expect(page).toContain('އެންމެ ފަހުގެ ޚަބަރުތައް')
    expect(page).toContain('<a class="fk-chip" href="/category/travel">Travel</a>')
    // Every section, as sections to browse, and pages of news in Dhivehi.
    expect(page).toContain('<nav class="dh-topics"')
    expect(page).toContain('href="/page/2"')
    expect(page).toContain('aria-label="ޞަފްޙާތައް"')
    expect(page).toContain('ކުރީގެ ލިޔުންތައް')
    // The menu and phone menu speak Dhivehi too.
    expect(page).toContain('aria-label="About: ތިރީގައިވާ ލިންކުތައް ދައްކާ"')
    expect(page).toContain('<summary class="fk-mobile-toggle" aria-label="މެނޫ">')
    expect(page).toContain('placeholder="ހޯދާ…"')
    // The footer: the latest and the sections, the rights, and back to the top.
    expect(page).toContain('<h2 class="fk-footer-heading">އެންމެ ފަހުގެ ލިޔުންތައް</h2>')
    expect(page).toContain('<h2 class="fk-footer-heading">މައުޟޫޢުތައް</h2>')
    expect(page).toContain('ހުރިހާ ޙައްޤެއް ލިބިގެންވޭ')
    expect(page).toContain('<span class="visually-hidden">މައްޗަށް</span>')
  })

  test('a story: its byline, sharing, author, neighbours, comments and more stories, in Dhivehi', async () => {
    const page = await html('dv-post')
    expect(page).toContain('Hello &lt;world&gt;</h1>')
    expect(page).toContain('<p>First <strong>post</strong>.</p>')
    for (const english of ENGLISH) expect(page, english).not.toContain(english)
    expect(page).toContain('<p class="fk-share-label">ޙިއްސާކުރައްވާ</p>')
    expect(page).toContain('title="X ގައި ޙިއްސާކުރައްވާ"')
    expect(page).toContain('data-fk-copied="ކޮޕީކުރެވިއްޖެ"')
    expect(page).toContain('<aside class="fk-author" aria-label="ލިޔުންތެރިޔާގެ ތަޢާރަފު">')
    expect(page).toContain('ކުރީގެ ލިޔުން')
    expect(page).toContain('<span class="fk-postnav-title">The one after</span>')
    expect(page).toContain('<span>ޓެގުތައް:</span>')
    expect(page).toContain('href="/tag/boats"')
    // Comments, escaped and threaded as ever, with the form in Dhivehi.
    expect(page).toContain('<h2 id="comments-title">3 ޚިޔާލު</h2>')
    expect(page).toContain('Grace &lt;script&gt;')
    expect(page).toContain('<h3 class="respond-title">ޚިޔާލު ފާޅުކުރައްވާ</h3>')
    expect(page).toContain('data-lang="dv"')
    expect(page).toContain('<button type="submit">ފޮނުވާ</button>')
    expect(page).toContain('16 މާރިޗު 2025')
    expect(page).toContain('ޞަފްޙާ 1 / 2')
    expect(page).toContain('A related one')
    expect(page).toContain('އިތުރު ޚަބަރުތައް')
  })

  test('a story keeps the language it’s marked with; one with none is Dhivehi', async () => {
    // Marked Arabic: still right to left, and said to be Arabic.
    expect(await html('dv-post')).toMatch(
      /<article class="dh-article dh-article-post" lang="ar" dir="rtl">/,
    )
    // Marked English: left to right inside the Dhivehi page.
    expect(await html('dv-post-english')).toMatch(
      /<article class="dh-article dh-article-post" lang="en" dir="ltr">/,
    )
    // Unmarked: the page's own Dhivehi, so nothing is added.
    expect(await html('dv-post-dhivehi')).toContain('<article class="dh-article dh-article-post">')
  })

  test('a page that isn’t there, and searching, say so in Dhivehi', async () => {
    const missing = await get('/t/dhivehi/dv-missing')
    expect(missing.status).toBe(404)
    const page = await missing.text()
    expect(page).toContain('<h1>ޞަފްޙާ ނުފެނުނު</h1>')
    expect(page).toContain('ފުރަތަމަ ޞަފްޙާއަށް ދާން')
    expect(page).toContain('aria-label="ސައިޓުގައި ހޯދާ"')
    for (const english of ENGLISH) expect(page, english).not.toContain(english)
    const search = await html('dv-search')
    expect(search).toContain('<h1>“garden” ހޯދުމުގެ ނަތީޖާ')
    expect(search).toContain('href="/2025/03/post-1"')
    expect(search).toContain('value="garden"')
    expect(await html('dv-search-empty')).toContain('އެއްވެސް ނަތީޖާއެއް ނުފެނުނު')
  })

  test('the site’s own header and footer take the theme’s place; a preview says so in Dhivehi', async () => {
    const built = await html('dv-built')
    expect(built).toContain(
      `<header class="of-site-part of-site-part--header" data-fk-section="built-header" data-fk-label="built">${BUILT_HEADER}</header>`,
    )
    expect(built).not.toContain('class="dh-masthead"')
    expect(built).not.toContain('class="dh-footer"')
    expect(built.match(/<main /g)).toHaveLength(1)
    const previewed = await html('dv-previewed')
    expect(previewed).toContain('<p class="of-preview-bar" role="note">ޕްރިވިއު:')
  })

  test('its stylesheet carries Thaana: the font that comes with it, and its own look', async () => {
    const page = await html('dv-home')
    const hrefs = [...page.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map(
      (match) => match[1],
    )
    let css = ''
    for (const href of hrefs) css += await (await get(href as string)).text()
    expect(css).toContain('.dh-topbar')
    expect(css).toContain('Noto Sans Thaana Variable')
    expect(css).toMatch(/unicode-range:[^;}]*U\+0?780-0?7B1/i)
    // The font's files are served by the site itself.
    const font = css.match(/url\(([^)]*noto-sans-thaana-thaana[^)]*\.woff2)\)/)?.[1]
    expect(font).toBeTruthy()
    expect((await get((font as string).replace(/^["']|["']$/g, ''))).status).toBe(200)
    expect(thaana.test(page)).toBe(true)
  })
})
