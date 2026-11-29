import { type MediaKind, mediaKindOf, type PostStatus } from '@funa-cms/shared'
import { queryOptions } from '@tanstack/react-query'
import { type AdminApi, call } from '../api'

/**
 * What the dashboard shows, read from the same lists the rest of the admin uses. There's no counting
 * endpoint, so each list is read a page at a time up to a limit; past it the dashboard says "500+"
 * rather than guess, and says which charts read only the newest part.
 */

const PAGE = 100

/** Weeks the activity chart covers, this one included. */
export const WEEKS = 12

export interface Collected<T> {
  items: T[]
  /** Everything there was was read, or everything back to the date asked for. */
  complete: boolean
}

/**
 * Reads pages until there are no more, the limit is reached, or `enough` says the last item read is
 * as far back as needed. The lists come newest first, so that last test is all that's needed.
 */
export async function collect<T>(
  load: (cursor: string | undefined) => Promise<{ items: T[]; nextCursor: string | null }>,
  limit: number,
  enough?: (item: T) => boolean,
): Promise<Collected<T>> {
  const items: T[] = []
  let cursor: string | undefined
  for (;;) {
    const page = await load(cursor)
    items.push(...page.items)
    const last = page.items.at(-1)
    if (!page.nextCursor || (last !== undefined && enough?.(last))) {
      return { items: items.slice(0, limit), complete: items.length <= limit }
    }
    if (items.length >= limit) return { items: items.slice(0, limit), complete: false }
    cursor = page.nextCursor
  }
}

/** Midnight at the start of the week holding `date`, weeks starting on Monday, in local time. */
export function weekStart(date: Date): Date {
  const day = new Date(date.getFullYear(), date.getMonth(), date.getDate())
  const sinceMonday = (day.getDay() + 6) % 7
  day.setDate(day.getDate() - sinceMonday)
  return day
}

/** The first day of each of the last `count` weeks, oldest first, ending with this week. */
export function lastWeeks(now: Date, count = WEEKS): Date[] {
  const current = weekStart(now)
  return Array.from({ length: count }, (_, index) => {
    const start = new Date(current)
    start.setDate(start.getDate() - 7 * (count - 1 - index))
    return start
  })
}

/**
 * How many dates fall in each week. Counted by calendar day rather than by milliseconds, so a change
 * of clocks in the middle doesn't move anything into the wrong week.
 */
export function countByWeek(dates: readonly (Date | string | null)[], weeks: readonly Date[]) {
  const counts = weeks.map(() => 0)
  const first = weeks[0]
  if (!first) return counts
  const dayNumber = (date: Date) =>
    Math.round(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000)
  const firstDay = dayNumber(first)
  for (const value of dates) {
    if (value === null) continue
    const date = new Date(value)
    if (Number.isNaN(date.getTime())) continue
    const index = Math.floor((dayNumber(weekStart(date)) - firstDay) / 7)
    if (index >= 0 && index < counts.length) counts[index] = (counts[index] ?? 0) + 1
  }
  return counts
}

export const isOnOrAfter = (value: Date | string | null, start: Date | undefined) =>
  value !== null && start !== undefined && new Date(value).getTime() >= start.getTime()

/** A count to show, with a plus once a list was too long to read through. */
export const countLabel = (count: number, complete: boolean) =>
  complete ? count.toLocaleString() : `${count.toLocaleString()}+`

// ---------------------------------------------------------------------------------------------------
// The lists
// ---------------------------------------------------------------------------------------------------

const POSTS_READ = 500
const DATED_READ = 500
const MEDIA_READ = 1000
const USERS_READ = 500

export interface ContentSummary {
  byStatus: Record<PostStatus, number>
  /** When each published one went out, for the chart. */
  published: string[]
  /** This person's drafts, most recently changed first. */
  drafts: { id: string; title: string; updatedAt: string }[]
  complete: boolean
}

