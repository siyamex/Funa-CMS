/**
 * Where content lives on the public site. The server, the site and the admin all build addresses here,
 * so a link can never disagree with the page it points at.
 *
 *   /2026/11/my-post          posts, by publication month
 *   /about/team               pages, nested under their parents
 *   /event/launch-party       other post types, under their type
 *   /event/                   a post type's archive
 *   /category/travel          categories, tags and other taxonomies
 *   /author/<id>              everything one person wrote
 *   /page/2                   any listing's second page
 *
 * Dated post addresses have three segments starting with digits, so they never look like page
 * addresses. The first segments below are reserved, so no page can take them over.
 */
export const RESERVED_FIRST_SEGMENTS = [
  'api',
  'admin',
  'media',
  'author',
  'page',
  'feed',
  'search',
  'sitemap.xml',
  'robots.txt',
] as const

export const isReservedFirstSegment = (segment: string): boolean =>
  (RESERVED_FIRST_SEGMENTS as readonly string[]).includes(segment)

const encode = (segments: readonly string[]) => `/${segments.map(encodeURIComponent).join('/')}`

/** Month and year in UTC, so an address doesn't depend on the server's time zone. */
function datedSegments(publishedAt: Date | string): [string, string] {
  const date = typeof publishedAt === 'string' ? new Date(publishedAt) : publishedAt
  return [String(date.getUTCFullYear()), String(date.getUTCMonth() + 1).padStart(2, '0')]
}

export interface PathablePost {
  type: string
  slug: string
  publishedAt: Date | string | null
}

/**
 * A post's address. `ancestors` are the slugs of its parents, outermost first, for nested types.
 * Posts need a publication date, which every published post has. Null means it has no address yet.
 */
export function postPath(
  post: PathablePost,
  options: { hierarchical: boolean; ancestors?: readonly string[] },
): string | null {
  const ancestors = options.hierarchical ? (options.ancestors ?? []) : []
  if (post.type === 'post') {
    if (!post.publishedAt) return null
    return encode([...datedSegments(post.publishedAt), post.slug])
  }
  if (post.type === 'page') return encode([...ancestors, post.slug])
  return encode([post.type, ...ancestors, post.slug])
}

export const termPath = (taxonomy: string, slug: string): string => encode([taxonomy, slug])

/** A search's address: `/search/garden%20tools`, or `/search` before anything's asked. */
export const searchPath = (query: string): string =>
  query.trim() === '' ? '/search' : encode(['search', query.trim()])

export const authorPath = (id: string): string => encode(['author', id])

export const postTypeArchivePath = (type: string): string => `${encode([type])}/`

/** The same address on a later page of a listing. Page 1 is the address itself. */
export function pagedPath(path: string, page: number): string {
  if (page <= 1) return path
  const base = path === '/' ? '' : path.replace(/\/+$/, '')
  return `${base}/page/${page}`
}

/**
 * Where the website lists its installed themes, as `{ themes: ThemeSummary[] }`, for the admin. Page
 * slugs can't contain a dot, so no page can ever have this address.
 */
export const THEMES_PATH = '/funa-cms-themes.json'
