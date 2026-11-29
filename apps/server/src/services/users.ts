import type { User } from '@funa-cms/db'
import {
  atomicWrite,
  type CommonQueries,
  commonQueries,
  constraintViolation,
} from '@funa-cms/db/common'
import { type Actor, can, type Role, roleSchema } from '@funa-cms/shared'
import { and, count, desc, eq, lt, or, type SQL, sql } from 'drizzle-orm'
import { resetPasswordPage } from '../account-mail'
import { bumpTags, cacheTags, invalidate, postTags } from '../cache/tags'
import { ApiError } from '../errors'
import type { Runtime } from '../runtime'

const notFound = () => new ApiError(404, 'user_not_found', 'User not found')

const lastSuperAdmin = () =>
  new ApiError(
    409,
    'last_super_admin',
    'This is the only active super admin. Make someone else a super admin first.',
  )

/** Every field an admin screen needs, and nothing that could help someone take over an account. */
export function userSummary(user: User) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    emailVerified: user.emailVerified,
    image: user.image,
    role: user.role,
    banned: user.banned,
    banReason: user.banReason,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  }
}

async function findUser({ db, schema }: CommonQueries, id: string): Promise<User> {
  const [user] = await db.select().from(schema.users).where(eq(schema.users.id, id))
  if (!user) throw notFound()
  return user
}

/**
 * True when `userId` may stop being an active super admin: they aren't one, or another one remains.
 * Written as a condition inside the write itself, so two admins demoting each other at the same moment
 * can't both succeed and leave the site with none. SQLite and D1 run writes one at a time, so the second
 * sees the first. On Postgres, a narrow race remains, which is noted in the README.
 */
const mayStopBeingSuperAdmin = (userId: string): SQL => sql`exists (
  select 1 from "users" as "target" where "target"."id" = ${userId} and (
    "target"."role" <> 'super_admin' or "target"."banned" = true or exists (
      select 1 from "users" as "other"
      where "other"."role" = 'super_admin' and "other"."banned" = false and "other"."id" <> ${userId}
    )
  )
)`

/** Escapes LIKE wildcards, so a search for "a_b" doesn't match "axb". */
const likePrefix = (text: string) => `${text.toLowerCase().replace(/[\\%_]/g, '\\$&')}%`

export async function listUsers(
  runtime: Runtime,
  options: {
    role?: Role | undefined
    search?: string | undefined
    limit: number
    cursor?: string | undefined
  },
) {
  const { db, schema } = commonQueries(runtime.handle)
  const { users } = schema
  const pattern = options.search ? likePrefix(options.search) : undefined
  const rows = await db
    .select()
    .from(users)
    .where(
      and(
        options.role ? eq(users.role, options.role) : undefined,
        pattern
          ? or(
              sql`lower(${users.email}) like ${pattern} escape '\\'`,
              sql`lower(${users.name}) like ${pattern} escape '\\'`,
            )
          : undefined,
        // Ids are ULIDs, which sort by creation time, so they make a stable cursor on their own.
        options.cursor ? lt(users.id, options.cursor) : undefined,
      ),
    )
    .orderBy(desc(users.id))
    .limit(options.limit + 1)
  const items = rows.slice(0, options.limit)
  return {
    items: items.map(userSummary),
    nextCursor: rows.length > options.limit ? (items.at(-1)?.id ?? null) : null,
  }
}

export async function getUser(runtime: Runtime, id: string) {
  return userSummary(await findUser(commonQueries(runtime.handle), id))
}

const noEmail = () =>
  new ApiError(
    409,
    'email_not_set_up',
    'This server can’t send email (MAIL_PROVIDER), so set a password for them instead.',
  )

/**
 * Emails someone a link to choose a password: an invitation if they have none yet, such as people
 * invited or brought in by an import, otherwise a reset. Needs the server to be able to send email.
 */
export async function sendPasswordLinkTo(runtime: Runtime, id: string): Promise<void> {
  if (!runtime.config.mail) throw noEmail()
  const user = await findUser(commonQueries(runtime.handle), id)
  if (user.banned) {
    throw new ApiError(409, 'user_banned', 'This account is banned, so it can’t be given a way in.')
  }
  await runtime.auth.api.requestPasswordReset({
    body: { email: user.email, redirectTo: resetPasswordPage(runtime.config) },
  })
}

/**
 * Adds an account. Given a password, it's ready to use; without one, the person is emailed an
 * invitation to choose their own. Either way the address counts as confirmed: an admin vouched for it.
 */
