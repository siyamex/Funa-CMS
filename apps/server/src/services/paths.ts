import type { Post } from '@funa-cms/db'
import { type CommonQueries, commonQueries } from '@funa-cms/db/common'
import { postPath } from '@funa-cms/shared'
import { inArray } from 'drizzle-orm'
import type { Runtime } from '../runtime'
import { readReading } from './reading'
import { inSlices } from './slices'

/** Nested types can't be deeper than this, so a loop in bad data can't hang a request. */
const MAX_ANCESTORS = 64

const hierarchicalTypes = (runtime: Runtime) =>
  new Set(
    runtime.content
      .listPostTypes()
      .filter((type) => type.hierarchical)
      .map((type) => type.slug),
  )

/**
 * Addresses for many posts at once. Nested types need their ancestors' slugs, loaded level by level.
 * A type without public pages has none, and the page chosen as the home page is at `/`.
 */
export async function pathsFor(
  runtime: Runtime,
  queries: CommonQueries,
  posts: readonly Pick<Post, 'id' | 'type' | 'slug' | 'publishedAt' | 'parentId'>[],
): Promise<Map<string, string | null>> {
  const { db, schema } = queries
  const nested = hierarchicalTypes(runtime)
  const hidden = new Set(
    runtime.content
      .listPostTypes()
      .filter((type) => !type.public)
      .map((type) => type.slug),
  )
  const homePage = posts.some((post) => post.type === 'page')
    ? (await readReading(queries)).homePage
    : null
  const known = new Map<string, { slug: string; parentId: string | null }>()
  for (const post of posts) known.set(post.id, { slug: post.slug, parentId: post.parentId })

  let missing = [
    ...new Set(posts.filter((post) => nested.has(post.type)).map((post) => post.parentId)),
  ].filter((id): id is string => id !== null && !known.has(id))
  for (let depth = 0; missing.length > 0 && depth < MAX_ANCESTORS; depth += 1) {
    const rows = await inSlices(missing, (slice) =>
      db
        .select({ id: schema.posts.id, slug: schema.posts.slug, parentId: schema.posts.parentId })
        .from(schema.posts)
        .where(inArray(schema.posts.id, slice)),
    )
    for (const row of rows) known.set(row.id, { slug: row.slug, parentId: row.parentId })
    missing = [...new Set(rows.map((row) => row.parentId))].filter(
      (id): id is string => id !== null && !known.has(id),
    )
  }

  const paths = new Map<string, string | null>()
  for (const post of posts) {
    if (hidden.has(post.type)) {
      paths.set(post.id, null)
      continue
    }
    if (post.type === 'page' && post.id === homePage) {
      paths.set(post.id, '/')
      continue
    }
    const ancestors: string[] = []
    let parentId = post.parentId
    for (let depth = 0; parentId && depth < MAX_ANCESTORS; depth += 1) {
      const parent = known.get(parentId)
      if (!parent) break
      ancestors.unshift(parent.slug)
      parentId = parent.parentId
    }
    paths.set(post.id, postPath(post, { hierarchical: nested.has(post.type), ancestors }))
  }
  return paths
}

type Pathable = Pick<Post, 'id' | 'type' | 'slug' | 'publishedAt' | 'parentId'>

/**
 * Posts with `path`: the address each has, or will have once published. Null for a post that has no
 * address yet, such as a draft blog post, whose address includes the month it's published in.
 */
export async function withPaths<T extends Pathable>(
  runtime: Runtime,
  posts: readonly T[],
): Promise<(T & { path: string | null })[]> {
  const paths = await pathsFor(runtime, commonQueries(runtime.handle), posts)
  return posts.map((post) => ({ ...post, path: paths.get(post.id) ?? null }))
}

export async function withPath<T extends Pathable>(
  runtime: Runtime,
  post: T,
): Promise<T & { path: string | null }> {
  const [result] = await withPaths(runtime, [post])
  return result as T & { path: string | null }
}
