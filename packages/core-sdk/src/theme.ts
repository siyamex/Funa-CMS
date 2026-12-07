import {
  HEX_COLOR,
  type HomeSection,
  homeSectionSchema,
  MAX_HOME_SECTIONS,
  pagedPath,
  readsBestOn,
  type SectionType,
  type SocialNetwork,
  sectionTypes,
  type TextDirection,
  type ThemeLayout,
  type ThemeStyleChoice,
} from '@funa-cms/shared'
import { z } from 'zod'
import { ThemeDefinitionError } from './errors'
import type { MetaTag } from './hook-catalog'

// ---------------------------------------------------------------------------------------------------
// What a theme is given: the JSON from `GET /api/site/page?path=`. Dates arrive as ISO strings.
// The server checks at compile time that what it sends matches these types exactly.
// ---------------------------------------------------------------------------------------------------

export interface ThemeImage {
  url: string
  width: number | null
  height: number | null
  alt: string
  /** Resized copies, smallest first, for `srcset`. Empty for images the server can't resize. */
  variants: { format: string; width: number; height: number; url: string }[]
}

export interface ThemeListItem {
  id: string
  type: string
  title: string
  excerpt: string | null
  /** Null only for a post that has no address, which a published post always has. */
  path: string | null
  publishedAt: string | null
  /** `path` is null for a byline that isn't an account on the site. */
  author: { id: string; name: string; path: string | null } | null
  featuredImage: ThemeImage | null
  /**
   * The post's main category: its first in the `category` taxonomy, or else in another nested one.
   * Null for a post with none, and for pages.
   */
  category: { name: string; path: string } | null
  /** How long the post takes to read, in whole minutes, at least one. */
  readingMinutes: number
}

/** A category with published posts, for a footer's or sidebar's list of topics. */
export interface ThemeTopic {
  name: string
  path: string
  /** How many published posts it has. */
  count: number
}

/** One of the site's profiles elsewhere, set under Theme. */
export interface ThemeSocialLink {
  network: SocialNetwork
  /** The network's name, such as "Instagram", for a label or beside an icon. */
  name: string
  /**
   * A web address; a `mailto:` address for email; or, for a feed, a path on the site. `socialSvg` in
   * `@funa-cms/core-sdk/icons` draws each network's mark.
   */
  url: string
}

export interface ThemeTermLink {
  taxonomy: string
  taxonomyName: string
  name: string
  slug: string
  path: string
}

export interface ThemePost extends ThemeListItem {
  slug: string
  /** Rendered and sanitised by the server. Safe to insert as HTML. */
  contentHtml: string
  /**
   * Laid out in sections by the page builder. Give it the page's whole width, without the narrow column
   * for reading, and leave the title to the page: its sections are its design.
   */
  designed: boolean
  /**
   * Drawn in the site's own post template, built in the page builder: `contentHtml` is the whole
   * post, title, details and all, and `designed` is true. Show nothing of the post's but that.
   */
  templated: boolean
  updatedAt: string
  /** The post's own language and direction, when they differ from the site's. */
  locale: string | null
  direction: TextDirection | null
  commentsOpen: boolean
  terms: ThemeTermLink[]
  seo: { title?: string; description?: string; noIndex?: boolean; canonicalUrl?: string } | null
}

export interface ThemeComment {
  id: string
  authorName: string
  /** Only ever http or https. Link it with `rel="nofollow ugc"`. */
  authorUrl: string | null
  /** Plain text, as the commenter typed it. Escape it; it is not HTML. */
  content: string
  createdAt: string
  /** Whether a reply is allowed here. Threads can't nest without end. */
  canReply: boolean
  replies: ThemeComment[]
}

export interface ThemeDiscussion {
  /** Approved comments on the post, on every page. */
  total: number
  /** Pages of threads. A thread is a top-level comment with all its replies. */
  page: number
  totalPages: number
  threads: ThemeComment[]
  /** True when this page was too large to carry every reply. */
  truncated: boolean
  /** Whether new comments are accepted. */
  open: boolean
  /** Only signed-in readers may comment. */
  requireSignIn: boolean
}

export interface ThemeListing {
  items: ThemeListItem[]
  page: number
  totalPages: number
  totalItems: number
  /** The listing's first page. Later pages are `pagedPath(basePath, n)`. */
  basePath: string
}