export async function createUser(
  runtime: Runtime,
  input: { name: string; email: string; password?: string | undefined; role: Role },
) {
  if (input.password === undefined && !runtime.config.mail) throw noEmail()
  const { db, schema } = commonQueries(runtime.handle)
  const email = input.email.toLowerCase()
  const [existing] = await db
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(eq(schema.users.email, email))
  const taken = () => new ApiError(409, 'email_taken', 'An account with this email already exists')
  if (existing) throw taken()
  try {
    // With no headers, Better-Auth treats this as a trusted server call. It hashes the password and
    // creates the sign-in account alongside the user.
    const { user } = await runtime.auth.api.createUser({
      body: {
        name: input.name,
        email,
        ...(input.password === undefined ? {} : { password: input.password }),
        role: input.role as never,
        data: { emailVerified: true },
      },
    })
    if (input.password === undefined) await sendPasswordLinkTo(runtime, user.id)
    return getUser(runtime, user.id)
  } catch (error) {
    // Two requests for the same address at once: the database's unique email catches the second.
    const code = (error as { body?: { code?: string } }).body?.code ?? ''
    if (code.includes('ALREADY_EXISTS')) throw taken()
    throw error
  }
}

export async function updateUser(
  runtime: Runtime,
  actor: Actor,
  id: string,
  input: {
    name?: string | undefined
    role?: Role | undefined
    banned?: boolean | undefined
    banReason?: string | null | undefined
  },
) {
  const queries = commonQueries(runtime.handle)
  const target = await findUser(queries, id)
  if (input.banned === true && id === actor.id) {
    throw new ApiError(409, 'cannot_ban_self', 'You cannot ban yourself')
  }

  const changes = {
    ...(input.name === undefined ? {} : { name: input.name }),
    ...(input.role === undefined ? {} : { role: input.role }),
    ...(input.banned === undefined
      ? {}
      : {
          banned: input.banned,
          banExpires: null,
          banReason: input.banned ? (input.banReason ?? null) : null,
        }),
    ...(input.banReason !== undefined && input.banned === undefined
      ? { banReason: input.banReason }
      : {}),
  }
  if (Object.keys(changes).length === 0) return userSummary(target)

  const removesSuperAdmin =
    target.role === 'super_admin' &&
    ((input.role !== undefined && input.role !== 'super_admin') || input.banned === true)

  const { schema } = queries
  const { users, sessions } = schema
  const results = await atomicWrite(runtime.handle, (db) => [
    db
      .update(users)
      .set(changes)
      .where(and(eq(users.id, id), removesSuperAdmin ? mayStopBeingSuperAdmin(id) : undefined))
      .returning({ id: users.id }),
    // A ban ends every session at once, rather than when they next expire. The condition makes this a
    // no-op if the update above was refused, because a batch can't branch on an earlier result.
    ...(input.banned === true
      ? [
          db
            .delete(sessions)
            .where(
              and(
                eq(sessions.userId, id),
                sql`exists (select 1 from "users" where "users"."id" = ${id} and "users"."banned" = true)`,
              ),
            ),
        ]
      : []),
    // Their author page shows the name. Harmless if the update above was refused.
    bumpTags(db, schema, [cacheTags.user(id), cacheTags.postLists]),
  ])
  if ((results[0] as unknown[]).length === 0) throw lastSuperAdmin()
  return getUser(runtime, id)
}

/** Without an email service, this is how someone who forgot their password gets back in. */
export async function resetPassword(runtime: Runtime, id: string, password: string) {
  const queries = commonQueries(runtime.handle)
  await findUser(queries, id)
  const context = await runtime.auth.$context
  const hash = await context.password.hash(password)

  const { db, schema } = queries
  const [credential] = await db
    .select({ id: schema.accounts.id })
    .from(schema.accounts)
    .where(and(eq(schema.accounts.userId, id), eq(schema.accounts.providerId, 'credential')))
  if (credential) {
    await db
      .update(schema.accounts)
      .set({ password: hash })
      .where(eq(schema.accounts.id, credential.id))
  } else {
    // An account that signed up through another provider gets a password sign-in added.
    await db
      .insert(schema.accounts)
      .values({ userId: id, providerId: 'credential', accountId: id, password: hash })
  }
  // Anyone holding the old password's sessions is signed out, which is usually why it was reset.
  await db.delete(schema.sessions).where(eq(schema.sessions.userId, id))
}

