import { z } from 'zod'
import { identifierSchema } from './common'

/**
 * Parts of every page that the site builds itself, in place of its theme's: a header and a footer,
 * each a post of this type, laid out with the page builder. A published one replaces the theme's; a
 * draft, or none, leaves the theme's in place. The slug names which part it is.
 */
export const SITE_PART_TYPE = 'part'
/**
 * The header and footer of every page; `single`, the template every blog post is shown in; and
 * `archive`, the one every list of posts is: the home page's, a category's, an author's, a search's.
 */
export const sitePartSlugs = ['header', 'footer', 'single', 'archive'] as const
/** The parts that are templates for a route's content, rather than its header or footer. */
export const templatePartSlugs = ['single', 'archive'] as const
export type TemplatePartSlug = (typeof templatePartSlugs)[number]
export type SitePartSlug = (typeof sitePartSlugs)[number]
export const isSitePartSlug = (slug: string): slug is SitePartSlug =>
  (sitePartSlugs as readonly string[]).includes(slug)

/**
 * Elements that show something of the site's rather than of the page: its title, a menu and a
 * copyright line. They are drawn each time a page is, so they follow the site's settings, and only
 * header and footer parts can hold them, since a page's content is drawn once, when it's saved.
 */
export const siteElementTypes = ['siteTitle', 'siteMenu', 'copyright'] as const
export type SiteElementType = (typeof siteElementTypes)[number]
export const isSiteElementType = (type: string): type is SiteElementType =>
  (siteElementTypes as readonly string[]).includes(type)

/** How a menu lays out its links: along a line, or one under another, as footers often do. */
export const menuLayouts = ['row', 'column'] as const
export type MenuLayout = (typeof menuLayouts)[number]
/** The menu a new menu element shows. */
export const DEFAULT_MENU = 'primary'
export const menuNameSchema = identifierSchema
/** A copyright line's own words after the year and the site's title, such as "All rights reserved." */
export const MAX_COPYRIGHT_TEXT = 200

// ---------------------------------------------------------------------------------------------------
// Post and listing elements, for the blog's templates
// ---------------------------------------------------------------------------------------------------

/** What a post template shows of the post it's drawing. */
export const postElementTypes = [
  'postTitle',
  'postMeta',
  'postImage',
  'postContent',
  'postTerms',
  'tableOfContents',
  'shareLinks',
] as const
/** What a list template shows of the list it's drawing. */
export const listingElementTypes = ['archiveTitle', 'pagination'] as const
/** Lists of posts: the page's own list, the latest posts, or posts like the one shown. */
export const postListSources = ['listing', 'recent', 'related'] as const
export type PostListSource = (typeof postListSources)[number]
export const postListLayouts = ['grid', 'list'] as const
export const MAX_POST_LIST = 12
export const MAX_POST_LIST_COLUMNS = 4
/** Where a post can be shared, by a link of that place's own. */
export const shareNetworks = ['x', 'facebook', 'linkedin', 'bluesky', 'whatsapp', 'email'] as const
export type ShareNetwork = (typeof shareNetworks)[number]
/** Words a minute, for a post's reading time. */
export const READING_WORDS_PER_MINUTE = 200
/** The longest search the site takes, in characters. */
export const MAX_SEARCH_LENGTH = 100

// ---------------------------------------------------------------------------------------------------
// Saved sections
// ---------------------------------------------------------------------------------------------------

/**
 * Sections saved to use again, each a post of this type holding sections. Inserted as a copy, they're
 * the page's own from then on; kept in sync, the page holds a `savedSection` element naming the saved
 * one, and shows whatever it holds now. `meta.synced` says which a saved section is meant for.
 */
export const SAVED_SECTION_TYPE = 'pattern'
export const SAVED_SECTION_NODE = 'savedSection'

// ---------------------------------------------------------------------------------------------------
// Private previews
// ---------------------------------------------------------------------------------------------------

/**
 * The query parameter carrying a draft's preview link, as `/?preview=<token>`. Anyone with the link
 * sees the draft as the site would show it, without signing in, until the link expires or is stopped.
 */
export const PREVIEW_PARAM = 'preview'
/** The query parameter carrying a signed, short-lived look to try on the site: a theme and its style. */
export const STYLE_PREVIEW_PARAM = 'style-preview'

export const PREVIEW_LINK_DEFAULT_DAYS = 7
export const PREVIEW_LINK_MAX_DAYS = 30
/** More than anyone shares a draft with, and a bound on what one post can collect. */
export const MAX_PREVIEW_LINKS_PER_POST = 10
/** How long a look tried out on the Theme page can be previewed before the admin asks for another. */
export const STYLE_PREVIEW_MINUTES = 30

export const previewLinkCreateSchema = z.strictObject({
  days: z.number().int().min(1).max(PREVIEW_LINK_MAX_DAYS).default(PREVIEW_LINK_DEFAULT_DAYS),
})
export type PreviewLinkCreateInput = z.input<typeof previewLinkCreateSchema>

/** 32 random bytes as base64url: what a preview link's token looks like, checked before any lookup. */
export const PREVIEW_TOKEN = /^[A-Za-z0-9_-]{43}$/
