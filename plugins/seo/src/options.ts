import { z } from '@funa-cms/core-sdk'

/** The slug the plugin is known by, in `plugins.active` and in post meta. */
export const SEO_SLUG = 'seo'

/** Where a post's focus keyphrase is kept, in its `meta`. */
export const FOCUS_KEY = 'seoFocus'
export const MAX_FOCUS = 100

/** The kinds of post the SEO check is offered for. */
export const CHECKED_TYPES = ['post', 'page'] as const

export const titleFormats = ['page-site', 'page', 'site-page'] as const
export const separators = ['–', '|', '·', '—', '/', '•'] as const

/** A verification code as search consoles give them: letters, digits, `-` and `_`. */
const code = z
  .string()
  .trim()
  .max(120)
  .regex(/^[A-Za-z0-9_-]*$/, 'Paste just the code, the part inside content="…"')

const address = z
  .string()
  .trim()
  .max(2048)
  .refine(
    (value) => value === '' || /^https:\/\//.test(value) || /^\/(?!\/)/.test(value),
    'Use an address starting with https:// or /',
  )

/**
 * Everything the SEO plugin can be set to. Each field has a default, so a site that turns the plugin on
 * gets sensible behaviour before changing anything, and a stored value from an older version that's
 * missing a field still loads.
 */
export const seoOptionsSchema = z.object({
  /** How page titles read: the page then the site, the page alone, or the site then the page. */
  titleFormat: z.enum(titleFormats).default('page-site'),
  separator: z.enum(separators).default('–'),
  /** Shown when a page is shared and has no picture of its own. */
  defaultImage: address.default(''),
  /** The site's X (Twitter) account, for `twitter:site`. */
  twitterHandle: z
    .string()
    .trim()
    .max(16)
    .regex(/^@?[A-Za-z0-9_]{0,15}$/, 'Use the handle, such as @harbournotes')
    .default(''),
  verification: z
    .object({
      google: code.default(''),
      bing: code.default(''),
      yandex: code.default(''),
      pinterest: code.default(''),
    })
    .default({ google: '', bing: '', yandex: '', pinterest: '' }),
  /** Who's behind the site, for search engines' knowledge panels. */
  identity: z
    .object({
      kind: z.enum(['none', 'Organization', 'Person']).default('none'),
      name: z.string().trim().max(200).default(''),
      logo: address.default(''),
      /** The site's other profiles, one address each. */
      profiles: z
        .array(z.url({ protocol: /^https$/ }).max(2048))
        .max(10)
        .default([]),
    })
    .default({ kind: 'none', name: '', logo: '', profiles: [] }),
  /** Lists search engines are asked to leave out, so they index the posts themselves. */
  noindex: z
    .object({
      search: z.boolean().default(true),
      authors: z.boolean().default(false),
      terms: z.boolean().default(false),
      paged: z.boolean().default(false),
    })
    .default({ search: true, authors: false, terms: false, paged: false }),
})
export type SeoOptions = z.output<typeof seoOptionsSchema>

export const defaultSeoOptions: SeoOptions = seoOptionsSchema.parse({})