/**
 * Deletes a user. Their posts must go to someone else first, because a post with no author would break
 * permissions and bylines. Comments keep their byline, and uploads and revisions just lose the link.
 */
export async function deleteUser(
  runtime: Runtime,
  actor: Actor,
  id: string,
  reassignTo: string | undefined,
) {
  if (id === actor.id) {
    throw new ApiError(409, 'cannot_delete_self', 'You cannot delete your own account here')
  }
  const queries = commonQueries(runtime.handle)
  await findUser(queries, id)
  const { db, schema } = queries
  const { users, posts } = schema

  const [owned] = await db.select({ total: count() }).from(posts).where(eq(posts.authorId, id))
  const postCount = owned?.total ?? 0
  const ownsPosts = (total: number) =>
    new ApiError(
      409,
      'user_owns_posts',
      'This user still has posts. Choose someone to give them to.',
      { posts: total },
    )
  if (postCount > 0 && !reassignTo) throw ownsPosts(postCount)

  if (reassignTo) {
    if (reassignTo === id) throw new ApiError(400, 'invalid_reassign', 'Choose a different user')
    const [heir] = await db.select().from(users).where(eq(users.id, reassignTo))
    const role = roleSchema.safeParse(heir?.role)
    if (!heir || heir.banned || !role.success || !can(role.data, 'post.create')) {
      throw new ApiError(
        400,
        'invalid_reassign',
        'Posts can only go to an active user who can write',
      )
    }
  }

  let results: unknown[]
  // Where the delete sits in the batch. Read by position, so it's named rather than assumed to be last.
  const deleteIndex = reassignTo ? 1 : 0
  try {
    results = await atomicWrite(runtime.handle, (tx) => [
      ...(reassignTo
        ? [
            tx
              .update(posts)
              .set({ authorId: reassignTo })
              .where(and(eq(posts.authorId, id), mayStopBeingSuperAdmin(id))),
          ]
        : []),
      tx
        .delete(users)
        .where(and(eq(users.id, id), mayStopBeingSuperAdmin(id)))
        .returning({ id: users.id }),
      // Their posts now name someone else, and there's no telling which are cached, so every post goes.
      bumpTags(
        tx,
        schema,
        postCount > 0
          ? [cacheTags.user(id), cacheTags.allPosts, cacheTags.postLists]
          : [cacheTags.user(id)],
      ),
    ])
  } catch (error) {
    // The user wrote a post between the count and the delete, so the delete was refused and undone.
    // Anything else, such as a lost connection, is reported as what it is.
    if (constraintViolation(error)?.kind === 'foreign_key') throw ownsPosts(postCount + 1)
    throw error
  }
  if ((results[deleteIndex] as unknown[]).length === 0) throw lastSuperAdmin()
}

export async function reassignPost(runtime: Runtime, postId: string, authorId: string) {
  const { db, schema } = commonQueries(runtime.handle)
  const [author] = await db.select().from(schema.users).where(eq(schema.users.id, authorId))
  const role = roleSchema.safeParse(author?.role)
  if (!author || author.banned || !role.success || !can(role.data, 'post.create')) {
    throw new ApiError(
      400,
      'invalid_author',
      'Posts can only belong to an active user who can write',
    )
  }
  const updated = await db
    .update(schema.posts)
    .set({ authorId })
    .where(eq(schema.posts.id, postId))
    .returning({
      id: schema.posts.id,
      type: schema.posts.type,
      slug: schema.posts.slug,
      status: schema.posts.status,
    })
  const [post] = updated
  if (!post) throw new ApiError(404, 'post_not_found', 'Post not found')
  if (post.status === 'published') await invalidate(runtime.handle, postTags(post))
}

/**
 * A byline for themes. Only people with at least one published post have one, so this can't be used to
 * list a site's accounts, and it never includes an email address.
 */
export async function getAuthor(runtime: Runtime, id: string) {
  const { db, schema } = commonQueries(runtime.handle)
  const [author] = await db
    .select({ id: schema.users.id, name: schema.users.name, image: schema.users.image })
    .from(schema.users)
    .where(
      and(
        eq(schema.users.id, id),
        sql`exists (select 1 from "posts" where "posts"."author_id" = ${id} and "posts"."status" = 'published')`,
      ),
    )
  if (!author) throw new ApiError(404, 'author_not_found', 'Author not found')
  return author
}
