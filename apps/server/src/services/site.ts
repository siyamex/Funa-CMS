import {
  isDesigned,
  type PostHeading,
  postListsOf,
  type RenderListing,
  type RenderPost,
  type RenderSite,
  readingMinutesOf,
  type ThemeFontFamily,
} from '@funa-cms/core-sdk'
import type { Media, Post } from '@funa-cms/db'
import { type CommonQueries, commonQueries } from '@funa-cms/db/common'
import {
  authorPath,
  cssForStyleElement,
  fontTypes,
  isFontMimeType,
  isReservedFirstSegment,
  MAX_SEARCH_LENGTH,
  type NavItem,
  pageCssOf,
  pagedPath,
  postTypeArchivePath,
  type SettingsValue,
  SITE_PART_TYPE,
  searchPath,
  settingsDefaults,
  settingsSchemas,
  siteIconTypes,
  siteLogoTypes,
  sitePartSlugs,
  socialLabel,
  termPath,
  themeLayoutOf,
  themeStyleChoiceOf,
} from '@funa-cms/shared'
import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  inArray,
  isNull,
  lt,
  ne,
  or,
  type SQL,
  sql,
} from 'drizzle-orm'
import type { Runtime } from '../runtime'
import { archiveOrder, withListDates } from './archive-order'
import { readCommentPolicy } from './comments'
import { mediaUrl, publicImage } from './media'
import { pathsFor } from './paths'
import { inTermTree, renderContent } from './posts'
import { postForPreview, verifyStylePreview } from './previews'
import type { Reading } from './reading'
import { headFor } from './seo'
import { commentThreads, type SiteComments } from './site-comments'
import { inSlices } from './slices'
import { termsOfPost } from './taxonomies'

/** Far past any real archive, and a bound on how large an offset a visitor can ask for. */
const MAX_PAGE = 10_000
/** How many of the latest posts, and of the busiest categories, every page carries for its theme. */
const RECENT_POSTS = 4
const TOP_TOPICS = 8

export interface SiteImage {
  url: string
  width: number | null
  height: number | null
  alt: string
  variants: { format: string; width: number; height: number; url: string }[]
}

export interface SiteListItem {
  id: string
  type: string
  title: string
  excerpt: string | null
  path: string | null
  publishedAt: Date | null
  author: { id: string; name: string; path: string | null } | null
  featuredImage: SiteImage | null
  category: { name: string; path: string } | null
  readingMinutes: number
}

export interface SiteTermLink {
  taxonomy: string
  taxonomyName: string
  name: string
  slug: string
  path: string
}

export interface SitePost extends SiteListItem {
  slug: string
  contentHtml: string
  /** Laid out in sections by the page builder, so the theme should give it the whole width. */
  designed: boolean
  /** Drawn in the site's own post template: `contentHtml` is the whole post. */
  templated: boolean
  updatedAt: Date
  locale: string | null
  direction: 'ltr' | 'rtl' | null
  /** Whether visitors may comment: the post allows it and its type supports comments. */
  commentsOpen: boolean
  terms: SiteTermLink[]
  seo: { title?: string; description?: string; noIndex?: boolean; canonicalUrl?: string } | null
}

export interface Listing {
  items: SiteListItem[]
  page: number
  totalPages: number
  totalItems: number
  /** The listing's first page, for building links to the others with `pagedPath`. */
  basePath: string
}

export type SiteRoute =
  | { kind: 'home'; listing: Listing }
  | {
      kind: 'post'
      post: SitePost
      /** Null for a post type without comments. Present even when closed, to show past ones. */
      comments: SiteDiscussion | null
      related: SiteListItem[]
      previous: SiteListItem | null
      next: SiteListItem | null
    }
  | {
      kind: 'term'
      taxonomy: { slug: string; name: string; hierarchical: boolean }
      term: { id: string; name: string; slug: string; description: string | null; path: string }
      listing: Listing
    }
  | {
      kind: 'author'
      author: { id: string; name: string; image: string | null; path: string }
      listing: Listing
    }
  | {
      kind: 'archive'
      postType: { slug: string; singular: string; plural: string }
      listing: Listing
    }
  | { kind: 'search'; query: string; listing: Listing }
  | { kind: 'redirect'; location: string }
  | { kind: 'notFound' }

export interface SiteDiscussion extends SiteComments {
  /** Whether new comments are accepted: the post allows them and its type supports them. */
  open: boolean
  /** Only signed-in readers may comment. */
  requireSignIn: boolean
}

export interface SiteMenuItem {
  label: string
  href: string
  openInNewTab: boolean
  children: SiteMenuItem[]
}

const notFound = (): SiteRoute => ({ kind: 'notFound' })

/** A path decoded for comparison, or itself when it isn't valid percent-encoding. */
const decoded = (path: string): string => {
  try {
    return decodeURIComponent(path).normalize('NFC')
  } catch {
    return path
  }
}

/** Splits a requested path into decoded, lower-cased segments, or null for one that can't be read. */
function segmentsOf(path: string): string[] | null {
  try {
    return path
      .split('/')
      .filter((segment) => segment !== '')
      .map((segment) => decodeURIComponent(segment).normalize('NFC').toLowerCase())
  } catch {
    return null
  }
}

