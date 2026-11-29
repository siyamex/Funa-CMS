import { commonQueries, constraintViolation } from '@funa-cms/db/common'
import { and, asc, eq, gt, isNull, lt, lte, or } from 'drizzle-orm'
import { cacheTags, invalidate } from '../cache/tags'
import { ApiError } from '../errors'
import type { Runtime } from '../runtime'
import { redrawForPlugins } from './plugin-redraw'
import { searchTextRow, updatePost } from './posts'

const BATCH_SIZE = 50
const MAX_POSTS_PER_RUN = 200
/** Far longer than any rate limit window, so only abandoned counters are removed. */
const RATE_LIMIT_RETENTION_MS = 24 * 60 * 60 * 1000

export interface SchedulerResult {
  /** Posts this run moved to published. */
  published: number
  /** Posts someone else got to first, such as another Worker or an editor's save. */
  skipped: number
  /** Posts that failed, and will be tried again next run. */
  failed: number
}

export interface SchedulerOptions {
  waitUntil?: ((work: Promise<unknown>) => void) | undefined
  now?: Date
}

/**
 * Publishes every scheduled post whose time has come. It's safe to run from any number of Workers or
 * replicas at once. Each post goes through the normal save, and saves are guarded by the post's version
 * number, so of several runs racing on one post, exactly one succeeds and fires `post:onPublish`.
 *
 * A run that was missed, through downtime for example, simply catches up. One post failing, say to a
 * plugin rejecting it, doesn't hold up the others: the run moves past it, and it stays scheduled.
 */
export async function publishDuePosts(
  runtime: Runtime,
  options: SchedulerOptions = {},
): Promise<SchedulerResult> {
  const { db, schema } = commonQueries(runtime.handle)
  const { posts } = schema
  const now = options.now ?? new Date()
  const result: SchedulerResult = { published: 0, skipped: 0, failed: 0 }
  const context = { runtime, actor: null, waitUntil: options.waitUntil }

  let after: { publishedAt: Date; id: string } | undefined
  let processed = 0
  while (processed < MAX_POSTS_PER_RUN) {
    const due = await db
      .select({ id: posts.id, version: posts.version, publishedAt: posts.publishedAt })
      .from(posts)
      .where(
        and(
          eq(posts.status, 'scheduled'),
          lte(posts.publishedAt, now),
          after
            ? or(
                gt(posts.publishedAt, after.publishedAt),
                and(eq(posts.publishedAt, after.publishedAt), gt(posts.id, after.id)),
              )
            : undefined,
        ),
      )
      .orderBy(asc(posts.publishedAt), asc(posts.id))
      .limit(BATCH_SIZE)

    for (const post of due) {
      processed += 1
      try {
        await updatePost(
          context,
          post.id,
          { version: post.version, status: 'published', publishedAt: post.publishedAt },
          'Published on schedule',
        )
        result.published += 1
      } catch (error) {
        const lostTheRace =
          error instanceof ApiError &&
          (error.code === 'version_conflict' || error.code === 'post_not_found')
        if (lostTheRace) {
          result.skipped += 1
        } else {
          result.failed += 1
          console.error(`[scheduler] Could not publish post ${post.id}`, error)
        }
      }
    }

    const last = due.at(-1)
    if (due.length < BATCH_SIZE || !last?.publishedAt) break
    after = { publishedAt: last.publishedAt, id: last.id }
  }
  return result
}

/** Everything that runs on a timer. Each task's failure is contained, so one can't stop the others. */
export async function runScheduledTasks(
  runtime: Runtime,
  options: SchedulerOptions = {},
): Promise<SchedulerResult> {
  const now = options.now ?? new Date()
  const result = await publishDuePosts(runtime, { ...options, now })
  try {
    const { db, schema } = commonQueries(runtime.handle)
    await db
      .delete(schema.rateLimits)
      .where(lt(schema.rateLimits.lastRequest, now.getTime() - RATE_LIMIT_RETENTION_MS))
  } catch (error) {
    console.error('[scheduler] Could not clear old rate limit counters', error)
  }
  try {
    await fillSearchText(runtime)
  } catch (error) {
    console.error('[scheduler] Could not write posts’ words for search', error)
  }
  try {
    await redrawForPlugins(runtime)
  } catch (error) {
    console.error('[scheduler] Could not redraw posts for the plugins switched on or off', error)
  }
  return result
}

/** How many posts' words are written each run, so a large site catches up without a long pause. */
const SEARCH_TEXT_BATCH = 200

/**
 * Writes the words of posts saved before search kept them, a batch each run. Returns how many it
 * wrote, so a caller can run it until it's done.
 */
export async function fillSearchText(runtime: Runtime): Promise<number> {
  const { db, schema } = commonQueries(runtime.handle)
  const missing = await db
    .select({ id: schema.posts.id, contentHtml: schema.posts.contentHtml })
    .from(schema.posts)
    .leftJoin(schema.postSearch, eq(schema.postSearch.postId, schema.posts.id))
    .where(isNull(schema.postSearch.postId))
    .limit(SEARCH_TEXT_BATCH)
  for (const post of missing) {
    // One at a time: a post deleted meanwhile fails its own write alone.
    try {
      await searchTextRow(db, schema, post)
    } catch (error) {
      if (constraintViolation(error)?.kind !== 'foreign_key') throw error
    }
  }
  // Searches cached meanwhile may have matched the markup these posts' words now leave out.
  if (missing.length > 0) await invalidate(runtime.handle, [cacheTags.postLists])
  return missing.length
}
