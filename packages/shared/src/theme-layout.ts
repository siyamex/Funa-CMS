import { z } from 'zod'
import { identifierSchema } from './common'

/**
 * How a theme's pages are put together, chosen in the theme editor: the home page as a list of
 * sections someone can reorder, hide, add to and fill in, and switches for what the header, footer and
 * post pages show. Kept in `theme.active.options.layout`. Every theme draws the same kinds of section
 * in its own style, and offers the ones that suit it.
 *
 * Anything unreadable falls back to the theme's own choice rather than failing, because a theme can
 * change what it offers between versions.
 */

export const sectionTypes = ['intro', 'featured', 'latest', 'topics', 'cta', 'text'] as const
export type SectionType = (typeof sectionTypes)[number]

export const isSectionType = (value: unknown): value is SectionType =>
  typeof value === 'string' && (sectionTypes as readonly string[]).includes(value)

/** What the editor says about each kind of section. */
export const sectionTypeInfo: Record<
  SectionType,
  {
    label: string
    description: string
    /** Only one of it on a page. */
    single: boolean
    /** It can't be taken off: the latest posts carry the page's paging. */
    required: boolean
  }
> = {
  intro: {
    label: 'Welcome banner',
    description: 'A big heading at the top, with a line of text and a button.',
    single: true,
    required: false,
  },
  featured: {
    label: 'Featured posts',
    description: 'The newest post shown large, with the next few beside it.',
    single: true,
    required: false,
  },
  latest: {
    label: 'Latest posts',
    description: 'Every post, newest first, with links to older pages.',
    single: true,
    required: true,
  },
  topics: {
    label: 'Topics',
    description: 'The categories with the most posts, to browse by.',
    single: true,
    required: false,
  },
  cta: {
    label: 'Call to action',
    description: 'A heading, a line of text and a button, on a band of colour.',
    single: false,
    required: false,
  },
  text: {
    label: 'Text',
    description: 'A heading and paragraphs of your own.',
    single: false,
    required: false,
  },
}

export const MAX_HOME_SECTIONS = 12
export const MAX_SECTION_TEXT = 500
/** Kept small enough to travel in the preview's signed address. */
export const MAX_LAYOUT_BYTES = 6000

// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what's refused.
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/

/** Plain text, trimmed, without control characters. A theme escapes it; it's never HTML. */
const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine((value) => !CONTROL.test(value), 'Use plain text')

/** Where a button goes: a path on the site, a web address, or an anchor on the page. */
export const sectionLinkSchema = z
  .string()
  .trim()
  .max(2048)
  .refine(
    (value) =>
      value === '' ||
      /^\/(?!\/)/.test(value) ||
      /^#[A-Za-z][\w-]*$/.test(value) ||
      /^https?:\/\/[^\s]+$/i.test(value) ||
      /^mailto:[^@\s]+@[^@\s]+$/i.test(value),
    'Use a path such as /contact, a web address, or a mailto: address',
  )

const base = {
  id: identifierSchema.max(40),
  /** Kept in the list, but not shown. */
  hidden: z.boolean().default(false),
}

export const homeSectionSchema = z.discriminatedUnion('type', [
  z.strictObject({
    ...base,
    type: z.literal('intro'),
    settings: z
      .strictObject({
        heading: text(120).default(''),
        text: text(MAX_SECTION_TEXT).default(''),
        buttonLabel: text(40).default(''),
        buttonUrl: sectionLinkSchema.default(''),
      })
      .prefault({}),
  }),
  z.strictObject({
    ...base,
    type: z.literal('featured'),
    settings: z
      .strictObject({
        title: text(80).default(''),
        /** How many posts beside the lead one. */
        count: z.number().int().min(0).max(4).default(3),
      })
      .prefault({}),
  }),
  z.strictObject({
    ...base,
    type: z.literal('latest'),
    settings: z.strictObject({ title: text(80).default('') }).prefault({}),
  }),
  z.strictObject({
    ...base,
    type: z.literal('topics'),
    settings: z.strictObject({ title: text(80).default('') }).prefault({}),
  }),
  z.strictObject({
    ...base,
    type: z.literal('cta'),
    settings: z
      .strictObject({
        heading: text(120).default(''),
        text: text(MAX_SECTION_TEXT).default(''),
        buttonLabel: text(40).default(''),
        buttonUrl: sectionLinkSchema.default(''),
      })
      .prefault({}),
  }),
  z.strictObject({
    ...base,
    type: z.literal('text'),
    settings: z
      .strictObject({
        heading: text(120).default(''),
        text: text(MAX_SECTION_TEXT).default(''),
      })
      .prefault({}),
  }),
])
export type HomeSection = z.output<typeof homeSectionSchema>
export type HomeSectionOf<T extends SectionType> = Extract<HomeSection, { type: T }>

