import type { DatabaseHandle } from '@funa-cms/db'
import { type CommonDatabase, commonQueries } from '@funa-cms/db/common'
import { inArray, sql } from 'drizzle-orm'

/**
 * Every tag a cached response can depend on. Each is a counter in `cache_tags`, and moving one on makes
 * every response that recorded the old value stale.
 *
 * All of a response's tags must be known before its data is read. Versions are read first, so a write
 * that lands while a response is being built can only make it stale, never let it pass as fresh. That's
 * why some tags are broad: a post's own response can't wait to learn its author before choosing tags.
 */
export const cacheTags = {
  /** Every cached response. Moved on when plugins or the theme change, or on a manual purge. */
  site: 'site',
  /** Public settings: site title, menus, comment policy. */
  settings: 'settings',
  /** Taxonomies and terms, including the term trees that filter post lists. */
  terms: 'terms',
  /** Every list of posts, and author pages, which depend on who has published. */
  postLists: 'posts',
  /** Every single post. For changes that touch many posts at once, such as reassigning a user's. */
  allPosts: 'posts:all',
  post: (id: string) => `post:${id}`,
  /** Looking a post up by its address, which must miss again once a post takes that address. */
  postSlug: (type: string, slug: string) => `slug:${type}:${slug}`,
  comments: (postId: string) => `comments:${postId}`,
  /** Any post's comments. Site pages depend on it, since which post a path shows isn't known in advance. */
  allComments: 'comments:all',
  user: (id: string) => `user:${id}`,
} as const

/**
 * The statement that moves tags on. Usable inside `atomicWrite`, so a change and its invalidation
 * commit together: if one fails, so does the other.
 */
export function bumpTags(
  db: CommonDatabase,
  schema: ReturnType<typeof commonQueries>['schema'],
  tags: readonly string[],
) {
  // Postgres refuses an upsert that would touch the same row twice in one statement.
  const unique = [...new Set(tags)]
  return db
    .insert(schema.cacheTags)
    .values(unique.map((tag) => ({ tag, version: 1 })))
    .onConflictDoUpdate({
      target: schema.cacheTags.tag,
      // Qualified, because inside an upsert a bare column name could mean the proposed row.
      set: { version: sql.raw('"cache_tags"."version" + 1'), updatedAt: new Date() },
    })
}

/** Moves tags on, outside any other write. */
export async function invalidate(handle: DatabaseHandle, tags: readonly string[]): Promise<void> {
  if (tags.length === 0) return
  const { db, schema } = commonQueries(handle)
  await bumpTags(db, schema, tags)
}

/** The current counter of each tag. A tag never moved on is at 0. */
export async function tagVersions(
  handle: DatabaseHandle,
  tags: readonly string[],
): Promise<Record<string, number>> {
  const versions: Record<string, number> = Object.fromEntries(tags.map((tag) => [tag, 0]))
  if (tags.length === 0) return versions
  const { db, schema } = commonQueries(handle)
  const rows = await db
    .select({ tag: schema.cacheTags.tag, version: schema.cacheTags.version })
    .from(schema.cacheTags)
    .where(inArray(schema.cacheTags.tag, [...tags]))
  for (const row of rows) versions[row.tag] = row.version
  return versions
}

/** The tags a change to a published post moves on. Pass the old slug too when it changed. */
export function postTags(post: { id: string; type: string; slug: string }, previousSlug?: string) {
  const tags = [
    cacheTags.post(post.id),
    cacheTags.postSlug(post.type, post.slug),
    cacheTags.postLists,
  ]
  if (previousSlug && previousSlug !== post.slug) {
    tags.push(cacheTags.postSlug(post.type, previousSlug))
  }
  return tags
}

/** What a change to a post's visible comments moves on. */
export const commentTags = (postId: string) => [cacheTags.comments(postId), cacheTags.allComments]
