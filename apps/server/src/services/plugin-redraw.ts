import type { Post } from '@funa-cms/db'
import { atomicWrite, commonQueries } from '@funa-cms/db/common'
import { type AstNode, isPluginBlockType } from '@funa-cms/shared'
import { asc, eq, gt } from 'drizzle-orm'
import { bumpTags, postTags } from '../cache/tags'
import type { Runtime } from '../runtime'
import { renderContent, searchTextRow } from './posts'

/**
 * A post's HTML is drawn when it's saved, so when plugins are switched on or off, the posts showing
 * their blocks would go on showing them as they were. This redraws them, a batch at a time from the
 * scheduler, once the runtime it runs on has the plugins the change asked for. Only the drawn HTML
 * changes: posts keep their versions and history, as when a saved section changes.
 */

/** Internal bookkeeping, never sent by the API: which plugins to draw for, and how far it got. */
const JOB_KEY = 'system.plugin-redraw'
const BATCH = 100

interface Job {
  /** The plugins asked for, by slug, sorted. */
  plugins: string[]
  /** The last post looked at, in id order. */
  after: string | null
}

const isJob = (value: unknown): value is Job =>
  typeof value === 'object' &&
  value !== null &&
  Array.isArray((value as Job).plugins) &&
  ((value as Job).after === null || typeof (value as Job).after === 'string')

const sameSet = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && [...a].sort().every((slug, index) => slug === [...b].sort()[index])

/** Starts, or starts again from the beginning, redrawing for these plugins. */
export async function scheduleRedraw(runtime: Runtime, plugins: readonly string[]): Promise<void> {
  const { db, schema } = commonQueries(runtime.handle)
  const value: Job = { plugins: [...new Set(plugins)].sort(), after: null }
  await db
    .insert(schema.settings)
    .values({ key: JOB_KEY, value, autoload: false })
    .onConflictDoUpdate({ target: schema.settings.key, set: { value, updatedAt: new Date() } })
}

function hasPluginBlock(nodes: readonly AstNode[] | undefined): boolean {
  for (const node of nodes ?? []) {
    if (isPluginBlockType(node.type) || hasPluginBlock(node.content)) return true
  }
  return false
}

/**
 * Redraws the next batch of posts that hold plugin blocks. Waits, doing nothing, while this runtime's
 * plugins aren't yet those the change asked for, as on a server that hasn't reloaded. Returns how many
 * posts it redrew, or null when there's nothing to do.
 */
export async function redrawForPlugins(runtime: Runtime): Promise<number | null> {
  const { db, schema } = commonQueries(runtime.handle)
  const [row] = await db
    .select({ value: schema.settings.value })
    .from(schema.settings)
    .where(eq(schema.settings.key, JOB_KEY))
  if (!row) return null
  if (!isJob(row.value)) {
    await db.delete(schema.settings).where(eq(schema.settings.key, JOB_KEY))
    return null
  }
  const job = row.value
  // Every plugin the setting names, started or not: one that failed to start is simply left out.
  const loaded = runtime.plugins.statuses().map((status) => status.slug)
  if (!sameSet(loaded, job.plugins)) return 0

  const batch: Post[] = await db
    .select()
    .from(schema.posts)
    .where(job.after === null ? undefined : gt(schema.posts.id, job.after))
    .orderBy(asc(schema.posts.id))
    .limit(BATCH)
  let redrawn = 0
  for (const post of batch) {
    if (!hasPluginBlock(post.contentAst.content)) continue
    const contentHtml = await renderContent(runtime, post)
    if (contentHtml === post.contentHtml) continue
    await atomicWrite(runtime.handle, (tx) => [
      tx
        .update(schema.posts)
        .set({ contentHtml, updatedAt: post.updatedAt })
        .where(eq(schema.posts.id, post.id)),
      searchTextRow(tx, schema, { id: post.id, contentHtml }),
      ...(post.status === 'published' ? [bumpTags(tx, schema, postTags(post))] : []),
    ])
    redrawn += 1
  }

  // Moved on, or finished, only if the job is still this one: plugins changed again meanwhile start
  // it afresh, and that newer job must not be overwritten.
  const [current] = await db
    .select({ value: schema.settings.value })
    .from(schema.settings)
    .where(eq(schema.settings.key, JOB_KEY))
  const unchanged =
    current !== undefined &&
    isJob(current.value) &&
    sameSet(current.value.plugins, job.plugins) &&
    current.value.after === job.after
  if (!unchanged) return redrawn
  const last = batch.at(-1)
  if (batch.length < BATCH || !last) {
    await db.delete(schema.settings).where(eq(schema.settings.key, JOB_KEY))
  } else {
    const next: Job = { plugins: job.plugins, after: last.id }
    await db
      .update(schema.settings)
      .set({ value: next, updatedAt: new Date() })
      .where(eq(schema.settings.key, JOB_KEY))
  }
  return redrawn
}
