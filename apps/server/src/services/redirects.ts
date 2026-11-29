import type { NewRedirect, Redirect } from '@funa-cms/db'
import { commonQueries } from '@funa-cms/db/common'
import { authorPath, pagedPath, type RedirectTarget, termPath } from '@funa-cms/shared'
import { withoutSizeSuffix } from '@funa-cms/wxr-import/uploads'
import { eq, inArray } from 'drizzle-orm'
import type { Runtime } from '../runtime'
import { mediaUrl } from './media'
import { feedPathFor } from './seo'
import { publishedPostPath } from './site'

/**
 * Old addresses, such as those an old site had, and where they lead now. An address is stored
 * decoded, in lower case and without a trailing slash, so `/About/`, `/about` and `/%61bout` are one.
 * Only one part of a query counts, because the old site's query addresses, such as `/?p=21`, have one.
 *
 * Redirects are looked for only where the website has nothing, or where the address is one of
 * The old site's query addresses, which would otherwise show the home page. Pages that exist never wait
 * on them.
 */

/** Query parameters that are an old site's address in themselves. Others are only looked at on `/`. */
const OLD_QUERY_KEYS = new Set([
  'p',
  'page_id',
  'attachment_id',
  'cat',
  'category_name',
  'tag',
  'author',
  'author_name',
])

/** Endings the old site adds to an address: its feed, its pages, its embed and AMP views. */
const SUFFIX =
  /^(.*?)\/(?:(feed)(?:\/(?:rss|rss2|atom|rdf))?|embed|amp|comment-page-\d+|page\/(\d{1,6}))$/

/** At most this many parts of a query are tried, so a long query can't make a long lookup. */
const MAX_QUERY_TRIES = 5

/** Redirects say where things are now, and things can move again, so browsers keep them a day. */
const REDIRECT_MAX_AGE_SECONDS = 86_400

function normalPath(pathname: string): string {
  let path = pathname
  try {
    path = decodeURIComponent(pathname)
  } catch {
    // A stray % is kept as it is.
  }
  path = path
    .normalize('NFC')
    .toLowerCase()
    .replace(/\/{2,}/g, '/')
  if (path.length > 1) path = path.replace(/\/+$/, '')
  return path.startsWith('/') ? path : `/${path}`
}

/** An address as redirects store it, with one part of its query when it has one. */
export function redirectKey(pathname: string, query?: { key: string; value: string }): string {
  const path = normalPath(pathname)
  if (!query) return path
  return `${path}?${query.key.trim().toLowerCase()}=${query.value.trim().toLowerCase()}`
}

/**
 * The keys an old address is stored under. A query that's part of where a page is, such as `?p=21`,
 * is kept; one that isn't, such as `?utm_source=`, isn't.
 */
export function redirectKeysOf(url: URL): string[] {
  const known = [...url.searchParams].filter(([key]) => OLD_QUERY_KEYS.has(key))
  if (known.length === 0) return [redirectKey(url.pathname)]
  return known.map(([key, value]) => redirectKey(url.pathname, { key, value }))
}

/** True for an address the old site answered by its query, which must not quietly show the home page. */
export function isQueryAddress(url: URL): boolean {
  if (url.search.length <= 1) return false
  return (
    normalPath(url.pathname) === '/' ||
    [...url.searchParams.keys()].some((key) => OLD_QUERY_KEYS.has(key))
  )
}

interface Candidate {
  key: string
  /** The query part this candidate came from, left out of the address redirected to. */
  queryKey?: string
  page?: number
  feed?: boolean
}

function candidatesFor(url: URL): Candidate[] {
  const candidates: Candidate[] = []
  for (const [key, value] of [...url.searchParams].slice(0, MAX_QUERY_TRIES)) {
    candidates.push({ key: redirectKey(url.pathname, { key, value }), queryKey: key })
  }
  const base = redirectKey(url.pathname)
  // The home page is never redirected anywhere.
  if (base === '/') return candidates
  candidates.push({ key: base })
  const suffix = SUFFIX.exec(base)
  if (suffix?.[1]) {
    candidates.push({
      key: suffix[1],
      ...(suffix[2] ? { feed: true } : {}),
      ...(suffix[3] ? { page: Number(suffix[3]) } : {}),
    })
  }
  if (base.includes('/uploads/')) {
    const original = withoutSizeSuffix(base)
    if (original !== base) candidates.push({ key: original })
  }
  return candidates
}

/** Where a redirect's target is now, or null when it's gone or not public. */
async function addressOf(runtime: Runtime, row: Redirect, candidate: Candidate) {
  const { db, schema } = commonQueries(runtime.handle)
  const listing = (path: string) =>
    candidate.feed ? feedPathFor(path) : candidate.page ? pagedPath(path, candidate.page) : path
  switch (row.targetKind) {
    case 'post':
      return publishedPostPath(runtime, row.targetId)
    case 'term': {
      const [term] = await db
        .select({ slug: schema.terms.slug, taxonomy: schema.taxonomies.slug })
        .from(schema.terms)
        .innerJoin(schema.taxonomies, eq(schema.taxonomies.id, schema.terms.taxonomyId))
        .where(eq(schema.terms.id, row.targetId))
      return term ? listing(termPath(term.taxonomy, term.slug)) : null
    }
    case 'author': {
      const [user] = await db
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(eq(schema.users.id, row.targetId))
      return user ? listing(authorPath(user.id)) : null
    }
    case 'media': {
      const [file] = await db
        .select({ key: schema.media.storageKey })
        .from(schema.media)
        .where(eq(schema.media.id, row.targetId))
      return file ? mediaUrl(runtime.config, file.key) : null
    }
  }
}

/**
 * Where an old address leads now, keeping the parts of its query that aren't the old address itself,
 * such as `?utm_source=`. Null when it leads nowhere, or back to itself.
 */
export async function findRedirect(runtime: Runtime, url: URL): Promise<string | null> {
  const candidates = candidatesFor(url)
  if (candidates.length === 0) return null
  const { db, schema } = commonQueries(runtime.handle)
  const rows = await db
    .select()
    .from(schema.redirects)
    .where(
      inArray(
        schema.redirects.path,
        candidates.map((candidate) => candidate.key),
      ),
    )
  const byPath = new Map(rows.map((row) => [row.path, row]))
  for (const candidate of candidates) {
    const row = byPath.get(candidate.key)
    if (!row) continue
    const address = await addressOf(runtime, row, candidate)
    if (!address) continue
    const target = new URL(address, url)
    for (const [key, value] of url.searchParams) {
      if (key !== candidate.queryKey && !OLD_QUERY_KEYS.has(key)) {
        target.searchParams.append(key, value)
      }
    }
    const location =
      target.origin === url.origin ? `${target.pathname}${target.search}` : target.href
    if (target.origin === url.origin && location === `${url.pathname}${url.search}`) return null
    return location
  }
  return null
}

/** The response for a redirect found by `findRedirect`. */
export const redirectResponse = (location: string) =>
  new Response(null, {
    status: 301,
    headers: { location, 'cache-control': `public, max-age=${REDIRECT_MAX_AGE_SECONDS}` },
  })

export type RedirectRow = Pick<NewRedirect, 'path' | 'targetKind' | 'targetId' | 'source'>

/** Rows saying the old addresses lead to one thing. */
export const redirectRows = (
  keys: readonly string[],
  target: { kind: RedirectTarget; id: string },
  source: string | null,
): RedirectRow[] =>
  [...new Set(keys)].map((path) => ({
    path,
    targetKind: target.kind,
    targetId: target.id,
    source,
  }))