/** `/x/page/3` is page 3 of `/x`. Returns null for a page number that can't be right. */
function splitPage(segments: string[]): { segments: string[]; page: number } | null {
  const at = segments.length - 2
  if (at >= 0 && segments[at] === 'page') {
    const raw = segments[at + 1] ?? ''
    if (!/^\d{1,6}$/.test(raw)) return null
    const page = Number(raw)
    if (page < 1 || page > MAX_PAGE) return null
    return { segments: segments.slice(0, at), page }
  }
  return { segments, page: 1 }
}

const imageOf = (runtime: Runtime, media: Media | undefined): SiteImage | null =>
  publicImage(runtime.config, media)

/** The pieces every list item needs: addresses, bylines and featured images, each in one query. */
export async function toListItems(
  runtime: Runtime,
  queries: CommonQueries,
  posts: readonly Post[],
): Promise<SiteListItem[]> {
  const { db, schema } = queries
  const paths = await pathsFor(runtime, queries, posts)
  const authorIds = [...new Set(posts.map((post) => post.authorId))]
  const imageIds = [
    ...new Set(posts.map((post) => post.featuredImageId).filter((id): id is string => !!id)),
  ]
  const [authors, images] = await Promise.all([
    authorIds.length
      ? db
          .select({ id: schema.users.id, name: schema.users.name })
          .from(schema.users)
          .where(inArray(schema.users.id, authorIds))
      : [],
    imageIds.length ? db.select().from(schema.media).where(inArray(schema.media.id, imageIds)) : [],
  ])
  const authorById = new Map(authors.map((author) => [author.id, author]))
  const imageById = new Map(images.map((image) => [image.id, image]))
  const categories = await mainCategories(
    queries,
    posts.filter((post) => post.type !== 'page').map((post) => post.id),
  )
  const bylines = runtime.content.bylineFields()
  return posts.map((post) => {
    const author = authorById.get(post.authorId)
    const field = bylines.get(post.type)
    const written = field ? (post.meta as Record<string, unknown>)[field] : undefined
    const byline = typeof written === 'string' ? written.trim() : ''
    return {
      id: post.id,
      type: post.type,
      title: post.title,
      excerpt: post.excerpt,
      path: paths.get(post.id) ?? null,
      publishedAt: post.publishedAt,
      // A byline is a name, not an account, so it links nowhere.
      author: !author
        ? null
        : byline
          ? { id: author.id, name: byline, path: null }
          : { ...author, path: authorPath(author.id) },
      featuredImage: post.featuredImageId
        ? imageOf(runtime, imageById.get(post.featuredImageId))
        : null,
      category: categories.get(post.id) ?? null,
      readingMinutes: readingMinutesOf(post.contentHtml ?? ''),
    }
  })
}

/**
 * Each post's main category, for a card's label: its first term in `category`, or else in another
 * nested taxonomy, by the order the post lists them. Posts with none are left out of the map.
 */
async function mainCategories(
  queries: CommonQueries,
  postIds: readonly string[],
): Promise<Map<string, { name: string; path: string }>> {
  if (postIds.length === 0) return new Map()
  const { db, schema } = queries
  const { termRelationships: links, terms, taxonomies } = schema
  const rows = await inSlices(postIds, (slice) =>
    db
      .select({
        postId: links.postId,
        sortOrder: links.sortOrder,
        name: terms.name,
        slug: terms.slug,
        taxonomy: taxonomies.slug,
      })
      .from(links)
      .innerJoin(terms, eq(terms.id, links.termId))
      .innerJoin(taxonomies, eq(taxonomies.id, terms.taxonomyId))
      .where(and(inArray(links.postId, slice), eq(taxonomies.hierarchical, true))),
  )
  const kindRank = (taxonomy: string) => (taxonomy === 'category' ? 0 : 1)
  rows.sort(
    (a, b) =>
      kindRank(a.taxonomy) - kindRank(b.taxonomy) ||
      a.sortOrder - b.sortOrder ||
      a.name.localeCompare(b.name),
  )
  const found = new Map<string, { name: string; path: string }>()
  for (const row of rows) {
    if (!found.has(row.postId)) {
      found.set(row.postId, { name: row.name, path: termPath(row.taxonomy, row.slug) })
    }
  }
  return found
}

/**
 * What a post page links on to: up to three posts sharing a category or tag with it, and the posts of
 * its type published just before and after. Pages stand alone, so they get none.
 */
async function postNeighbours(
  runtime: Runtime,
  queries: CommonQueries,
  post: Post,
): Promise<{ related: SiteListItem[]; previous: SiteListItem | null; next: SiteListItem | null }> {
  if (post.type === 'page') return { related: [], previous: null, next: null }
  const { db, schema } = queries
  const { posts } = schema
  const sameKind = and(
    eq(posts.type, post.type),
    eq(posts.status, 'published'),
    ne(posts.id, post.id),
  )
  const termIds = await termIdsOf(queries, post.id)
  const at = post.publishedAt
  const [related, before, after] = await Promise.all([
    termIds.length > 0
      ? db
          .select()
          .from(posts)
          .where(
            and(
              sameKind,
              inArray(
                posts.id,
                db
                  .select({ id: schema.termRelationships.postId })
                  .from(schema.termRelationships)
                  .where(inArray(schema.termRelationships.termId, termIds.slice(0, 50))),
              ),
            ),
          )
          .orderBy(desc(posts.publishedAt), desc(posts.id))
          .limit(3)
      : [],
    // A draft has no date yet, so everything published comes before it.
    db
      .select()
      .from(posts)
      .where(
        and(
          sameKind,
          at
            ? or(lt(posts.publishedAt, at), and(eq(posts.publishedAt, at), lt(posts.id, post.id)))
            : undefined,
        ),
      )
      .orderBy(desc(posts.publishedAt), desc(posts.id))
      .limit(1),
    at
      ? db
          .select()
          .from(posts)
          .where(
            and(
              sameKind,
              or(gt(posts.publishedAt, at), and(eq(posts.publishedAt, at), gt(posts.id, post.id))),
            ),
          )
          .orderBy(asc(posts.publishedAt), asc(posts.id))
          .limit(1)
      : [],
  ])
  const items = await toListItems(runtime, queries, [...related, ...before, ...after])
  const byId = new Map(items.map((item) => [item.id, item]))
  const pick = (row: Post | undefined) => (row ? (byId.get(row.id) ?? null) : null)
  return {
    related: related.flatMap((row) => byId.get(row.id) ?? []),
    previous: pick(before[0]),
    next: pick(after[0]),
  }
}

