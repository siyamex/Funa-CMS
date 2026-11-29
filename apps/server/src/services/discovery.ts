import type { Post } from '@funa-cms/db'
import { type CommonQueries, commonQueries } from '@funa-cms/db/common'
import { authorPath, postTypeArchivePath, termPath } from '@funa-cms/shared'
import { and, asc, count, desc, eq, exists, inArray, max, type SQL } from 'drizzle-orm'
import type { Runtime } from '../runtime'
import { pathsFor } from './paths'
import { inTermTree } from './posts'
import { absoluteUrl, feedPathFor, siteOrigin, summarize, textOf } from './seo'
import { readSite, toListItems } from './site'
import { termsOfPost } from './taxonomies'

/** Items in a feed. Readers poll often, so this is the newest posts, not the archive. */
export const FEED_SIZE = 20
/** Addresses in one sitemap file. The format allows 50,000; smaller files are quicker to build. */
export const SITEMAP_PAGE = 2000

// ---------------------------------------------------------------------------------------------------
// XML
// ---------------------------------------------------------------------------------------------------

/** Characters XML 1.0 forbids anywhere, which would make a reader reject the whole document. */
const allowedInXml = (code: number) =>
  code === 0x9 ||
  code === 0xa ||
  code === 0xd ||
  (code >= 0x20 && code <= 0xd7ff) ||
  (code >= 0xe000 && code <= 0xfffd) ||
  (code >= 0x10000 && code <= 0x10ffff)

/** Drops what XML can't hold, including lone halves of surrogate pairs. */
function cleanXml(text: string): string {
  let out = ''
  for (const character of text) {
    if (allowedInXml(character.codePointAt(0) ?? 0)) out += character
  }
  return out
}

const XML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&apos;',
}