const on = z.boolean().default(true).catch(true)

export const headerOptionsSchema = z
  .object({
    /** The header stays at the top as the page scrolls. */
    sticky: on,
    search: on,
    tagline: on,
    /** The call-to-action button some themes put in the header, to the Contact page. */
    button: on,
  })
  .prefault({})
  .catch({ sticky: true, search: true, tagline: true, button: true })

export const footerOptionsSchema = z
  .object({
    /** The site's name, tagline and social links. */
    about: on,
    recent: on,
    topics: on,
    menu: on,
    /** The invitation to get in touch some themes put above the footer. */
    invite: on,
  })
  .prefault({})
  .catch({ about: true, recent: true, topics: true, menu: true, invite: true })

export const postOptionsSchema = z
  .object({
    share: on,
    authorBox: on,
    postNav: on,
    related: on,
    readingBar: on,
  })
  .prefault({})
  .catch({ share: true, authorBox: true, postNav: true, related: true, readingBar: true })

const uniqueSections = (sections: readonly HomeSection[]) => {
  const ids = new Set(sections.map((section) => section.id))
  if (ids.size !== sections.length) return false
  for (const type of sectionTypes) {
    if (!sectionTypeInfo[type].single) continue
    if (sections.filter((section) => section.type === type).length > 1) return false
  }
  return true
}

/** What's saved: anything left out is the theme's own choice. */
export const themeLayoutSchema = z
  .object({
    /** The home page's sections in order, or left out for the theme's own arrangement. */
    home: z
      .array(homeSectionSchema)
      .max(MAX_HOME_SECTIONS)
      .refine(uniqueSections, 'Each section needs its own id, and some kinds only once')
      .optional(),
    header: headerOptionsSchema,
    footer: footerOptionsSchema,
    post: postOptionsSchema,
  })
  .refine(
    (layout) => new TextEncoder().encode(JSON.stringify(layout)).length <= MAX_LAYOUT_BYTES,
    'There’s too much text in the sections. Shorten some of it.',
  )
export type ThemeLayout = z.output<typeof themeLayoutSchema>

export const defaultThemeLayout: ThemeLayout = themeLayoutSchema.parse({})

/**
 * The layout in a stored `theme.active.options`, as far as it can be read: home sections that don't
 * fit are left out one by one, and switches that don't fit are the theme's own.
 */
export function themeLayoutOf(options: unknown): ThemeLayout {
  const raw = (options as { layout?: unknown } | null)?.layout
  if (typeof raw !== 'object' || raw === null) return defaultThemeLayout
  const value = raw as Record<string, unknown>
  const parsed = themeLayoutSchema.safeParse(value)
  if (parsed.success) return parsed.data
  // Keep what can be kept, rather than throwing away the whole page's arrangement for one typo.
  const sections = Array.isArray(value['home'])
    ? value['home']
        .map((section) => homeSectionSchema.safeParse(section))
        .flatMap((result) => (result.success ? [result.data] : []))
        .slice(0, MAX_HOME_SECTIONS)
    : undefined
  const home = sections && uniqueSections(sections) ? sections : undefined
  const rest = themeLayoutSchema.safeParse({
    header: value['header'],
    footer: value['footer'],
    post: value['post'],
  })
  const fallback = rest.success ? rest.data : defaultThemeLayout
  return home ? { ...fallback, home } : fallback
}

/**
 * The home page's sections as a theme should draw them: the site's arrangement, or the theme's own,
 * leaving out kinds the theme doesn't draw and hidden ones. The latest posts are always there, since
 * they carry the paging, at the end if the arrangement lost them.
 */
export function homeSectionsFor(
  layout: ThemeLayout,
  theme: { supports: readonly SectionType[]; defaults: readonly HomeSection[] },
): HomeSection[] {
  const chosen = (layout.home ?? [...theme.defaults]).filter((section) =>
    theme.supports.includes(section.type),
  )
  const shown = chosen.filter((section) => !section.hidden)
  if (!shown.some((section) => section.type === 'latest')) {
    shown.push({ id: 'latest', type: 'latest', hidden: false, settings: { title: '' } })
  }
  return shown
}

/** A section with its settings filled in, for a theme's own defaults. */
export function sectionOf<T extends SectionType>(
  type: T,
  id: string = type,
  settings: Record<string, unknown> = {},
): HomeSectionOf<T> {
  return homeSectionSchema.parse({ id, type, settings }) as HomeSectionOf<T>
}