/** Published posts matching `where`, newest first, one page of them. */
async function listing(
  runtime: Runtime,
  queries: CommonQueries,
  where: SQL | undefined,
  page: number,
  perPage: number,
  basePath: string,
  order: SQL[] | null = null,
): Promise<Listing | null> {
  const { db, schema } = queries
  const { posts } = schema
  const visible = and(eq(posts.status, 'published'), where)
  const [total] = await db.select({ total: count() }).from(posts).where(visible)
  const totalItems = Number(total?.total ?? 0)
  const totalPages = Math.max(1, Math.ceil(totalItems / perPage))
  if (page > totalPages) return null
  const rows = await db
    .select()
    .from(posts)
    .where(visible)
    .orderBy(...(order ?? [desc(posts.publishedAt), desc(posts.id)]))
    .limit(perPage)
    .offset((page - 1) * perPage)
  return {
    items: withListDates(runtime, rows, await toListItems(runtime, queries, rows)),
    page,
    totalPages,
    totalItems,
    basePath,
  }
}

async function sitePost(
  runtime: Runtime,
  queries: CommonQueries,
  post: Post,
  path: string,
): Promise<SitePost> {
  const { db, schema } = queries
  const [item] = await toListItems(runtime, queries, [post])
  const terms = post.type === 'page' ? [] : await termsOfPost(queries, post.id)
  const taxonomies = terms.length
    ? await db
        .select({ slug: schema.taxonomies.slug, name: schema.taxonomies.name })
        .from(schema.taxonomies)
        .where(inArray(schema.taxonomies.slug, [...new Set(terms.map((term) => term.taxonomy))]))
    : []
  const taxonomyNames = new Map(taxonomies.map((taxonomy) => [taxonomy.slug, taxonomy.name]))
  const supportsComments =
    runtime.content.getPostType(post.type)?.supports.includes('comments') ?? false
  const seo = (post.meta as { seo?: SitePost['seo'] } | null)?.seo ?? null
  return {
    ...(item as SiteListItem),
    path,
    slug: post.slug,
    contentHtml: post.contentHtml ?? '',
    designed: isDesigned(post.contentAst),
    templated: false,
    updatedAt: post.updatedAt,
    locale: post.locale,
    direction: post.direction,
    commentsOpen: supportsComments && post.commentsEnabled,
    terms: terms.map((term) => ({
      taxonomy: term.taxonomy,
      taxonomyName: taxonomyNames.get(term.taxonomy) ?? term.taxonomy,
      name: term.name,
      slug: term.slug,
      path: termPath(term.taxonomy, term.slug),
    })),
    seo,
  }
}

/** Walks down a nested type from the top, one slug per level, as addresses spell them. */
async function findNested(
  queries: CommonQueries,
  type: string,
  slugs: readonly string[],
): Promise<Post | null> {
  const { db, schema } = queries
  let parentId: string | null = null
  let found: Post | null = null
  for (const slug of slugs) {
    const [row]: Post[] = await db
      .select()
      .from(schema.posts)
      .where(
        and(
          eq(schema.posts.type, type),
          eq(schema.posts.slug, slug),
          parentId ? eq(schema.posts.parentId, parentId) : isNull(schema.posts.parentId),
        ),
      )
    if (!row) return null
    found = row
    parentId = row.id
  }
  return found
}

/** Answers with the post, or a redirect when it was asked for by another address. */
async function postRoute(
  runtime: Runtime,
  queries: CommonQueries,
  post: Post | null,
  requested: string,
  commentPage: number,
): Promise<SiteRoute> {
  if (post?.status !== 'published') return notFound()
  const path = (await pathsFor(runtime, queries, [post])).get(post.id)
  if (!path) return notFound()
  if (decoded(path) !== requested) return { kind: 'redirect', location: path }
  const supportsComments =
    runtime.content.getPostType(post.type)?.supports.includes('comments') ?? false
  const [sitePostValue, threads, policy, neighbours] = await Promise.all([
    sitePost(runtime, queries, post, path),
    supportsComments ? commentThreads(queries, post.id, commentPage) : null,
    supportsComments ? readCommentPolicy(runtime) : null,
    postNeighbours(runtime, queries, post),
  ])
  return {
    kind: 'post',
    post: sitePostValue,
    ...neighbours,
    comments:
      threads && policy
        ? { ...threads, open: sitePostValue.commentsOpen, requireSignIn: policy.requireSignIn }
        : null,
  }
}

