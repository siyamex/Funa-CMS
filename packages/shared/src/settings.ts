import { z } from 'zod'
import { siteCssSchema } from './code'
import {
  identifierSchema,
  idSchema,
  localeSchema,
  safeUrlSchema,
  textDirectionSchema,
} from './common'
import { formNotifySchema } from './forms'
import { isSocialUrl, MAX_SOCIAL_LINKS, type SocialNetwork, socialNetworks } from './interactive'
import { imageVariantSettingsSchema } from './media'

const MAX_MENU_DEPTH = 8

export type NavItem = {
  id: string
  label: string
  target: { kind: 'url'; url: string } | { kind: 'post'; postId: string }
  openInNewTab: boolean
  children: NavItem[]
}

const navItemSchema: z.ZodType<NavItem> = z.strictObject({
  id: z.string().min(1).max(64),
  label: z.string().trim().min(1).max(200),
  target: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('url'), url: safeUrlSchema }),
    z.strictObject({ kind: z.literal('post'), postId: idSchema }),
  ]),
  openInNewTab: z.boolean(),
  children: z.array(z.lazy(() => navItemSchema)),
})

function menuDepth(items: readonly NavItem[]): number {
  let depth = 0
  for (const item of items) depth = Math.max(depth, 1 + menuDepth(item.children))
  return depth
}

export const navMenusSchema = z.record(
  identifierSchema,
  z.array(navItemSchema).refine((items) => menuDepth(items) <= MAX_MENU_DEPTH, {
    message: `Menus can nest at most ${MAX_MENU_DEPTH} levels`,
  }),
)

/**
 * The look a site chose for its theme: one of the theme's palettes and font pairings, and an accent
 * colour of its own. Kept in `theme.active.options`. Anything else there is left for the theme, and a
 * value that doesn't fit is ignored rather than refused, since a theme can change its palettes.
 */
export const themeStyleChoiceSchema = z.object({
  palette: identifierSchema.optional().catch(undefined),
  font: identifierSchema.optional().catch(undefined),
  accent: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional()
    .catch(undefined),
  textSize: z.enum(['small', 'large', 'larger']).optional().catch(undefined),
  /** One of the site's own fonts, under `theme.fonts`, for headings and for text. */
  headingFont: identifierSchema.optional().catch(undefined),
  bodyFont: identifierSchema.optional().catch(undefined),
  /** The theme laid out right to left, or left to right, whatever the site's language says. */
  direction: z.enum(['ltr', 'rtl']).optional().catch(undefined),
  width: z.enum(['narrow', 'wide', 'full']).optional().catch(undefined),
  spacing: z.enum(['compact', 'roomy']).optional().catch(undefined),
  corners: z.enum(['square', 'soft', 'round']).optional().catch(undefined),
  buttons: z.enum(['square', 'rounded', 'pill']).optional().catch(undefined),
  colorMode: z.enum(['light', 'dark']).optional().catch(undefined),
})
export type ThemeStyleChoice = z.output<typeof themeStyleChoiceSchema>

/**
 * The layout choices any theme takes, besides its palettes and fonts. Each leaves the theme's own
 * look in place until chosen; the first option of each, written `undefined` here, is the theme's own.
 */
export const themeLayoutChoices = {
  textSize: [
    { value: undefined, label: 'The theme’s' },
    { value: 'small', label: 'Smaller' },
    { value: 'large', label: 'Larger' },
    { value: 'larger', label: 'Largest' },
  ],
  width: [
    { value: undefined, label: 'The theme’s' },
    { value: 'narrow', label: 'Narrower' },
    { value: 'wide', label: 'Wider' },
    { value: 'full', label: 'Full width' },
  ],
  spacing: [
    { value: undefined, label: 'The theme’s' },
    { value: 'compact', label: 'Compact' },
    { value: 'roomy', label: 'Roomy' },
  ],
  corners: [
    { value: undefined, label: 'The theme’s' },
    { value: 'square', label: 'Square' },
    { value: 'soft', label: 'Soft' },
    { value: 'round', label: 'Round' },
  ],
  buttons: [
    { value: undefined, label: 'The theme’s' },
    { value: 'square', label: 'Square' },
    { value: 'rounded', label: 'Rounded' },
    { value: 'pill', label: 'Pill' },
  ],
  colorMode: [
    { value: undefined, label: 'Follow the visitor’s device' },
    { value: 'light', label: 'Always light' },
    { value: 'dark', label: 'Always dark' },
  ],
  direction: [
    { value: undefined, label: 'Follow the site’s language' },
    { value: 'ltr', label: 'Left to right' },
    { value: 'rtl', label: 'Right to left' },
  ],
} as const satisfies {
  [Key in Exclude<
    keyof ThemeStyleChoice,
    'palette' | 'font' | 'accent' | 'headingFont' | 'bodyFont'
  >]: readonly {
    value: ThemeStyleChoice[Key]
    label: string
  }[]
}