/** One kind of content: how many in each state, and when each was published. */
export const contentQuery = (api: AdminApi, type: string, meId: string) =>
  queryOptions({
    queryKey: ['dashboard', 'content', type, meId],
    staleTime: 60_000,
    queryFn: async (): Promise<ContentSummary> => {
      const { items, complete } = await collect(
        (cursor) =>
          call(
            api.client.api.posts.$get({
              query: { type, order: 'updated', limit: String(PAGE), ...(cursor ? { cursor } : {}) },
            }),
          ),
        POSTS_READ,
      )
      const byStatus: Record<PostStatus, number> = {
        draft: 0,
        pending: 0,
        published: 0,
        scheduled: 0,
        archived: 0,
      }
      for (const item of items) byStatus[item.status] += 1
      return {
        byStatus,
        published: items
          .filter((item) => item.status === 'published' && item.publishedAt)
          .map((item) => String(item.publishedAt)),
        drafts: items
          .filter((item) => item.status === 'draft' && item.authorId === meId)
          .slice(0, 5)
          .map((item) => ({ id: item.id, title: item.title, updatedAt: String(item.updatedAt) })),
        complete,
      }
    },
  })

/** Comments that arrived since `since`, kept or waiting, with the newest few waiting. */
export const commentActivityQuery = (api: AdminApi, since: Date) =>
  queryOptions({
    queryKey: ['dashboard', 'comments', since.toISOString()],
    staleTime: 60_000,
    queryFn: async () => {
      const read = (status: 'pending' | 'approved') =>
        collect(
          (cursor) =>
            call(
              api.client.api.comments.$get({
                query: { status, limit: String(PAGE), ...(cursor ? { cursor } : {}) },
              }),
            ),
          DATED_READ,
          (item) => !isOnOrAfter(String(item.createdAt), since),
        )
      const [pending, approved] = await Promise.all([read('pending'), read('approved')])
      return {
        dates: [...pending.items, ...approved.items].map((item) => String(item.createdAt)),
        waiting: pending.items.slice(0, 4),
        complete: pending.complete && approved.complete,
      }
    },
  })

/** Messages sent through forms since `since`, not counting spam, newest first. */
export const messageActivityQuery = (api: AdminApi, since: Date) =>
  queryOptions({
    queryKey: ['forms', 'dashboard', since.toISOString()],
    staleTime: 60_000,
    queryFn: async () => {
      const { items, complete } = await collect(
        (cursor) =>
          call(
            api.client.api.forms.submissions.$get({
              query: { limit: String(PAGE), ...(cursor ? { cursor } : {}) },
            }),
          ),
        DATED_READ,
        (item) => !isOnOrAfter(String(item.createdAt), since),
      )
      return {
        dates: items.map((item) => String(item.createdAt)),
        latest: items.slice(0, 4),
        complete,
      }
    },
  })

export interface StorageSummary {
  files: number
  bytes: number
  byKind: Record<MediaKind, { files: number; bytes: number }>
  complete: boolean
}

/** The library's files and the space they take, by kind. */
export const storageQuery = (api: AdminApi) =>
  queryOptions({
    queryKey: ['dashboard', 'storage'],
    staleTime: 60_000,
    queryFn: async (): Promise<StorageSummary> => {
      const { items, complete } = await collect(
        (cursor) =>
          call(
            api.client.api.media.$get({
              query: { limit: String(PAGE), ...(cursor ? { cursor } : {}) },
            }),
          ),
        MEDIA_READ,
      )
      const byKind: StorageSummary['byKind'] = {
        image: { files: 0, bytes: 0 },
        video: { files: 0, bytes: 0 },
        audio: { files: 0, bytes: 0 },
        document: { files: 0, bytes: 0 },
      }
      let bytes = 0
      for (const item of items) {
        const kind = byKind[mediaKindOf(item.mimeType)]
        kind.files += 1
        kind.bytes += item.size
        bytes += item.size
      }
      return { files: items.length, bytes, byKind, complete }
    },
  })

/** Everyone with an account, and how many joined in the last 30 days. */
export const peopleQuery = (api: AdminApi) =>
  queryOptions({
    queryKey: ['dashboard', 'people'],
    staleTime: 60_000,
    queryFn: async () => {
      const { items, complete } = await collect(
        (cursor) =>
          call(
            api.client.api.users.$get({
              query: { limit: String(PAGE), ...(cursor ? { cursor } : {}) },
            }),
          ),
        USERS_READ,
      )
      const monthAgo = new Date(Date.now() - 30 * 86_400_000)
      return {
        total: items.length,
        recent: items.filter((item) => isOnOrAfter(String(item.createdAt), monthAgo)).length,
        complete,
      }
    },
  })