/** A published post's public address, or null when readers can't see it. */
export async function publishedPostPath(runtime: Runtime, postId: string): Promise<string | null> {
  const queries = commonQueries(runtime.handle)
  const [post] = await queries.db
    .select()
    .from(queries.schema.posts)
    .where(eq(queries.schema.posts.id, postId))
  if (post?.status !== 'published') return null
  return (await pathsFor(runtime, queries, [post])).get(post.id) ?? null
}

export async function readSite(queries: CommonQueries) {
  const { db, schema } = queries
  const rows = await db
    .select({ key: schema.settings.key, value: schema.settings.value })
    .from(schema.settings)
    .where(
      inArray(schema.settings.key, [
        'site.general',
        'nav.menus',
        'theme.active',
        'site.reading',
        'site.css',
        'site.icon',
        'site.logo',
        'site.social',
        'theme.fonts',
      ]),
    )
  const stored = new Map(rows.map((row) => [row.key, row.value]))
  const read = <
    K extends
      | 'site.general'
      | 'nav.menus'
      | 'theme.active'
      | 'site.reading'
      | 'site.css'
      | 'site.icon'
      | 'site.logo'
      | 'site.social'
      | 'theme.fonts',
  >(
    key: K,
  ) => {
    const parsed = settingsSchemas[key].safeParse(stored.get(key))
    return (parsed.success ? parsed.data : settingsDefaults[key]) as (typeof settingsDefaults)[K]
  }
  return {
    general: read('site.general'),
    menus: read('nav.menus'),
    theme: read('theme.active'),
    reading: read('site.reading'),
    css: read('site.css').css,
    iconId: read('site.icon').mediaId,
    logo: read('site.logo'),
    social: read('site.social').links,
    fonts: read('theme.fonts'),
  }
}

/**
 * The site's own fonts, with where each file is served from and its `@font-face` format. A file
 * that's gone from the library, or isn't a font, is left out, and so is a family with none left.
 */
export async function siteFonts(
  runtime: Runtime,
  queries: CommonQueries,
  fonts: SettingsValue<'theme.fonts'>,
): Promise<ThemeFontFamily[]> {
  const ids = [
    ...new Set(fonts.families.flatMap((family) => family.faces.map((face) => face.mediaId))),
  ]
  if (ids.length === 0) return []
  const { db, schema } = queries
  const rows = await db
    .select({
      id: schema.media.id,
      storageKey: schema.media.storageKey,
      mimeType: schema.media.mimeType,
    })
    .from(schema.media)
    .where(inArray(schema.media.id, ids))
  const files = new Map(rows.map((row) => [row.id, row]))
  return fonts.families.flatMap((family) => {
    const faces = family.faces.flatMap((face) => {
      const file = files.get(face.mediaId)
      if (!file || !isFontMimeType(file.mimeType)) return []
      return [
        {
          url: mediaUrl(runtime.config, file.storageKey),
          weight: face.weight,
          style: face.style,
          format: fontTypes[file.mimeType],
        },
      ]
    })
    return faces.length > 0 ? [{ id: family.id, name: family.name, faces }] : []
  })
}

/** The site's icon, where it's served from and what kind of image it is, or null for none. */
export async function siteIcon(
  runtime: Runtime,
  queries: CommonQueries,
  mediaId?: string | null,
): Promise<{ url: string; type: string } | null> {
  const { db, schema } = queries
  const id = mediaId === undefined ? (await readSite(queries)).iconId : mediaId
  if (!id) return null
  const [media] = await db
    .select({ storageKey: schema.media.storageKey, mimeType: schema.media.mimeType })
    .from(schema.media)
    .where(eq(schema.media.id, id))
  if (!media || !(siteIconTypes as readonly string[]).includes(media.mimeType)) return null
  return { url: mediaUrl(runtime.config, media.storageKey), type: media.mimeType }
}

/**
 * Menus with real links. An item pointing at a post that isn't published is left out, and anything
 * under it moves up into its place, so one unpublished page doesn't hide a whole branch.
 */
async function resolveMenus(
  runtime: Runtime,
  queries: CommonQueries,
  menus: Record<string, NavItem[]>,
): Promise<Record<string, SiteMenuItem[]>> {
  const ids = new Set<string>()
  const collect = (items: readonly NavItem[]) => {
    for (const item of items) {
      if (item.target.kind === 'post') ids.add(item.target.postId)
      collect(item.children)
    }
  }
  for (const items of Object.values(menus)) collect(items)

  const { db, schema } = queries
  // A menu can link to any number of posts.
  const posts = await inSlices([...ids], (slice) =>
    db
      .select()
      .from(schema.posts)
      .where(and(inArray(schema.posts.id, slice), eq(schema.posts.status, 'published'))),
  )
  const paths = await pathsFor(runtime, queries, posts)

  const resolve = (items: readonly NavItem[]): SiteMenuItem[] =>
    items.flatMap((item) => {
      const children = resolve(item.children)
      const href = item.target.kind === 'url' ? item.target.url : paths.get(item.target.postId)
      if (!href) return children
      return [{ label: item.label, href, openInNewTab: item.openInNewTab, children }]
    })
  return Object.fromEntries(Object.entries(menus).map(([name, items]) => [name, resolve(items)]))
}

/** A page chosen in the reading settings, when it's still a published page. */
async function publishedPage(queries: CommonQueries, id: string | null): Promise<Post | null> {
  if (!id) return null
  const { db, schema } = queries
  const [page] = await db
    .select()
    .from(schema.posts)
    .where(
      and(
        eq(schema.posts.id, id),
        eq(schema.posts.type, 'page'),
        eq(schema.posts.status, 'published'),
      ),
    )
  return page ?? null
}