/** The choice in a stored `theme.active.options`, with anything unusable left out. */
export function themeStyleChoiceOf(options: unknown): ThemeStyleChoice {
  const parsed = themeStyleChoiceSchema.safeParse(options)
  if (!parsed.success) return {}
  return Object.fromEntries(
    Object.entries(parsed.data).filter(([, value]) => value !== undefined),
  ) as ThemeStyleChoice
}

export const MAX_FONT_FAMILIES = 12
export const MAX_FONT_FACES = 8
export const fontWeights100 = [100, 200, 300, 400, 500, 600, 700, 800, 900] as const
export const fontFaceStyles = ['normal', 'italic'] as const

/**
 * A font family's name as people see it, and as CSS uses it: letters, digits, spaces and hyphens, so it
 * can be written in a stylesheet without escaping.
 */
export const fontFamilyNameSchema = z
  .string()
  .trim()
  .min(1, 'Give the font a name')
  .max(60, 'Keep the name to 60 characters')
  .regex(/^[\p{L}\p{N}][\p{L}\p{N} -]*$/u, 'Use letters, digits, spaces and hyphens only')

/**
 * The site's own fonts, uploaded under Theme: families, each with one file per weight and style. A theme's
 * look picks one for headings and one for text, by `headingFont` and `bodyFont`.
 */
export const themeFontsSchema = z.strictObject({
  families: z
    .array(
      z.strictObject({
        id: identifierSchema,
        name: fontFamilyNameSchema,
        faces: z
          .array(
            z.strictObject({
              mediaId: idSchema,
              weight: z.union(fontWeights100.map((weight) => z.literal(weight))),
              style: z.enum(fontFaceStyles),
            }),
          )
          .min(1)
          .max(MAX_FONT_FACES)
          .refine(
            (faces) =>
              new Set(faces.map((face) => `${face.weight}:${face.style}`)).size === faces.length,
            'Each weight and style once',
          ),
      }),
    )
    .max(MAX_FONT_FAMILIES)
    .refine(
      (families) => new Set(families.map((family) => family.id)).size === families.length,
      'Font ids must differ',
    ),
})
export type ThemeFonts = z.output<typeof themeFontsSchema>

const pluginRefSchema = z.strictObject({
  slug: identifierSchema,
  options: z.record(z.string(), z.unknown()),
})

/**
 * The site's profiles elsewhere, set under Theme, for themes to link to. The same networks, and the same
 * rules for their addresses, as the page builder's social links.
 */
const siteSocialSchema = z.strictObject({
  links: z
    .array(
      z
        .strictObject({
          network: z.enum(socialNetworks.map((network) => network.id) as [SocialNetwork]),
          url: z.string().trim().max(2048),
        })
        .refine((link) => isSocialUrl(link.network, link.url), {
          message:
            'Use a web address, a mailto: address for email, or a path on this site for a feed',
          path: ['url'],
        }),
    )
    .max(MAX_SOCIAL_LINKS)
    .refine(
      (links) => new Set(links.map((link) => link.network)).size === links.length,
      'List each network once',
    ),
})