export const xmlText = (text: string): string =>
  cleanXml(text).replace(/[&<>"']/g, (character) => XML_ESCAPES[character] ?? character)

/** HTML as CDATA. A `]]>` inside is split across two sections, so it can't end the first early. */
export const cdata = (text: string): string =>
  `<![CDATA[${cleanXml(text).replaceAll(']]>', ']]]]><![CDATA[>')}]]>`

/**
 * Feed readers show content away from the site, where `/media/a.png` means nothing, so addresses that
 * start at the root are made absolute. The content is the server's own rendered HTML, whose attributes
 * are always double-quoted, so this can match them exactly.
 */
export function absolutizeHtml(html: string, origin: string): string {
  return html
    .replace(/(\s(?:src|href|poster)=")\/(?!\/)/g, `$1${origin}/`)
    .replace(/(\ssrcset=")([^"]*)"/g, (_match, start: string, list: string) => {
      const candidates = list.split(',').map((candidate) => {
        const trimmed = candidate.trim()
        return trimmed.startsWith('/') && !trimmed.startsWith('//')
          ? `${origin}${trimmed}`
          : trimmed
      })
      return `${start}${candidates.join(', ')}"`
    })
}

// ---------------------------------------------------------------------------------------------------
// Feeds
// ---------------------------------------------------------------------------------------------------

export type FeedScope =
  | { kind: 'site' }
  | { kind: 'term'; taxonomy: string; term: string }
  | { kind: 'author'; id: string }

const published = (queries: CommonQueries) => eq(queries.schema.posts.status, 'published')

/** An RSS 2.0 feed, or null when the term or author doesn't exist. */
export async function feedFor(runtime: Runtime, scope: FeedScope): Promise<string | null> {
  const queries = commonQueries(runtime.handle)
  const { db, schema } = queries
  const { general } = await readSite(queries)
  const origin = siteOrigin(general.url)

  let where: SQL
  let title = general.title
  let link = '/'
  let description = general.tagline
  if (scope.kind === 'site') {
    // The site's feed is its blog posts, not pages or other types.
    where = eq(schema.posts.type, 'post')
  } else if (scope.kind === 'term') {
    const [term] = await db
      .select({
        id: schema.terms.id,
        name: schema.terms.name,
        description: schema.terms.description,
      })
      .from(schema.terms)
      .innerJoin(schema.taxonomies, eq(schema.taxonomies.id, schema.terms.taxonomyId))
      .where(and(eq(schema.taxonomies.slug, scope.taxonomy), eq(schema.terms.slug, scope.term)))
    if (!term) return null
    where = inTermTree(queries, term.id)
    title = `${general.title} – ${term.name}`
    link = termPath(scope.taxonomy, scope.term)
    description = term.description ?? general.tagline
  } else {
    const [author] = await db
      .select({ id: schema.users.id, name: schema.users.name })
      .from(schema.users)
      .where(eq(schema.users.id, scope.id))
    if (!author) return null
    where = and(eq(schema.posts.type, 'post'), eq(schema.posts.authorId, author.id)) as SQL
    title = `${general.title} – ${author.name}`
    link = authorPath(author.id)
  }

  const publicTypes = runtime.content
    .listPostTypes()
    .filter((type) => type.public)
    .map((type) => type.slug)
  const rows = await db
    .select()
    .from(schema.posts)
    .where(and(published(queries), inArray(schema.posts.type, publicTypes), where))
    .orderBy(desc(schema.posts.publishedAt), desc(schema.posts.id))
    .limit(FEED_SIZE)
  const items = await toListItems(runtime, queries, rows)
  const termsById = new Map(
    await Promise.all(
      rows.map(async (post) => [post.id, await termsOfPost(queries, post.id)] as const),
    ),
  )

  const self = absoluteUrl(origin, feedPathFor(link))
  const newest = rows.reduce<Date | null>(
    (latest, post) => (latest === null || post.updatedAt > latest ? post.updatedAt : latest),
    null,
  )
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:atom="http://www.w3.org/2005/Atom">',
    '<channel>',
    `<title>${xmlText(title)}</title>`,
    `<link>${xmlText(absoluteUrl(origin, link))}</link>`,
    `<atom:link href="${xmlText(self)}" rel="self" type="application/rss+xml"/>`,
    `<description>${xmlText(description)}</description>`,
    `<language>${xmlText(general.locale)}</language>`,
    ...(newest ? [`<lastBuildDate>${newest.toUTCString()}</lastBuildDate>`] : []),
    '<generator>Funa CMS</generator>',
  ]
  rows.forEach((post: Post, index) => {
    const item = items[index]
    if (!item?.path) return
    const url = absoluteUrl(origin, item.path)
    const html = absolutizeHtml(post.contentHtml ?? '', origin)
    const summary = post.excerpt || summarize(textOf(post.contentHtml ?? ''), 300)
    lines.push(
      '<item>',
      `<title>${xmlText(post.title || 'Untitled')}</title>`,
      `<link>${xmlText(url)}</link>`,
      // The id, not the address: an address can change, and readers would show the post again.
      `<guid isPermaLink="false">${xmlText(post.id)}</guid>`,
      ...(post.publishedAt ? [`<pubDate>${post.publishedAt.toUTCString()}</pubDate>`] : []),
      ...(item.author ? [`<dc:creator>${cdata(item.author.name)}</dc:creator>`] : []),
      ...(termsById.get(post.id) ?? []).map((term) => `<category>${cdata(term.name)}</category>`),
      `<description>${cdata(summary)}</description>`,
      `<content:encoded>${cdata(html)}</content:encoded>`,
      '</item>',
    )
  })
  lines.push('</channel>', '</rss>')
  return `${lines.join('\n')}\n`
}

// ---------------------------------------------------------------------------------------------------
// Sitemaps
// ---------------------------------------------------------------------------------------------------

export type SitemapPart =
  | { kind: 'index' }
  | { kind: 'home' }
  | { kind: 'posts'; type: string; page: number }
  | { kind: 'terms'; taxonomy: string; page: number }
  | { kind: 'authors'; page: number }

interface SitemapEntry {
  loc: string
  lastmod?: Date | null
}

const urlset = (entries: SitemapEntry[]) =>
  [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...entries.map(
      (entry) =>
        `<url><loc>${xmlText(entry.loc)}</loc>${entry.lastmod ? `<lastmod>${entry.lastmod.toISOString()}</lastmod>` : ''}</url>`,
    ),
    '</urlset>',
    '',
  ].join('\n')

/** A post asks to be left out of search, or says its content lives at another address. */
function leftOutOfSearch(post: Post, ownUrl: string): boolean {
  const seo = (post.meta as { seo?: { noIndex?: boolean; canonicalUrl?: string } } | null)?.seo
  if (seo?.noIndex) return true
  return (
    !!seo?.canonicalUrl &&
    seo.canonicalUrl !== ownUrl &&
    seo.canonicalUrl !== new URL(ownUrl).pathname
  )
}

/** Terms with at least one published post of their own. */
const termHasPosts = (queries: CommonQueries) => {
  const { db, schema } = queries
  return exists(
    db
      .select({ one: schema.termRelationships.postId })
      .from(schema.termRelationships)
      .innerJoin(schema.posts, eq(schema.posts.id, schema.termRelationships.postId))
      .where(
        and(
          eq(schema.termRelationships.termId, schema.terms.id),
          eq(schema.posts.status, 'published'),
        ),
      ),
  )
}

/**
 * The sitemap index, or one of its files. Null when there is no such file, or when the site asks
 * search engines to stay away.
 */
export async function sitemapFor(runtime: Runtime, part: SitemapPart): Promise<string | null> {
  const queries = commonQueries(runtime.handle)
  const { db, schema } = queries
  const { general } = await readSite(queries)
  if (general.discourageSearchEngines) return null
  const origin = siteOrigin(general.url)
  const publicTypes = runtime.content.listPostTypes().filter((type) => type.public)

  if (part.kind === 'index') {
    const files: SitemapEntry[] = [{ loc: `${origin}/sitemap.xml?part=home` }]
    for (const type of publicTypes) {
      const [stats] = await db
        .select({ total: count(), newest: max(schema.posts.updatedAt) })
        .from(schema.posts)
        .where(and(eq(schema.posts.type, type.slug), published(queries)))
      const total = Number(stats?.total ?? 0)
      for (let page = 1; page <= Math.ceil(total / SITEMAP_PAGE); page += 1) {
        files.push({
          loc: `${origin}/sitemap.xml?part=posts&type=${encodeURIComponent(type.slug)}&page=${page}`,
          // Drivers differ in what an aggregate of a date column comes back as.
          lastmod: stats?.newest
            ? new Date(stats.newest as unknown as string | number | Date)
            : null,
        })
      }
    }
    const taxonomies = await db
      .select({ id: schema.taxonomies.id, slug: schema.taxonomies.slug })
      .from(schema.taxonomies)
      .orderBy(asc(schema.taxonomies.slug))
    for (const taxonomy of taxonomies) {
      const [stats] = await db
        .select({ total: count() })
        .from(schema.terms)
        .where(and(eq(schema.terms.taxonomyId, taxonomy.id), termHasPosts(queries)))
      const total = Number(stats?.total ?? 0)
      for (let page = 1; page <= Math.ceil(total / SITEMAP_PAGE); page += 1) {
        files.push({
          loc: `${origin}/sitemap.xml?part=terms&taxonomy=${encodeURIComponent(taxonomy.slug)}&page=${page}`,
        })
      }
    }
    const [authors] = await db
      .select({ total: count() })
      .from(schema.users)
      .where(
        authorHasPosts(
          queries,
          publicTypes.map((type) => type.slug),
        ),
      )
    const authorCount = Number(authors?.total ?? 0)
    for (let page = 1; page <= Math.ceil(authorCount / SITEMAP_PAGE); page += 1) {
      files.push({ loc: `${origin}/sitemap.xml?part=authors&page=${page}` })
    }
    return [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
      ...files.map(
        (file) =>
          `<sitemap><loc>${xmlText(file.loc)}</loc>${file.lastmod ? `<lastmod>${file.lastmod.toISOString()}</lastmod>` : ''}</sitemap>`,
      ),
      '</sitemapindex>',
      '',
    ].join('\n')
  }

  if (part.kind === 'home') {
    const entries: SitemapEntry[] = [{ loc: `${origin}/` }]
    for (const type of publicTypes) {
      if (type.hasArchive && type.slug !== 'post' && type.slug !== 'page') {
        entries.push({ loc: absoluteUrl(origin, postTypeArchivePath(type.slug)) })
      }
    }
    return urlset(entries)
  }

  if (part.kind === 'posts') {
    if (!publicTypes.some((type) => type.slug === part.type)) return null
    const rows = await db
      .select()
      .from(schema.posts)
      .where(and(eq(schema.posts.type, part.type), published(queries)))
      .orderBy(asc(schema.posts.id))
      .limit(SITEMAP_PAGE)
      .offset((part.page - 1) * SITEMAP_PAGE)
    if (rows.length === 0 && part.page > 1) return null
    const paths = await pathsFor(runtime, queries, rows)
    const entries: SitemapEntry[] = []
    for (const post of rows) {
      const path = paths.get(post.id)
      // The home page is at the front address, which the home part already lists.
      if (!path || path === '/') continue
      const loc = absoluteUrl(origin, path)
      if (leftOutOfSearch(post, loc)) continue
      entries.push({ loc, lastmod: post.updatedAt })
    }
    return urlset(entries)
  }

  if (part.kind === 'terms') {
    const [taxonomy] = await db
      .select({ id: schema.taxonomies.id, slug: schema.taxonomies.slug })
      .from(schema.taxonomies)
      .where(eq(schema.taxonomies.slug, part.taxonomy))
    if (!taxonomy) return null
    const rows = await db
      .select({ slug: schema.terms.slug })
      .from(schema.terms)
      .where(and(eq(schema.terms.taxonomyId, taxonomy.id), termHasPosts(queries)))
      .orderBy(asc(schema.terms.id))
      .limit(SITEMAP_PAGE)
      .offset((part.page - 1) * SITEMAP_PAGE)
    if (rows.length === 0 && part.page > 1) return null
    return urlset(
      rows.map((term) => ({ loc: absoluteUrl(origin, termPath(taxonomy.slug, term.slug)) })),
    )
  }

  const rows = await db
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(
      authorHasPosts(
        queries,
        publicTypes.map((type) => type.slug),
      ),
    )
    .orderBy(asc(schema.users.id))
    .limit(SITEMAP_PAGE)
    .offset((part.page - 1) * SITEMAP_PAGE)
  if (rows.length === 0 && part.page > 1) return null
  return urlset(rows.map((user) => ({ loc: absoluteUrl(origin, authorPath(user.id)) })))
}

/** Users with at least one published post of a public type, who therefore have an author page. */
function authorHasPosts(queries: CommonQueries, types: string[]) {
  const { db, schema } = queries
  return exists(
    db
      .select({ one: schema.posts.id })
      .from(schema.posts)
      .where(
        and(
          eq(schema.posts.authorId, schema.users.id),
          eq(schema.posts.status, 'published'),
          inArray(schema.posts.type, types),
        ),
      ),
  )
}

// ---------------------------------------------------------------------------------------------------
// robots.txt
// ---------------------------------------------------------------------------------------------------

export async function robotsFor(runtime: Runtime): Promise<string> {
  const { general } = await readSite(commonQueries(runtime.handle))
  if (general.discourageSearchEngines) return 'User-agent: *\nDisallow: /\n'
  return [
    'User-agent: *',
    'Disallow: /admin/',
    'Disallow: /api/',
    '',
    `Sitemap: ${siteOrigin(general.url)}/sitemap.xml`,
    '',
  ].join('\n')
}