async function resolveRoute(
  runtime: Runtime,
  queries: CommonQueries,
  rawPath: string,
  perPage: number,
  commentPage: number,
  reading: Reading,
  timeZone: string,
): Promise<SiteRoute> {
  const all = segmentsOf(rawPath)
  if (!all) return notFound()
  const split = splitPage(all)
  if (!split) return notFound()
  const { segments, page } = split
  const { db, schema } = queries

  // Compared exactly as asked, so `/About` or a trailing slash redirects to the one true address.
  const asked = decoded(rawPath)

  const listingRoute = async <R extends SiteRoute>(
    where: SQL | undefined,
    base: string,
    build: (listing: Listing) => R,
    order: SQL[] | null = null,
  ): Promise<SiteRoute> => {
    const result = await listing(runtime, queries, where, page, perPage, base, order)
    if (!result) return notFound()
    const canonical = pagedPath(base, page)
    if (decoded(canonical) !== asked) return { kind: 'redirect', location: canonical }
    return build(result)
  }

  const [first, second, third] = segments
  // A page chosen as the home page takes the front address, and a posts page then lists the posts.
  // Neither counts until it's published, so the site never shows a blank front page.
  const homePage = await publishedPage(queries, reading.homePage)
  const postsPage = homePage ? await publishedPage(queries, reading.postsPage) : null
  if (segments.length === 0) {
    if (homePage) {
      if (page !== 1) return notFound()
      return postRoute(runtime, queries, homePage, asked, commentPage)
    }
    return listingRoute(eq(schema.posts.type, 'post'), '/', (result) => ({
      kind: 'home',
      listing: result,
    }))
  }

  if (first === 'author' && segments.length === 2 && second) {
    const [author] = await db
      .select({ id: schema.users.id, name: schema.users.name, image: schema.users.image })
      .from(schema.users)
      .where(eq(schema.users.id, second.toUpperCase()))
    if (!author) return notFound()
    const base = authorPath(author.id)
    return listingRoute(eq(schema.posts.authorId, author.id), base, (result) => ({
      kind: 'author',
      author: { ...author, path: base },
      listing: result,
    }))
  }
  // A search: /search/garden%20tools, and its later pages. Lower-cased, as every address here is.
  if (first === 'search' && segments.length <= 2) {
    const query = (second ?? '').trim()
    if (query.length > MAX_SEARCH_LENGTH) return notFound()
    const publicTypes = runtime.content
      .listPostTypes()
      .filter((type) => type.public)
      .map((type) => type.slug)
    const pattern = `%${query.toLowerCase().replace(/[\\%_]/g, '\\$&')}%`
    const { posts, postSearch } = schema
    // A post's words, without its markup. One saved before they were kept is searched in its HTML,
    // until the scheduler has written its words too.
    const matches =
      query === ''
        ? sql`1 = 0`
        : and(
            inArray(posts.type, publicTypes),
            or(
              sql`lower(${posts.title}) like ${pattern} escape '\\'`,
              sql`lower(${posts.excerpt}) like ${pattern} escape '\\'`,
              sql`${posts.id} in (select ${postSearch.postId} from ${postSearch} where lower(${postSearch.text}) like ${pattern} escape '\\')`,
              sql`(not exists (select 1 from ${postSearch} where ${postSearch.postId} = ${posts.id}) and lower(${posts.contentHtml}) like ${pattern} escape '\\')`,
            ),
          )
    return listingRoute(matches, searchPath(query), (result) => ({
      kind: 'search',
      query,
      listing: result,
    }))
  }
  if (first && isReservedFirstSegment(first)) return notFound()

  // A taxonomy's term: /category/travel, /genre/jazz.
  if (segments.length === 2 && first && second) {
    const [taxonomy] = await db
      .select()
      .from(schema.taxonomies)
      .where(eq(schema.taxonomies.slug, first))
    if (taxonomy) {
      const [term] = await db
        .select()
        .from(schema.terms)
        .where(and(eq(schema.terms.taxonomyId, taxonomy.id), eq(schema.terms.slug, second)))
      if (!term) return notFound()
      const base = termPath(taxonomy.slug, term.slug)
      return listingRoute(inTermTree(queries, term.id), base, (result) => ({
        kind: 'term',
        taxonomy: { slug: taxonomy.slug, name: taxonomy.name, hierarchical: taxonomy.hierarchical },
        term: {
          id: term.id,
          name: term.name,
          slug: term.slug,
          description: term.description,
          path: base,
        },
        listing: result,
      }))
    }
  }

  // A post: /2026/11/my-post.
  if (
    segments.length === 3 &&
    first &&
    second &&
    third &&
    /^\d{4}$/.test(first) &&
    /^\d{2}$/.test(second)
  ) {
    const [post] = await db
      .select()
      .from(schema.posts)
      .where(
        and(
          eq(schema.posts.type, 'post'),
          eq(schema.posts.slug, third),
          isNull(schema.posts.parentId),
        ),
      )
    if (post && page === 1) return postRoute(runtime, queries, post, asked, commentPage)
  }

  // Another post type: its archive at /event/, its posts beneath.
  const postType = first
    ? runtime.content
        .listPostTypes()
        .find(
          (type) =>
            type.slug === first && type.slug !== 'post' && type.slug !== 'page' && type.public,
        )
    : undefined
  if (postType) {
    if (segments.length === 1) {
      if (!postType.hasArchive) return notFound()
      return listingRoute(
        eq(schema.posts.type, postType.slug),
        postTypeArchivePath(postType.slug),
        (result) => ({
          kind: 'archive',
          postType: {
            slug: postType.slug,
            singular: postType.labels.singular,
            plural: postType.labels.plural,
          },
          listing: result,
        }),
        archiveOrder(runtime, queries, postType, timeZone),
      )
    }
    if (page !== 1) return notFound()
    const slugs = postType.hierarchical ? segments.slice(1) : segments.slice(1, 2)
    if (!postType.hierarchical && segments.length !== 2) return notFound()
    return postRoute(
      runtime,
      queries,
      await findNested(queries, postType.slug, slugs),
      asked,
      commentPage,
    )
  }

  // Everything else is a page, nested under its parents.
  const found = await findNested(queries, 'page', segments)
  if (found && postsPage && found.id === postsPage.id) {
    const base = (await pathsFor(runtime, queries, [found])).get(found.id)
    if (!base) return notFound()
    return listingRoute(eq(schema.posts.type, 'post'), base, (result) => ({
      kind: 'home',
      listing: result,
    }))
  }
  if (page !== 1) return notFound()
  return postRoute(runtime, queries, found, asked, commentPage)
}