export type ThemeRoute =
  | { kind: 'home'; listing: ThemeListing }
  | {
      kind: 'post'
      post: ThemePost
      /** Null for a post type without comments. Present even when closed, to show past ones. */
      comments: ThemeDiscussion | null
      /** Up to three posts sharing a category or tag with this one. Empty for pages. */
      related: ThemeListItem[]
      /** The posts of the same type published just before and just after. Null for pages. */
      previous: ThemeListItem | null
      next: ThemeListItem | null
    }
  | {
      kind: 'term'
      taxonomy: { slug: string; name: string; hierarchical: boolean }
      term: { id: string; name: string; slug: string; description: string | null; path: string }
      listing: ThemeListing
    }
  | {
      kind: 'author'
      author: { id: string; name: string; image: string | null; path: string }
      listing: ThemeListing
    }
  | {
      kind: 'archive'
      postType: { slug: string; singular: string; plural: string }
      listing: ThemeListing
    }
  | {
      kind: 'search'
      /** What was searched for, as typed. Empty before anything's asked. */
      query: string
      listing: ThemeListing
    }
  | { kind: 'redirect'; location: string }
  | { kind: 'notFound' }

/** The routes a template can be asked to render. Redirects never reach one. */
export type RenderableRoute = Exclude<ThemeRoute, { kind: 'redirect' }>

/** What every template is given. `route` is `page.route`, narrowed: it is never a redirect. */
export interface TemplateProps<Route extends RenderableRoute = RenderableRoute> {
  page: ThemePage
  route: Route
}

export interface ThemeMenuItem {
  label: string
  href: string
  openInNewTab: boolean
  children: ThemeMenuItem[]
}

export interface ThemeSite {
  title: string
  tagline: string
  /** The site's public address, without a trailing slash. */
  url: string
  locale: string
  direction: TextDirection
  timezone: string
  /**
   * The logo chosen under Theme, to show in place of the site's name, or null for the theme's own
   * mark. `showTitle` asks for the name beside it too.
   */
  logo: { image: ThemeImage; showTitle: boolean } | null
  /** The site's profiles elsewhere, in the order they were listed. */
  social: ThemeSocialLink[]
}

/**
 * What goes in the page's `<head>`, worked out by the server and passed through the `seo:metaTags`
 * filter, so plugins can change it: the title, description, robots, canonical address, OpenGraph and
 * Twitter tags, feed links and JSON-LD. Render every one; `HeadTags` in the default theme does.
 */
export type ThemeMetaTag = MetaTag

export interface ThemePage {
  site: ThemeSite
  head: ThemeMetaTag[]
  /** Every menu, by location name, with unpublished targets already left out. */
  menus: Record<string, ThemeMenuItem[]>
  /** The active theme, and the palette, fonts and accent the site chose for it. */
  theme: {
    slug: string
    options: ThemeStyleChoice
    /** The site's own fonts, uploaded under Theme, which `options` may pick for headings or text. */
    fonts: ThemeFontFamily[]
    /**
     * How the site arranged the theme's pages in the theme editor: its home sections, or none for
     * the theme's own, and what the header, footer and post pages show. `homeSections` in the kit
     * turns it into the sections to draw.
     */
    layout: ThemeLayout
  }
  /**
   * A header and footer the site built with the page builder, as HTML to show in place of the theme's
   * own, inside `<header>` and `<footer>`. Rendered and sanitised by the server. Null where the site
   * uses the theme's. `SitePart` in the theme kit shows one.
   */
  parts: {
    header: string | null
    footer: string | null
    /**
     * A list of posts the site built a template for: the whole of the page's content, in place of the
     * theme's own list. The theme kit's layouts show it in `<main>`, at the page's whole width.
     */
    main: string | null
  }
  /**
   * Set when the page is a private preview: of a draft, through a link someone shared, or of a look
   * tried on the Theme page. Such a page is never cached or indexed; a theme may say it's a preview.
   */
  preview: { kind: 'draft' | 'style' } | null
  /**
   * The site's own CSS, then the page's, to apply after the theme's styles, or null when there's none.
   * Already safe inside a `<style>` element. `CustomCss` in the theme kit puts it first in `<body>`,
   * which comes after every stylesheet in the head, so it wins over the theme's own rules.
   */
  customCss: string | null
  /** The latest published posts, for a footer or sidebar. Leaves out the post being shown. */
  recent: ThemeListItem[]
  /** Breaking news, newest first. Absent or null when the site has no such thing. */
  alerts: ThemeListItem[] | null
  /** The categories with the most published posts, most first. */
  topics: ThemeTopic[]
  route: ThemeRoute
}

