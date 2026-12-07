import type { PostTypeDefinition } from '@funa-cms/core-sdk'
import type { Post } from '@funa-cms/db'
import type { CommonQueries } from '@funa-cms/db/common'
import { asc, desc, type SQL, sql } from 'drizzle-orm'
import type { Runtime } from '../runtime'

/**
 * How a post type asks for its lists: an order other than newest first, and a date of its own to show
 * in place of the publishing date. Both come from fields in `posts.meta`.
 */

/** Today as `YYYY-MM-DD` where the site is, to compare with stored dates. */
function today(timeZone: string): string {
  const format = { year: 'numeric', month: '2-digit', day: '2-digit' } as const
  try {
    return new Intl.DateTimeFormat('en-CA', { ...format, timeZone }).format(new Date())
  } catch {
    return new Date().toISOString().slice(0, 10)
  }
}

/** The order of a type's archive, or null to keep newest first. */
export function archiveOrder(
  runtime: Runtime,
  { schema }: CommonQueries,
  type: PostTypeDefinition,
  timeZone: string,
): SQL[] | null {
  const wanted = type.archiveOrder
  if (!wanted) return null
  const { posts } = schema
  if (wanted.by === 'title') return [asc(posts.title), asc(posts.id)]

  // A missing field reads as '', which sorts after every date among those gone by.
  const field = (key: string): SQL =>
    runtime.handle.dialect === 'sqlite'
      ? sql`nullif(json_extract(${posts.meta}, ${`$.${key}`}), '')`
      : sql`nullif(${posts.meta} ->> ${key}::text, '')`
  const starts = sql`coalesce(${field(wanted.key)}, '')`
  const ends = wanted.until ? sql`coalesce(${field(wanted.until)}, ${starts})` : starts
  const day = today(timeZone)
  const ahead = sql`${ends} >= ${day}`
  // What's coming, soonest first; then what's gone, latest first.
  return [
    sql`case when ${ahead} then 0 else 1 end`,
    sql`case when ${ahead} then ${starts} end`,
    desc(starts),
    desc(posts.publishedAt),
    desc(posts.id),
  ]
}

/** List items with each type's own date, such as the day an event happens. */
export function withListDates<T extends { id: string; publishedAt: Date | null }>(
  runtime: Runtime,
  rows: readonly Post[],
  items: readonly T[],
): T[] {
  const keys = new Map(
    runtime.content
      .listPostTypes()
      .flatMap((type) => (type.listDate ? [[type.slug, type.listDate] as const] : [])),
  )
  if (keys.size === 0) return [...items]
  const byId = new Map(rows.map((row) => [row.id, row]))
  return items.map((item) => {
    const row = byId.get(item.id)
    const key = row && keys.get(row.type)
    const value = key ? (row.meta as Record<string, unknown>)[key] : undefined
    const day = typeof value === 'string' ? /^\d{4}-\d{2}-\d{2}/.exec(value)?.[0] : undefined
    // Midday, so the day shown is the same in the site's time zone.
    return day ? { ...item, publishedAt: new Date(`${day}T12:00:00Z`) } : item
  })
}