async function postById(queries: CommonQueries, id: string): Promise<Post | null> {
  const [row] = await queries.db
    .select()
    .from(queries.schema.posts)
    .where(eq(queries.schema.posts.id, id))
  return row ?? null
}

async function termIdsOf(queries: CommonQueries, postId: string): Promise<string[]> {
  const { db, schema } = queries
  const rows = await db
    .select({ termId: schema.termRelationships.termId })
    .from(schema.termRelationships)
    .where(eq(schema.termRelationships.postId, postId))
  return rows.map((row) => row.termId)
}

/** A draft shown through a preview link: as the site would show it, at the address it will have. */
async function previewRoute(
  runtime: Runtime,
  queries: CommonQueries,
  post: Post,
  requested: string,
): Promise<SiteRoute> {
  const path = (await pathsFor(runtime, queries, [post])).get(post.id) ?? requested
  const [sitePostValue, neighbours] = await Promise.all([
    sitePost(runtime, queries, post, path),
    postNeighbours(runtime, queries, post),
  ])
  return { kind: 'post', post: sitePostValue, comments: null, ...neighbours }
}

type PartSlug = (typeof sitePartSlugs)[number]

/**
 * The parts the site built, published, by slug: its header, footer and templates. A part a preview
 * link is showing takes its place, draft or not. An empty one counts as none, since the theme's own
 * is better than nothing at all.
 */
async function siteParts(
  queries: CommonQueries,
  previewing: Post | null,
): Promise<Partial<Record<PartSlug, Post>>> {
  const { db, schema } = queries
  const published = await db
    .select()
    .from(schema.posts)
    .where(
      and(
        eq(schema.posts.type, SITE_PART_TYPE),
        eq(schema.posts.status, 'published'),
        isNull(schema.posts.parentId),
        inArray(schema.posts.slug, [...sitePartSlugs]),
      ),
    )
  const parts: Partial<Record<PartSlug, Post>> = {}
  for (const slug of sitePartSlugs) {
    const part =
      previewing?.type === SITE_PART_TYPE && previewing.slug === slug
        ? previewing
        : published.find((each) => each.slug === slug)
    if (part && part.contentAst.content.length > 0) parts[slug] = part
  }
  return parts
}

/**
 * The lists of posts the parts being drawn ask for: the latest, or ones sharing a category or tag with
 * the post shown, which is never in either.
 */
async function postLists(
  runtime: Runtime,
  queries: CommonQueries,
  parts: readonly Post[],
  current: { id: string; termIds: string[] } | null,
): Promise<Record<string, SiteListItem[]>> {
  const { db, schema } = queries
  const { posts } = schema
  const wanted = new Map(
    parts.flatMap((part) => postListsOf(part.contentAst)).map((each) => [each.key, each]),
  )
  const lists: Record<string, SiteListItem[]> = {}
  for (const { key, source, count: size } of wanted.values()) {
    const notCurrent = current ? ne(posts.id, current.id) : undefined
    const sharesTerm =
      source === 'related' && current && current.termIds.length > 0
        ? inArray(
            posts.id,
            db
              .select({ id: schema.termRelationships.postId })
              .from(schema.termRelationships)
              .where(inArray(schema.termRelationships.termId, current.termIds.slice(0, 50))),
          )
        : undefined
    // A post with no categories or tags has nothing to be like: it shows the latest instead.
    const rows = await db
      .select()
      .from(posts)
      .where(and(eq(posts.type, 'post'), eq(posts.status, 'published'), notCurrent, sharesTerm))
      .orderBy(desc(posts.publishedAt), desc(posts.id))
      .limit(size)
    lists[key] = await toListItems(runtime, queries, rows)
  }
  return lists
}