// ---------------------------------------------------------------------------------------------------
// Template hierarchy
// ---------------------------------------------------------------------------------------------------

/**
 * The templates that could render `route`, most specific first, in a template
 * hierarchy. The first one the theme has is used. Every list ends in `index`, which every
 * theme must have, except `404`, which falls back to `index` too.
 */
export function templateCandidates(route: RenderableRoute): string[] {
  switch (route.kind) {
    case 'home':
      return ['home', 'index']
    case 'post': {
      const { type, slug } = route.post
      if (type === 'page') return [`page-${slug}`, 'page', 'singular', 'index']
      return [`single-${type}-${slug}`, `single-${type}`, 'single', 'singular', 'index']
    }
    case 'term': {
      const { taxonomy, term } = route
      // The two built-in taxonomies have their own short names.
      if (taxonomy.slug === 'category' || taxonomy.slug === 'tag') {
        return [`${taxonomy.slug}-${term.slug}`, taxonomy.slug, 'archive', 'index']
      }
      return [
        `taxonomy-${taxonomy.slug}-${term.slug}`,
        `taxonomy-${taxonomy.slug}`,
        'taxonomy',
        'archive',
        'index',
      ]
    }
    case 'author':
      return ['author', 'archive', 'index']
    case 'archive':
      return [`archive-${route.postType.slug}`, 'archive', 'index']
    case 'search':
      return ['search', 'archive', 'index']
    case 'notFound':
      return ['404', 'index']
  }
}

// ---------------------------------------------------------------------------------------------------
// Defining a theme
// ---------------------------------------------------------------------------------------------------

/** One of the site's own fonts: its files, each a weight and style, served by the site. */
export interface ThemeFontFamily {
  id: string
  name: string
  faces: { url: string; weight: number; style: 'normal' | 'italic'; format: string }[]
}

/**
 * A palette's colours, as `#rrggbb`. `text` and `muted` are for writing on the background; each
 * `on…` colour is for writing on the colour before it. These become the layout blocks' tokens, so
 * sections in the page builder follow the palette too.
 */
export interface ThemeColors {
  background: string
  text: string
  muted: string
  surface: string
  border: string
  accent: string
  onAccent: string
  contrast: string
  onContrast: string
}

export interface ThemePalette {
  id: string
  label: string
  colors: ThemeColors
  /** Used where the reader's device prefers dark. Left out, the palette is the same in both. */
  dark?: ThemeColors
}

/** Two font stacks. Fonts on the reader's own device, so pages load nothing from elsewhere. */
export interface ThemeFontPair {
  id: string
  label: string
  heading: string
  body: string
}

/** What a site can choose for a theme. The first palette and pairing are where it starts. */
export interface ThemeStyle {
  palettes: ThemePalette[]
  fonts: ThemeFontPair[]
}

/** What kind of site a theme suits, for the admin to group and filter themes by. */
export const themeCategories = [
  'blog',
  'news',
  'shop',
  'portfolio',
  'business',
  'agency',
  'other',
] as const
export type ThemeCategory = (typeof themeCategories)[number]

export interface ThemeDefinition<Template> {
  /** Matches the `theme.active` setting. Lower-case letters, digits and hyphens. */
  slug: string
  name: string
  version: string
  description?: string
  /** What kind of site it suits. Left out, it's listed under Other. */
  category?: ThemeCategory
  /**
   * Whether it lays pages out right to left, for Arabic, Hebrew, Persian or Urdu: written with logical
   * properties throughout, so it mirrors by the page's `dir` alone. Shown as a badge in the admin.
   */
  rtl?: boolean
  /** Menu locations the theme shows, by name, with a label for the admin. */
  menus: Record<string, string>
  /** Palettes and fonts the site may choose from, on the Theme page. */
  style?: ThemeStyle
  /**
   * The home page's sections the theme draws, and how it arranges them until the site chooses: what
   * the theme editor offers to reorder, add, hide and fill in. Left out, the theme has no sections.
   */
  sections?: ThemeSections
  /** By template name. `index` is required: it renders anything nothing more specific does. */
  templates: Record<string, Template>
}

