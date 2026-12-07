import { type CommonQueries, commonQueries } from '@funa-cms/db/common'
import {
  type Actor,
  type AstDoc,
  EDIT_LOCK_SECONDS,
  type EditLockInput,
  type PostDraftInput,
} from '@funa-cms/shared'
import { and, eq, lte } from 'drizzle-orm'
import { ApiError } from '../errors'
import type { Runtime } from '../runtime'
import { checkCode } from './posts'
import { editablePost } from './previews'

/**
 * Unpublished changes to a live page, and who is editing a page right now. Both are only for those who
 * can change the page. A draft is never shown to visitors: it only becomes the page when it's
 * published through the ordinary save, which keeps every check that save makes, such as who may add
 * code.
 */

export interface DraftView {
  contentAst: AstDoc
  title: string | null
  baseVersion: number
  updatedAt: Date
  updatedBy: { id: string; name: string } | null
}

export interface LockView {
  /** Whether the person asking holds it. */
  mine: boolean
  by: { id: string; name: string }
  expiresAt: Date
}

const nameOf = async (queries: CommonQueries, id: string | null) => {
  if (!id) return null
  const [row] = await queries.db
    .select({ id: queries.schema.users.id, name: queries.schema.users.name })
    .from(queries.schema.users)
    .where(eq(queries.schema.users.id, id))
  return row ?? null
}

export async function readDraft(
  runtime: Runtime,
  actor: Actor,
  postId: string,
): Promise<DraftView | null> {
  const queries = commonQueries(runtime.handle)
  await editablePost(queries, actor, postId)
  const { db, schema } = queries
  const [row] = await db
    .select()
    .from(schema.postDrafts)
    .where(eq(schema.postDrafts.postId, postId))
  if (!row) return null
  return {
    contentAst: row.contentAst,
    title: row.title,
    baseVersion: row.baseVersion,
    updatedAt: row.updatedAt,
    updatedBy: await nameOf(queries, row.updatedBy),
  }
}

/** Keeps the changes, replacing any kept before. A page that isn't live has no use for one. */
export async function saveDraft(
  runtime: Runtime,
  actor: Actor,
  postId: string,
  input: PostDraftInput,
): Promise<DraftView> {
  const queries = commonQueries(runtime.handle)
  const post = await editablePost(queries, actor, postId)
  if (post.status !== 'published' && post.status !== 'scheduled') {
    throw new ApiError(
      409,
      'not_live',
      'Only a page that is live keeps unpublished changes apart. Save this one as it is.',
    )
  }
  await requireLock(queries, actor, postId)
  const { db, schema } = queries
  // Publishing a draft is done by whoever presses the button, with their rights, so code is checked
  // as it goes in: against what the page holds, and what the draft already held.
  const [held] = await db
    .select({ contentAst: schema.postDrafts.contentAst })
    .from(schema.postDrafts)
    .where(eq(schema.postDrafts.postId, postId))
  const before: AstDoc = {
    type: 'doc',
    content: [...(post.contentAst?.content ?? []), ...(held?.contentAst.content ?? [])],
  }
  checkCode(
    actor,
    { meta: post.meta, contentAst: before },
    { meta: post.meta, contentAst: input.contentAst },
  )
  const now = new Date()
  const values = {
    postId,
    title: input.title ?? null,
    contentAst: input.contentAst,
    baseVersion: input.baseVersion,
    updatedBy: actor.id,
    updatedAt: now,
  }
  await db
    .insert(schema.postDrafts)
    .values(values)
    .onConflictDoUpdate({ target: schema.postDrafts.postId, set: values })
  return {
    contentAst: input.contentAst,
    title: values.title,
    baseVersion: input.baseVersion,
    updatedAt: now,
    updatedBy: await nameOf(queries, actor.id),
  }
}

export async function discardDraft(runtime: Runtime, actor: Actor, postId: string): Promise<void> {
  const queries = commonQueries(runtime.handle)
  await editablePost(queries, actor, postId)
  await queries.db
    .delete(queries.schema.postDrafts)
    .where(eq(queries.schema.postDrafts.postId, postId))
}

/** Someone else's live lock is a refusal to write; no lock, an expired one or one's own is not. */
async function requireLock(queries: CommonQueries, actor: Actor, postId: string): Promise<void> {
  const { db, schema } = queries
  const [lock] = await db.select().from(schema.editLocks).where(eq(schema.editLocks.postId, postId))
  if (lock && lock.userId !== actor.id && lock.expiresAt > new Date()) {
    throw new ApiError(423, 'locked', 'Someone else is editing this page right now.')
  }
}

const soon = () => new Date(Date.now() + EDIT_LOCK_SECONDS * 1000)

/**
 * Takes the page's lock, or renews it if it's already the caller's. Held by someone else and not
 * expired, it's refused with who has it, unless the caller asks to `take` it, which moves it to them.
 */
export async function acquireLock(
  runtime: Runtime,
  actor: Actor,
  postId: string,
  input: EditLockInput,
): Promise<LockView> {
  const queries = commonQueries(runtime.handle)
  await editablePost(queries, actor, postId)
  const { db, schema } = queries
  const now = new Date()
  const [lock] = await db.select().from(schema.editLocks).where(eq(schema.editLocks.postId, postId))
  if (lock && lock.userId !== actor.id && lock.expiresAt > now && !input.take) {
    const holder = (await nameOf(queries, lock.userId)) ?? { id: lock.userId, name: 'Someone' }
    throw new ApiError(423, 'locked', `${holder.name} is editing this page right now.`, {
      by: holder,
      expiresAt: lock.expiresAt.toISOString(),
    })
  }
  const expiresAt = soon()
  const keepsTime = lock && lock.userId === actor.id && lock.expiresAt > now
  const values = {
    postId,
    userId: actor.id,
    acquiredAt: keepsTime ? lock.acquiredAt : now,
    expiresAt,
  }
  await db
    .insert(schema.editLocks)
    .values(values)
    .onConflictDoUpdate({ target: schema.editLocks.postId, set: values })
  return {
    mine: true,
    by: { id: actor.id, name: (await nameOf(queries, actor.id))?.name ?? '' },
    expiresAt,
  }
}

/** Lets go of the page, if it's the caller's. Someone else's lock is left alone. */
export async function releaseLock(runtime: Runtime, actor: Actor, postId: string): Promise<void> {
  const queries = commonQueries(runtime.handle)
  const { db, schema } = queries
  await db
    .delete(schema.editLocks)
    .where(and(eq(schema.editLocks.postId, postId), eq(schema.editLocks.userId, actor.id)))
  // Locks long past their time are of no use to anyone, so they go whenever another is let go.
  await db
    .delete(schema.editLocks)
    .where(lte(schema.editLocks.expiresAt, new Date(Date.now() - 60_000)))
}

/** Who has the page, if anyone does. */
export async function readLock(
  runtime: Runtime,
  actor: Actor,
  postId: string,
): Promise<LockView | null> {
  const queries = commonQueries(runtime.handle)
  await editablePost(queries, actor, postId)
  const { db, schema } = queries
  const [lock] = await db.select().from(schema.editLocks).where(eq(schema.editLocks.postId, postId))
  if (!lock || lock.expiresAt <= new Date()) return null
  const holder = (await nameOf(queries, lock.userId)) ?? { id: lock.userId, name: 'Someone' }
  return { mine: lock.userId === actor.id, by: holder, expiresAt: lock.expiresAt }
}