/** What a list template says the list is, as the theme's own list pages do. */
function listingFor(route: SiteRoute, siteTitle: string): RenderListing | null {
  const of = (
    listing: Listing,
    title: string,
    kicker: string | null,
    description: string | null,
    query: string | null,
  ): RenderListing => ({
    items: listing.items.map((item) => wire(item)),
    page: listing.page,
    totalPages: listing.totalPages,
    totalItems: listing.totalItems,
    basePath: listing.basePath,
    title,
    kicker,
    description,
    query,
  })
  switch (route.kind) {
    case 'home':
      return of(
        route.listing,
        route.listing.basePath === '/' ? siteTitle : 'Latest posts',
        null,
        null,
        null,
      )
    case 'term':
      return of(route.listing, route.term.name, route.taxonomy.name, route.term.description, null)
    case 'author':
      return of(route.listing, route.author.name, 'Posts by', null, null)
    case 'archive':
      return of(route.listing, route.postType.plural, null, null, null)
    case 'search':
      return of(
        route.listing,
        route.query ? `Search results for “${route.query}”` : 'Search',
        null,
        route.query
          ? `${route.listing.totalItems} ${route.listing.totalItems === 1 ? 'result' : 'results'}`
          : null,
        route.query,
      )
    default:
      return null
  }
}

/** The logo chosen under Theme, ready to show, or null when there's none or its image has gone. */
async function siteLogo(
  runtime: Runtime,
  queries: CommonQueries,
  logo: SettingsValue<'site.logo'>,
): Promise<{ image: SiteImage; showTitle: boolean } | null> {
  if (!logo.mediaId) return null
  const { db, schema } = queries
  const [media] = await db.select().from(schema.media).where(eq(schema.media.id, logo.mediaId))
  if (!media || !(siteLogoTypes as readonly string[]).includes(media.mimeType)) return null
  const image = imageOf(runtime, media)
  return image ? { image, showTitle: logo.showTitle } : null
}

/** The latest published posts, leaving out the one being shown, for footers and sidebars. */
async function recentPosts(
  runtime: Runtime,
  queries: CommonQueries,
  exceptId: string | null,
): Promise<SiteListItem[]> {
  const { db, schema } = queries
  const { posts } = schema
  const rows = await db
    .select()
    .from(posts)
    .where(
      and(
        eq(posts.type, 'post'),
        eq(posts.status, 'published'),
        exceptId ? ne(posts.id, exceptId) : undefined,
      ),
    )
    .orderBy(desc(posts.publishedAt), desc(posts.id))
    .limit(RECENT_POSTS)
  return toListItems(runtime, queries, rows)
}

/** The posts marked as breaking news lately, or null when nothing on the site marks any. */
async function breakingNews(
  runtime: Runtime,
  queries: CommonQueries,
): Promise<SiteListItem[] | null> {
  const wanted = runtime.content.getAlerts()
  if (!wanted) return null
  const { db, schema } = queries
  const { posts, terms, taxonomies, termRelationships: links } = schema
  const marked = db
    .select({ id: links.postId })
    .from(links)
    .innerJoin(terms, eq(terms.id, links.termId))
    .innerJoin(taxonomies, eq(taxonomies.id, terms.taxonomyId))
    .where(and(eq(taxonomies.slug, wanted.taxonomy), eq(terms.slug, wanted.term)))
  const since = new Date(Date.now() - wanted.withinHours * 3_600_000)
  const rows = await db
    .select()
    .from(posts)
    .where(
      and(eq(posts.status, 'published'), gt(posts.publishedAt, since), inArray(posts.id, marked)),
    )
    .orderBy(desc(posts.publishedAt), desc(posts.id))
    .limit(RECENT_POSTS)
  return toListItems(runtime, queries, rows)
}

/** The categories with the most published posts, most first, then by name. */
async function topTopics(
  queries: CommonQueries,
): Promise<{ name: string; path: string; count: number }[]> {
  const { db, schema } = queries
  const { terms, taxonomies, termRelationships: links, posts } = schema
  const total = count(posts.id)
  const rows = await db
    .select({ name: terms.name, slug: terms.slug, total })
    .from(terms)
    .innerJoin(taxonomies, eq(taxonomies.id, terms.taxonomyId))
    .innerJoin(links, eq(links.termId, terms.id))
    .innerJoin(posts, and(eq(posts.id, links.postId), eq(posts.status, 'published')))
    .where(eq(taxonomies.slug, 'category'))
    .groupBy(terms.id, terms.name, terms.slug)
    .orderBy(desc(total), asc(terms.name))
    .limit(TOP_TOPICS)
  return rows.map((row) => ({
    name: row.name,
    path: termPath('category', row.slug),
    count: Number(row.total),
  }))
}

/** A list item as themes are given it, with dates as text. */
const wire = (item: SiteListItem) => ({
  ...item,
  publishedAt: item.publishedAt ? item.publishedAt.toISOString() : null,
})

/** A preview says so to search engines, whatever the page would say otherwise. */
const withoutIndexing = (head: Awaited<ReturnType<typeof headFor>>) => [
  ...head.filter((tag) => !(tag.kind === 'meta' && tag.key.toLowerCase() === 'robots')),
  {
    kind: 'meta' as const,
    attribute: 'name' as const,
    key: 'robots',
    content: 'noindex, nofollow',
  },
]

/**
 * Everything a theme needs to render one address: the site's details, its menus, and what's there.
 * Only published content is ever included, whoever asks.
 */