/** Core settings keys and their schemas. Everything else must be namespaced (`plugin.<slug>.*`). */
export const settingsSchemas = {
  'site.general': z.strictObject({
    title: z.string().trim().min(1).max(200),
    tagline: z.string().max(500),
    url: z.url({ protocol: /^https?$/ }),
    locale: localeSchema,
    direction: textDirectionSchema,
    timezone: z.string().min(1).max(64),
    postsPerPage: z.number().int().min(1).max(100),
    /**
     * Asks search engines to stay away, for a site that isn't ready: robots.txt disallows everything,
     * every page says noindex, and there is no sitemap. Missing from settings saved before it existed.
     */
    discourageSearchEngines: z.boolean().default(false),
  }),
  /**
   * What the site's front address shows. `homePage` is a page shown at `/` in place of the latest
   * posts, and `postsPage` a page whose address lists them instead. Either can be null; a page that
   * isn't published, or has gone, leaves things as they'd be without it.
   */
  'site.reading': z
    .strictObject({
      homePage: idSchema.nullable(),
      postsPage: idSchema.nullable(),
    })
    .refine((value) => value.homePage === null || value.homePage !== value.postsPage, {
      message: 'The home page and the posts page must be different pages',
      path: ['postsPage'],
    }),
  'theme.active': z.strictObject({
    slug: identifierSchema,
    options: z.record(z.string(), z.unknown()),
  }),
  'theme.fonts': themeFontsSchema,
  'plugins.active': z.array(pluginRefSchema),
  'nav.menus': navMenusSchema,
  'comments.policy': z.strictObject({
    /** Turn guest comments off, leaving only signed-in users. */
    requireSignIn: z.boolean(),
    /** Hold new comments until a moderator approves them. Moderators' own always go straight up. */
    holdForModeration: z.boolean(),
  }),
  'media.images': imageVariantSettingsSchema,
  /** Email notices of what's sent with the site's forms. */
  'forms.notify': formNotifySchema,
  /** The site's own CSS, on every page after the theme's. Only those who hold `code.manage` set it. */
  'site.css': siteCssSchema,
  /**
   * The site's icon, shown in browser tabs and bookmarks: an image from the media library, ideally
   * square. Null for none. An image that's gone since leaves the site without one.
   */
  'site.icon': z.strictObject({ mediaId: idSchema.nullable() }),
  /**
   * The site's logo, shown by themes in the header and footer in place of its name: an image from the
   * media library, or null for the theme's own mark. `showTitle` keeps the name beside it.
   */
  'site.logo': z.strictObject({
    mediaId: idSchema.nullable(),
    showTitle: z.boolean().default(false),
  }),
  /** The site's profiles elsewhere, which themes link to, usually in the footer. */
  'site.social': siteSocialSchema,
  /**
   * Who gets the new visual editor beside the page builder: everyone (`site`), or only the people
   * named. The old page builder stays available either way, until it's taken away.
   */
  'editor.visual': z.strictObject({
    site: z.boolean(),
    users: z.array(idSchema).max(100),
  }),
} as const

export type SettingsKey = keyof typeof settingsSchemas
export type SettingsValue<K extends SettingsKey> = z.output<(typeof settingsSchemas)[K]>

export const settingsDefaults: { [K in SettingsKey]: SettingsValue<K> } = {
  'site.general': {
    title: 'My Site',
    tagline: '',
    url: 'http://localhost:4321',
    locale: 'en',
    direction: 'ltr',
    timezone: 'UTC',
    postsPerPage: 10,
    discourageSearchEngines: false,
  },
  'site.reading': { homePage: null, postsPage: null },
  'theme.active': { slug: 'default', options: {} },
  'theme.fonts': { families: [] },
  'plugins.active': [],
  'nav.menus': { primary: [] },
  'comments.policy': { requireSignIn: false, holdForModeration: true },
  // Covers phones up to large desktop screens. AVIF is about a fifth smaller than WebP at the same
  // quality, and the WebP copy serves the browsers that can't show AVIF.
  'media.images': { widths: [320, 640, 1280, 1920], formats: ['webp', 'avif'], quality: 75 },
  'forms.notify': { email: null },
  'site.css': { css: '' },
  'editor.visual': { site: false, users: [] },
  'site.icon': { mediaId: null },
  'site.logo': { mediaId: null, showTitle: false },
  'site.social': { links: [] },
}

/** The kinds of image a site icon may be, which browsers all show in a tab. */
export const siteIconTypes = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const

/** The kinds of image a logo may be: any image the library keeps. It doesn't keep SVGs. */
export const siteLogoTypes = [...siteIconTypes, 'image/avif'] as const

/** Settings loaded on every request, so they must stay small. */
export const autoloadSettingsKeys: readonly SettingsKey[] = [
  'site.general',
  'site.reading',
  'theme.active',
  'plugins.active',
  'nav.menus',
  'comments.policy',
]

export const settingsKeySchema = z
  .string()
  .max(191)
  .regex(/^[a-z][a-z0-9_-]*(?:\.[a-z0-9_-]+)+$/, 'Must be a dotted, namespaced key')

export const isCoreSettingsKey = (key: string): key is SettingsKey =>
  Object.hasOwn(settingsSchemas, key)

/** Validates a core setting against its schema. Throws a `ZodError` on invalid input. */
export function parseSetting<K extends SettingsKey>(key: K, value: unknown): SettingsValue<K> {
  return settingsSchemas[key].parse(value) as SettingsValue<K>
}