/** The home page sections a theme draws, and its own arrangement of them. */
export interface ThemeSections {
  supports: readonly SectionType[]
  /** In order. Made with `sectionOf` from `@funa-cms/shared`. */
  defaults: readonly HomeSection[]
}

export type ThemeInput<Template> = Omit<ThemeDefinition<Template>, 'menus'> & {
  menus?: Record<string, string>
}

const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

const hex = z.string().regex(HEX_COLOR, 'Use a colour written as #rrggbb')
const colorsShape = z.strictObject({
  background: hex,
  text: hex,
  muted: hex,
  surface: hex,
  border: hex,
  accent: hex,
  onAccent: hex,
  contrast: hex,
  onContrast: hex,
})
/**
 * Font names and the generic families, separated by commas. Nothing that could end the `<style>` the
 * stacks are written into.
 */
const fontStack = z
  .string()
  .min(1)
  .max(300)
  .regex(/^[A-Za-z0-9 ,"'.-]+$/, 'Use font names, quotes, spaces and commas only')
const choiceId = z
  .string()
  .max(64)
  .regex(/^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*$/, 'Use a lower-case id')
const uniqueIds = (items: { id: string }[]) =>
  new Set(items.map((item) => item.id)).size === items.length
const themeStyleShape = z.strictObject({
  palettes: z
    .array(
      z.strictObject({
        id: choiceId,
        label: z.string().trim().min(1).max(60),
        colors: colorsShape,
        dark: colorsShape.optional(),
      }),
    )
    .min(1)
    .max(12)
    .refine(uniqueIds, 'Palette ids must differ'),
  fonts: z
    .array(
      z.strictObject({
        id: choiceId,
        label: z.string().trim().min(1).max(60),
        heading: fontStack,
        body: fontStack,
      }),
    )
    .min(1)
    .max(12)
    .refine(uniqueIds, 'Font pairing ids must differ'),
})

const themeShape = z.strictObject({
  slug: z.string().max(64).regex(NAME, 'Use lower-case letters, digits and single hyphens'),
  name: z.string().trim().min(1).max(100),
  version: z
    .string()
    .regex(/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/, 'Use a semantic version such as 1.0.0'),
  description: z.string().max(500).optional(),
  category: z.enum(themeCategories).optional(),
  rtl: z.boolean().optional(),
  style: themeStyleShape.optional(),
  sections: z
    .strictObject({
      supports: z.array(z.enum(sectionTypes)).min(1),
      defaults: z.array(homeSectionSchema).max(MAX_HOME_SECTIONS),
    })
    .refine(
      (sections) => sections.defaults.every((section) => sections.supports.includes(section.type)),
      'Every default section must be one the theme supports',
    )
    .refine(
      (sections) => sections.supports.includes('latest'),
      'A theme with sections must draw the latest posts, which carry the paging',
    )
    .optional(),
  menus: z.record(
    z.string().max(64).regex(NAME, 'Use lower-case letters, digits and single hyphens'),
    z.string().trim().min(1).max(100),
  ),
  // Template names include post and term slugs, which may be in any script.
  templates: z
    .record(z.string().min(1).max(300), z.unknown())
    .refine((templates) => 'index' in templates, 'A theme needs an `index` template'),
})

/** Checks a theme's definition, so a mistake shows when the site starts rather than on some page. */
export function defineTheme<Template>(input: ThemeInput<Template>): ThemeDefinition<Template> {
  const parsed = themeShape.safeParse({ ...input, menus: input.menus ?? {} })
  if (!parsed.success) {
    const problems = parsed.error.issues.map(
      (issue) => `${issue.path.join('.') || 'theme'}: ${issue.message}`,
    )
    throw new ThemeDefinitionError(
      `Theme "${String(input.slug)}" is not valid: ${problems.join('; ')}`,
    )
  }
  for (const [name, template] of Object.entries(input.templates)) {
    if (template === undefined || template === null) {
      throw new ThemeDefinitionError(`Theme "${input.slug}": template "${name}" is empty`)
    }
  }
  return Object.freeze({ ...input, menus: input.menus ?? {} })
}

/** The template to render `route` with, and its name. */
export function resolveTemplate<Template>(
  theme: ThemeDefinition<Template>,
  route: RenderableRoute,
): { name: string; template: Template } {
  for (const name of templateCandidates(route)) {
    const template = Object.hasOwn(theme.templates, name) ? theme.templates[name] : undefined
    if (template !== undefined) return { name, template }
  }
  // defineTheme makes sure `index` exists, so this is only reachable with a hand-built theme.
  throw new ThemeDefinitionError(`Theme "${theme.slug}" has no \`index\` template`)
}

/** Picks the active theme, or the fallback when the site names one that isn't installed. */
export function chooseTheme<Template>(
  themes: readonly ThemeDefinition<Template>[],
  slug: string,
  fallback: string,
): ThemeDefinition<Template> {
  const chosen =
    themes.find((theme) => theme.slug === slug) ?? themes.find((theme) => theme.slug === fallback)
  if (!chosen)
    throw new ThemeDefinitionError(`No theme "${slug}", and no fallback theme "${fallback}" either`)
  return chosen
}

// ---------------------------------------------------------------------------------------------------
// Helpers for templates
// ---------------------------------------------------------------------------------------------------

/** The language and direction of the page: the post's own when it has them, else the site's. */
export function pageLanguage(page: ThemePage): { lang: string; dir: TextDirection } {
  const post = page.route.kind === 'post' ? page.route.post : null
  return { lang: post?.locale ?? page.site.locale, dir: post?.direction ?? page.site.direction }
}

export type PaginationItem =
  | { kind: 'page'; page: number; path: string; current: boolean }
  | { kind: 'gap' }

export interface Pagination {
  previous: string | null
  next: string | null
  /** The first and last pages, the current one, and `around` pages either side of it. */
  items: PaginationItem[]
}

/** Links for a listing's pages. Gaps stand in for runs of pages left out. */
export function pagination(listing: ThemeListing, around = 2): Pagination {
  const { page, totalPages, basePath } = listing
  const pathOf = (n: number) => pagedPath(basePath, n)
  const shown = new Set<number>([1, totalPages])
  for (let n = page - around; n <= page + around; n += 1)
    if (n >= 1 && n <= totalPages) shown.add(n)
  const items: PaginationItem[] = []
  let last = 0
  for (const n of [...shown].sort((a, b) => a - b)) {
    // A gap of exactly one page is shown as that page: a "…" there would hide no more than a number.
    if (n - last === 2)
      items.push({ kind: 'page', page: n - 1, path: pathOf(n - 1), current: false })
    else if (n - last > 2) items.push({ kind: 'gap' })
    items.push({ kind: 'page', page: n, path: pathOf(n), current: n === page })
    last = n
  }
  return {
    previous: page > 1 ? pathOf(page - 1) : null,
    next: page < totalPages ? pathOf(page + 1) : null,
    items,
  }
}

const IMAGE_TYPES: Record<string, string> = {
  avif: 'image/avif',
  webp: 'image/webp',
  jpeg: 'image/jpeg',
  png: 'image/png',
}
/** Best compression first: browsers take the first `<source>` they support. */
const FORMAT_ORDER = ['avif', 'webp', 'jpeg', 'png']

const EXTENSION_FORMATS: Record<string, string> = {
  jpg: 'jpeg',
  jpeg: 'jpeg',
  png: 'png',
  webp: 'webp',
  avif: 'avif',
}

/** Spaces and commas separate `srcset` entries, so they can't appear raw in a URL there. */
const srcsetUrl = (url: string) => url.replaceAll(' ', '%20').replaceAll(',', '%2C')

/**
 * `<source>` elements for a `<picture>`: one per format the server made copies in, best first, each
 * listing every width. The original goes into the list for its own format, since the server doesn't
 * make a same-format copy at full size. The `<img>` inside keeps the original as its `src`.
 */
export function imageSources(image: ThemeImage): { type: string; srcset: string }[] {
  const byFormat = new Map<string, { url: string; width: number }[]>()
  for (const variant of image.variants) {
    if (!(variant.format in IMAGE_TYPES)) continue
    const list = byFormat.get(variant.format) ?? []
    list.push({ url: variant.url, width: variant.width })
    byFormat.set(variant.format, list)
  }
  const extension = /\.([a-z0-9]+)(?:[?#]|$)/i.exec(image.url)?.[1]?.toLowerCase() ?? ''
  const originalFormat = EXTENSION_FORMATS[extension]
  if (originalFormat && image.width) {
    const list = byFormat.get(originalFormat)
    if (list && !list.some((entry) => entry.width === image.width))
      list.push({ url: image.url, width: image.width })
  }
  return FORMAT_ORDER.filter((format) => byFormat.has(format)).map((format) => ({
    type: IMAGE_TYPES[format] as string,
    srcset: (byFormat.get(format) ?? [])
      .sort((a, b) => a.width - b.width)
      .map((entry) => `${srcsetUrl(entry.url)} ${entry.width}w`)
      .join(', '),
  }))
}

const dateFormats = new Map<string, Intl.DateTimeFormat>()

/**
 * A date as readers expect it, in the site's language and time zone. An unknown time zone or locale
 * falls back to UTC or English rather than breaking the page.
 */
export function formatDate(iso: string, locale: string, timeZone: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const key = `${locale}|${timeZone}`
  let format = dateFormats.get(key)
  if (!format) {
    format = makeFormat(locale, timeZone)
    if (dateFormats.size > 100) dateFormats.clear()
    dateFormats.set(key, format)
  }
  return format.format(date)
}

function makeFormat(locale: string, timeZone: string): Intl.DateTimeFormat {
  const options: Intl.DateTimeFormatOptions = { dateStyle: 'long' }
  for (const [tryLocale, tryZone] of [
    [locale, timeZone],
    [locale, 'UTC'],
    ['en', timeZone],
    ['en', 'UTC'],
  ] as const) {
    try {
      return new Intl.DateTimeFormat(tryLocale, { ...options, timeZone: tryZone })
    } catch {
      // RangeError for an unknown zone or a malformed locale. Try the next combination.
    }
  }
  return new Intl.DateTimeFormat('en', options)
}

/**
 * JSON-LD as text for `<script type="application/ld+json">`. `<` is escaped, so text such as a title
 * containing `</script>` can't end the script early, and so are the two line separators JavaScript
 * once treated as line ends.
 */
export function jsonLdText(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
}

// ---------------------------------------------------------------------------------------------------
// The site's chosen palette and fonts
// ---------------------------------------------------------------------------------------------------

/** The palette and fonts a choice comes to, falling back to the theme's first for what it doesn't name. */
export function resolveThemeStyle(
  theme: { style?: ThemeStyle | undefined },
  choice: ThemeStyleChoice,
): { palette: ThemePalette; font: ThemeFontPair; accent: string | null } | null {
  const style = theme.style
  if (!style) return null
  const palette =
    style.palettes.find((each) => each.id === choice.palette) ?? (style.palettes[0] as ThemePalette)
  const font =
    style.fonts.find((each) => each.id === choice.font) ?? (style.fonts[0] as ThemeFontPair)
  const accent = choice.accent && HEX_COLOR.test(choice.accent) ? choice.accent.toLowerCase() : null
  return { palette, font, accent }
}

function colorVariables(colors: ThemeColors, accent: string | null): string {
  const onAccent = accent
    ? readsBestOn(accent) === 'light'
      ? '#ffffff'
      : '#111111'
    : colors.onAccent
  const values: [string, string][] = [
    ['--of-color-background', colors.background],
    ['--of-color-on-background', colors.text],
    ['--of-color-surface', colors.surface],
    ['--of-color-on-surface', colors.text],
    ['--of-color-accent', accent ?? colors.accent],
    ['--of-color-on-accent', onAccent],
    ['--of-color-contrast', colors.contrast],
    ['--of-color-on-contrast', colors.onContrast],
    ['--theme-text', colors.text],
    ['--theme-muted', colors.muted],
    ['--theme-border', colors.border],
  ]
  // Checked again here, so a theme that skipped `defineTheme` still can't end the `<style>`.
  return values
    .filter(([, value]) => HEX_COLOR.test(value))
    .map(([name, value]) => `${name}:${value}`)
    .join(';')
}

const FONT_STACK = /^[A-Za-z0-9 ,"'.-]{1,300}$/

/** The layout choices' values, as the shared tokens every theme reads. */
const LAYOUT_TOKENS = {
  textSize: {
    small: ['--of-font-scale:0.9375'],
    large: ['--of-font-scale:1.0625'],
    larger: ['--of-font-scale:1.125'],
  },
  width: {
    narrow: ['--of-width-scale:0.85'],
    wide: ['--of-width-scale:1.2'],
    full: ['--of-width-scale:100'],
  },
  spacing: { compact: ['--of-space-scale:0.75'], roomy: ['--of-space-scale:1.3'] },
  corners: {
    square: ['--of-radius:0', '--of-radius-small:0', '--of-radius-large:0'],
    soft: ['--of-radius:0.5rem', '--of-radius-small:0.25rem', '--of-radius-large:0.75rem'],
    round: ['--of-radius:1rem', '--of-radius-small:0.5rem', '--of-radius-large:1.5rem'],
  },
  buttons: {
    square: ['--of-button-radius:0'],
    rounded: ['--of-button-radius:0.5rem'],
    pill: ['--of-button-radius:999px'],
  },
} as const satisfies Record<string, Record<string, readonly string[]>>

/** The tokens for the layout choices made, or none: each choice left out keeps the theme's own. */
function layoutVariables(choice: ThemeStyleChoice): string[] {
  const out: string[] = []
  for (const key of Object.keys(LAYOUT_TOKENS) as (keyof typeof LAYOUT_TOKENS)[]) {
    const value = choice[key]
    const tokens: Record<string, readonly string[]> = LAYOUT_TOKENS[key]
    // Only the listed values, so nothing from the stored setting reaches the CSS as written.
    if (typeof value === 'string' && Object.hasOwn(tokens, value))
      out.push(...(tokens[value] ?? []))
  }
  return out
}

/**
 * The CSS for the site's chosen look, as variables on `:root`: the palette and fonts as the layout
 * blocks' `--of-*` tokens and the theme's own `--theme-*` ones, then the layout choices as
 * `--of-font-scale`, `--of-width-scale`, `--of-space-scale`, `--of-radius*` and `--of-button-radius`.
 * Write it in a `<style>` in the page's head, after the theme's stylesheet. Every value is a colour
 * checked as `#rrggbb`, a font stack checked by `defineTheme` or one of a fixed list, so it can't end
 * the `<style>` early. Empty when nothing applies.
 */
/** What a font file's address and format must look like to be written into a stylesheet. */
const FONT_URL = /^(?:\/|https:\/\/)[A-Za-z0-9/_.~%+=&?:-]{1,1000}$/
const FONT_FORMATS = new Set(['woff2', 'woff', 'truetype', 'opentype'])
const FONT_ID = /^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*$/

/** The family's name in CSS: its id, prefixed, so it can never clash with a font on the device. */
export const fontFamilyCssName = (id: string) => `funa-${id}`

/**
 * The `@font-face` rules for the families chosen, and the stack each is used in: the family first, then
 * the theme's own fonts, so text shows at once and swaps when the file arrives. Anything not checked
 * as safe is left out, leaving the theme's fonts.
 */
function customFonts(
  choice: ThemeStyleChoice,
  families: readonly ThemeFontFamily[],
  fallback: { heading: string; body: string },
): { faces: string; heading: string | null; body: string | null } {
  const usable = (id: string | undefined) => {
    if (!id || !FONT_ID.test(id)) return null
    const family = families.find((each) => each.id === id)
    if (!family) return null
    const faces = family.faces.filter(
      (face) =>
        FONT_URL.test(face.url) &&
        FONT_FORMATS.has(face.format) &&
        Number.isInteger(face.weight) &&
        face.weight >= 100 &&
        face.weight <= 900 &&
        (face.style === 'normal' || face.style === 'italic'),
    )
    return faces.length > 0 ? { id, faces } : null
  }
  const heading = usable(choice.headingFont)
  const body = usable(choice.bodyFont)
  const written = new Set<string>()
  let faces = ''
  for (const family of [heading, body]) {
    if (!family || written.has(family.id)) continue
    written.add(family.id)
    for (const face of family.faces) {
      faces += `@font-face{font-family:"${fontFamilyCssName(family.id)}";src:url("${face.url}") format("${face.format}");font-weight:${face.weight};font-style:${face.style};font-display:swap}`
    }
  }
  return {
    faces,
    heading: heading ? `"${fontFamilyCssName(heading.id)}", ${fallback.heading}` : null,
    body: body ? `"${fontFamilyCssName(body.id)}", ${fallback.body}` : null,
  }
}

const SYSTEM_STACK = 'system-ui, sans-serif'

export function themeStyleCss(
  theme: { style?: ThemeStyle | undefined },
  choice: ThemeStyleChoice,
  families: readonly ThemeFontFamily[] = [],
): string {
  const resolved = resolveThemeStyle(theme, choice)
  const layout = layoutVariables(choice)
  const mode = choice.colorMode === 'light' || choice.colorMode === 'dark' ? choice.colorMode : null
  const scheme = mode ? [`color-scheme:${mode}`] : []
  // Themes set their own radius, widths and colour scheme on `:root`, and their stylesheet may come
  // after this one, so the choices are written with a little more weight to win either way.
  const declarations = [...layout, ...scheme]
  const chosen = declarations.length > 0 ? `:root:root{${declarations.join(';')}}` : ''
  const pairing =
    resolved && FONT_STACK.test(resolved.font.heading) && FONT_STACK.test(resolved.font.body)
      ? resolved.font
      : null
  const own = customFonts(choice, families, {
    heading: pairing?.heading ?? SYSTEM_STACK,
    body: pairing?.body ?? SYSTEM_STACK,
  })
  const fontDeclarations = [
    ...(own.heading
      ? [`--theme-font-heading:${own.heading}`, `--of-font-heading:${own.heading}`]
      : []),
    ...(own.body ? [`--theme-font-body:${own.body}`, `--of-font-body:${own.body}`] : []),
  ]
  // The site's own fonts win over the theme's pairing, as the layout choices do.
  const ownFonts = fontDeclarations.length > 0 ? `:root:root{${fontDeclarations.join(';')}}` : ''
  if (!resolved) return own.faces + chosen + ownFonts
  const { palette, accent } = resolved
  const fonts = pairing
    ? `;--theme-font-heading:${pairing.heading};--theme-font-body:${pairing.body};--of-font-heading:${pairing.heading};--of-font-body:${pairing.body}`
    : ''
  // Always dark uses the palette's dark colours where it has them; always light never switches.
  const base = mode === 'dark' && palette.dark ? palette.dark : palette.colors
  let css = `:root{${colorVariables(base, accent)}${fonts}}`
  if (palette.dark && mode === null) {
    css += `@media (prefers-color-scheme: dark){:root{${colorVariables(palette.dark, accent)}}}`
  }
  return own.faces + css + chosen + ownFonts
}

/** What the admin is told about an installed theme, to offer it on the Theme page. */
export interface ThemeSummary {
  slug: string
  name: string
  version: string
  description: string | null
  category: ThemeCategory
  /** Whether it supports right-to-left pages. */
  rtl: boolean
  /** Menu locations, by name, with the label the admin shows. */
  menus: Record<string, string>
  /** The palettes and fonts it offers, for the admin to show and choose from. Null for none. */
  style: {
    palettes: { id: string; label: string; colors: ThemeColors; dark: ThemeColors | null }[]
    fonts: ThemeFontPair[]
  } | null
  /** The home page sections it draws and its own arrangement, for the theme editor. Null for none. */
  sections: { supports: SectionType[]; defaults: HomeSection[] } | null
}

export const themeSummary = <Template>(theme: ThemeDefinition<Template>): ThemeSummary => ({
  slug: theme.slug,
  name: theme.name,
  version: theme.version,
  description: theme.description ?? null,
  category: theme.category ?? 'other',
  rtl: theme.rtl ?? false,
  menus: { ...theme.menus },
  sections: theme.sections
    ? { supports: [...theme.sections.supports], defaults: [...theme.sections.defaults] }
    : null,
  style: theme.style
    ? {
        palettes: theme.style.palettes.map((palette) => ({
          id: palette.id,
          label: palette.label,
          colors: { ...palette.colors },
          dark: palette.dark ? { ...palette.dark } : null,
        })),
        fonts: theme.style.fonts.map((font) => ({ ...font })),
      }
    : null,
})