export async function sitePage(
  runtime: Runtime,
  path: string,
  options: {
    commentPage?: number
    /** A preview link's token: the draft it shares is shown, published or not. */
    preview?: string | undefined
    /** A signed look from the Theme page, shown in place of the saved theme and style. */
    stylePreview?: string | undefined
  } = {},
) {
  const queries = commonQueries(runtime.handle)
  const site = await readSite(queries)
  const [previewing, look] = await Promise.all([
    options.preview ? postForPreview(queries, options.preview) : null,
    options.stylePreview ? verifyStylePreview(runtime, options.stylePreview) : null,
  ])
  // A preview link that's stopped or expired shows nothing, rather than quietly the live page.
  const expired = options.preview !== undefined && previewing === null
  const draft = previewing !== null && previewing.type !== SITE_PART_TYPE ? previewing : null
  const [menus, route] = await Promise.all([
    resolveMenus(runtime, queries, site.menus),
    expired
      ? notFound()
      : draft
        ? previewRoute(runtime, queries, draft, path)
        : resolveRoute(
            runtime,
            queries,
            path,
            site.general.postsPerPage,
            options.commentPage ?? 1,
            site.reading,
            site.general.timezone,
          ),
  ])
  const built = await siteParts(queries, previewing)
  const renderSite: RenderSite = {
    title: site.general.title,
    tagline: site.general.tagline,
    menus,
    path: route.kind === 'post' ? (route.post.path ?? path) : path,
    year: new Date().getUTCFullYear(),
    locale: site.general.locale,
    timeZone: site.general.timezone,
  }
  // The blog's own post template draws a blog post, unless the post is laid out in sections itself.
  const postRow =
    route.kind === 'post' && route.post.type === 'post' && !route.post.designed && built.single
      ? await postById(queries, route.post.id)
      : null
  const termIds = postRow ? await termIdsOf(queries, postRow.id) : []
  const listing = listingFor(route, site.general.title)
  const drawn = [
    built.header,
    built.footer,
    postRow ? built.single : undefined,
    listing ? built.archive : undefined,
  ].filter((part): part is Post => part !== undefined)
  const lists = Object.fromEntries(
    Object.entries(
      await postLists(runtime, queries, drawn, postRow ? { id: postRow.id, termIds } : null),
    ).map(([key, items]) => [key, items.map(wire)]),
  )
  let templatedPost: RenderPost | undefined
  if (postRow && route.kind === 'post') {
    const headings: PostHeading[] = []
    const contentHtml = await renderContent(runtime, postRow, {
      headingIds: true,
      onHeading: (heading) => headings.push(heading),
    })
    const { post } = route
    templatedPost = {
      title: post.title,
      path: post.path,
      url: post.path ? `${site.general.url.replace(/\/+$/, '')}${post.path}` : null,
      publishedAt: post.publishedAt ? post.publishedAt.toISOString() : null,
      updatedAt: post.updatedAt.toISOString(),
      author: post.author ? { name: post.author.name, path: post.author.path } : null,
      featuredImage: post.featuredImage,
      excerpt: post.excerpt,
      contentHtml,
      terms: post.terms,
      headings,
      readingMinutes: readingMinutesOf(contentHtml),
    }
  }
  const context = {
    site: renderSite,
    lists,
    ...(templatedPost ? { post: templatedPost } : {}),
    ...(listing ? { listing } : {}),
  }
  const draw = (part: Post | undefined) => (part ? renderContent(runtime, part, context) : null)
  const [header, footer, single, main] = await Promise.all([
    draw(built.header),
    draw(built.footer),
    templatedPost ? draw(built.single) : null,
    listing ? draw(built.archive) : null,
  ])
  if (single !== null && route.kind === 'post') {
    route.post = { ...route.post, contentHtml: single, designed: true, templated: true }
  }
  const parts = { header, footer, main }
  const icon = await siteIcon(runtime, queries, site.iconId)
  const headTags = await headFor({ runtime, queries, site: site.general, route, path, icon })
  const preview =
    options.preview !== undefined
      ? ({ kind: 'draft' } as const)
      : look
        ? ({ kind: 'style' } as const)
        : null
  const theme = look ?? { slug: site.theme.slug, options: site.theme.options }
  const choice = themeStyleChoiceOf(theme.options)
  const [fonts, logo, recent, topics, alerts] = await Promise.all([
    siteFonts(runtime, queries, site.fonts),
    siteLogo(runtime, queries, site.logo),
    recentPosts(runtime, queries, route.kind === 'post' ? route.post.id : null),
    topTopics(queries),
    breakingNews(runtime, queries),
  ])
  const pageCss = route.kind === 'post' ? await pageCssFor(queries, route.post.id, draft) : ''
  const customCss = [site.css, pageCss].filter((css) => css.trim() !== '').join('\n')
  return {
    head: preview ? withoutIndexing(headTags) : headTags,
    site: {
      title: site.general.title,
      tagline: site.general.tagline,
      url: site.general.url,
      locale: site.general.locale,
      // A theme's look may set the direction itself, whatever the site's language says.
      direction: choice.direction ?? site.general.direction,
      timezone: site.general.timezone,
      logo,
      social: site.social.map((link) => ({ ...link, name: socialLabel(link.network) })),
    },
    menus,
    theme: {
      slug: theme.slug,
      options: choice,
      fonts,
      layout: look ? look.layout : themeLayoutOf(site.theme.options),
    },
    parts,
    preview,
    customCss: customCss === '' ? null : cssForStyleElement(customCss),
    recent,
    alerts,
    topics,
    route,
  }
}

/** The CSS a post shown keeps in its settings: the draft's own, for a preview of it. */
async function pageCssFor(
  queries: CommonQueries,
  postId: string,
  draft: Post | null,
): Promise<string> {
  if (draft?.id === postId) return pageCssOf(draft.meta)
  const { db, schema } = queries
  const [row] = await db
    .select({ meta: schema.posts.meta })
    .from(schema.posts)
    .where(eq(schema.posts.id, postId))
  return pageCssOf(row?.meta)
}

export type SitePage = Awaited<ReturnType<typeof sitePage>>
