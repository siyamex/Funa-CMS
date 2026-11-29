import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { type AstDoc, autoloadSettingsKeys, newId, settingsDefaults } from '@funa-cms/shared'
import { and, desc, eq } from 'drizzle-orm'
import type { SqliteDatabase } from '../src/adapters/types'
import { atomicWrite, constraintViolation } from '../src/common'
import { migrateDatabase } from '../src/migrate'
import type * as schemaNs from '../src/schema/sqlite'
import { seedDatabase } from '../src/seed'
import { type Engine, engineNames, startEngine } from './engines'

const ast: AstDoc = {
  type: 'doc',
  content: [
    {
      type: 'paragraph',
      attrs: { dir: 'rtl' },
      content: [{ type: 'text', text: 'مرحبا "quoted" \\ বাংলা 🚀', marks: [{ type: 'bold' }] }],
    },
  ],
}

describe.each(engineNames)('%s', (name) => {
  let engine: Engine
  // The same behavior is asserted on every engine. Both query builders share this API at runtime,
  // and the parity test proves the row types match, so the SQLite type stands in for both here.
  let db: SqliteDatabase
  let s: typeof schemaNs

  /** Asserts the write fails, tolerating drivers that wrap the database error in a query error. */
  const rejects = async (write: () => PromiseLike<unknown>) => {
    let failed = false
    try {
      await write()
    } catch {
      failed = true
    }
    expect(failed).toBe(true)
  }

  const makeUser = async (overrides: Partial<typeof schemaNs.users.$inferInsert> = {}) => {
    const [user] = await db
      .insert(s.users)
      .values({ name: 'A', email: `${newId().toLowerCase()}@example.com`, ...overrides })
      .returning()
    if (!user) throw new Error('user not created')
    return user
  }

  const makePost = async (
    authorId: string,
    overrides: Partial<typeof schemaNs.posts.$inferInsert> = {},
  ) => {
    const [post] = await db
      .insert(s.posts)
      .values({ authorId, slug: newId().toLowerCase(), ...overrides })
      .returning()
    if (!post) throw new Error('post not created')
    return post
  }

  const makeMedia = async (uploadedBy: string | null = null) => {
    const key = newId()
    const [item] = await db
      .insert(s.media)
      .values({
        filename: 'a.png',
        mimeType: 'image/png',
        size: 1,
        url: `/uploads/${key}.png`,
        storageProvider: 'local',
        storageKey: key,
        uploadedBy,
      })
      .returning()
    if (!item) throw new Error('media not created')
    return item
  }

  const makeRevision = async (
    postId: string,
    overrides: Partial<typeof schemaNs.revisions.$inferInsert> = {},
  ) => {
    const [revision] = await db
      .insert(s.revisions)
      .values({ postId, version: 1, kind: 'snapshot', title: 't', contentAst: ast, ...overrides })
      .returning()
    if (!revision) throw new Error('revision not created')
    return revision
  }

  beforeAll(async () => {
    engine = await startEngine(name)
    db = engine.handle.db as unknown as SqliteDatabase
    s = engine.handle.schema as unknown as typeof schemaNs
  }, 60_000)

  afterAll(async () => {
    await engine.stop()
  })

  describe('migrations and seed', () => {
    test('re-running migrations is a no-op', async () => {
      await migrateDatabase(engine.handle)
      expect(await db.select().from(s.users)).toBeInstanceOf(Array)
    })

    test('seed is idempotent and never overwrites a changed setting', async () => {
      await seedDatabase(engine.handle)
      const custom = { slug: 'custom-theme', options: {} }
      await db.update(s.settings).set({ value: custom }).where(eq(s.settings.key, 'theme.active'))

      await seedDatabase(engine.handle)

      const [theme] = await db.select().from(s.settings).where(eq(s.settings.key, 'theme.active'))
      expect(theme?.value).toEqual(custom)
      expect(theme?.autoload).toBe(true)
      const stored = await db.select().from(s.settings)
      // Every default is stored once, but only the small ones are loaded on each request.
      expect(stored.length).toBe(Object.keys(settingsDefaults).length)
      expect(
        stored
          .filter((row) => row.autoload)
          .map((row) => row.key)
          .sort(),
      ).toEqual([...autoloadSettingsKeys].sort())
      expect((await db.select().from(s.taxonomies)).map((t) => t.slug).sort()).toEqual([
        'category',
        'tag',
      ])
      expect((await db.select().from(s.terms)).map((t) => t.slug)).toEqual(['uncategorized'])
    })
  })

  describe('defaults and round trips', () => {
    test('a minimal post gets defaults from both the ORM and the database', async () => {
      const user = await makeUser()
      const before = Date.now()
      const post = await makePost(user.id)

      expect(post.id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/)
      expect(post.status).toBe('draft')
      expect(post.type).toBe('post')
      expect(post.version).toBe(1)
      expect(post.meta).toEqual({})
      expect(post.contentAst).toEqual({ type: 'doc', content: [] })
      expect(post.publishedAt).toBeNull()
      expect(post.createdAt).toBeInstanceOf(Date)
      expect(Math.abs(post.createdAt.getTime() - before)).toBeLessThan(60_000)
    })

    test('users default to the least privileged role', async () => {
      const user = await makeUser()
      expect(user.role).toBe('subscriber')
      expect(user.banned).toBe(false)
      expect(user.emailVerified).toBe(false)
    })

    test('JSON and Unicode survive a round trip as structured values', async () => {
      const user = await makeUser()
      const meta = { seo: { noIndex: true }, nested: { list: [1, 'two', null] } }
      const { id } = await makePost(user.id, { contentAst: ast, meta })
      const [post] = await db.select().from(s.posts).where(eq(s.posts.id, id))
      expect(post?.contentAst).toEqual(ast)
      expect(post?.meta).toEqual(meta)
    })

    test('timestamps keep millisecond precision, so keyset cursors match exactly', async () => {
      const user = await makeUser()
      const at = new Date('2026-03-04T05:06:07.891Z')
      const { id } = await makePost(user.id, { status: 'published', publishedAt: at })
      const [hit] = await db
        .select({ publishedAt: s.posts.publishedAt })
        .from(s.posts)
        .where(and(eq(s.posts.id, id), eq(s.posts.publishedAt, at)))
      expect(hit?.publishedAt?.getTime()).toBe(at.getTime())
    })

    test('file sizes above 2^31 are stored exactly', async () => {
      const big = 5_000_000_000
      const item = await makeMedia()
      await db.update(s.media).set({ size: big }).where(eq(s.media.id, item.id))
      const [row] = await db.select().from(s.media).where(eq(s.media.id, item.id))
      expect(row?.size).toBe(big)
    })

    test('updating bumps updatedAt', async () => {
      const user = await makeUser()
      const post = await makePost(user.id, { updatedAt: new Date('2020-01-01T00:00:00Z') })
      const [updated] = await db
        .update(s.posts)
        .set({ title: 'new' })
        .where(eq(s.posts.id, post.id))
        .returning()
      expect(updated?.updatedAt.getTime()).toBeGreaterThan(post.updatedAt.getTime())
    })
  })

  describe('CHECK constraints', () => {
    test('rejects an unknown status, role, direction or storage provider', async () => {
      const user = await makeUser()
      const bad = 'nope' as never
      await rejects(() => makePost(user.id, { status: bad }))
      await rejects(() => makePost(user.id, { direction: bad }))
      await rejects(() => makeUser({ role: bad }))
      await rejects(() =>
        db.insert(s.media).values({
          filename: 'a',
          mimeType: 'a/b',
          size: 1,
          url: '/a',
          storageProvider: bad,
          storageKey: newId(),
        }),
      )
    })

    test.each(['published', 'scheduled'] as const)('%s posts need publishedAt', async (status) => {
      const user = await makeUser()
      await rejects(() => makePost(user.id, { status }))
      const post = await makePost(user.id, { status, publishedAt: new Date() })
      await rejects(() =>
        db.update(s.posts).set({ publishedAt: null }).where(eq(s.posts.id, post.id)),
      )
    })

    test('allows a null direction, and drafts or archives without publishedAt', async () => {
      const user = await makeUser()
      expect((await makePost(user.id, { direction: null })).direction).toBeNull()
      expect((await makePost(user.id, { status: 'archived' })).status).toBe('archived')
      expect((await makePost(user.id, { direction: 'rtl' })).direction).toBe('rtl')
    })

    test('a post or term cannot be its own parent', async () => {
      const user = await makeUser()
      const post = await makePost(user.id)
      await rejects(() =>
        db.update(s.posts).set({ parentId: post.id }).where(eq(s.posts.id, post.id)),
      )
      const [taxonomy] = await db.select().from(s.taxonomies).limit(1)
      const [term] = await db
        .insert(s.terms)
        .values({ taxonomyId: taxonomy?.id ?? '', slug: newId().toLowerCase(), name: 'n' })
        .returning()
      await rejects(() =>
        db
          .update(s.terms)
          .set({ parentId: term?.id ?? null })
          .where(eq(s.terms.id, term?.id ?? '')),
      )
    })

    test('a revision holds exactly one of a snapshot or a patch', async () => {
      const user = await makeUser()
      const { id } = await makePost(user.id)
      const patch = [{ op: 'add' as const, path: '/content/0', value: 1 }]
      await rejects(() => makeRevision(id, { kind: 'snapshot', contentAst: null }))
      await rejects(() => makeRevision(id, { kind: 'snapshot', contentPatch: patch }))
      await rejects(() => makeRevision(id, { kind: 'diff', contentAst: ast, contentPatch: patch }))
      await rejects(() => makeRevision(id, { kind: 'diff', contentAst: null }))
      const diff = await makeRevision(id, { kind: 'diff', contentAst: null, contentPatch: patch })
      expect(diff.contentPatch).toEqual(patch)
    })
  })

  describe('uniqueness', () => {
    test('root slugs are unique per type, even though parent_id is NULL', async () => {
      const user = await makeUser()
      await makePost(user.id, { slug: 'about' })
      await rejects(() => makePost(user.id, { slug: 'about' }))
      expect((await makePost(user.id, { slug: 'about', type: 'page' })).type).toBe('page')
    })

    test('nested pages may reuse a slug under different parents, but not the same one', async () => {
      const user = await makeUser()
      const a = await makePost(user.id, { type: 'page', slug: 'parent-a' })
      const b = await makePost(user.id, { type: 'page', slug: 'parent-b' })
      await makePost(user.id, { type: 'page', slug: 'team', parentId: a.id })
      await makePost(user.id, { type: 'page', slug: 'team', parentId: b.id })
      await makePost(user.id, { type: 'page', slug: 'team' })
      await rejects(() => makePost(user.id, { type: 'page', slug: 'team', parentId: a.id }))
    })

    test('emails, revision versions, term slugs and storage objects are unique', async () => {
      const user = await makeUser()
      await rejects(() => makeUser({ email: user.email }))

      const { id } = await makePost(user.id)
      await makeRevision(id)
      await rejects(() => makeRevision(id))

      const [taxonomy] = await db.select().from(s.taxonomies).limit(1)
      const term = { taxonomyId: taxonomy?.id ?? '', slug: 'dup', name: 'n' }
      await db.insert(s.terms).values(term)
      await rejects(() => db.insert(s.terms).values(term))

      const item = await makeMedia()
      await rejects(() =>
        db.insert(s.media).values({
          filename: 'b',
          mimeType: 'a/b',
          size: 1,
          url: '/b',
          storageProvider: item.storageProvider,
          storageKey: item.storageKey,
        }),
      )
    })
  })

  describe('foreign keys', () => {
    test('a user who still owns posts cannot be deleted', async () => {
      const user = await makeUser()
      await makePost(user.id)
      await rejects(() => db.delete(s.users).where(eq(s.users.id, user.id)))
    })

    test('references to missing rows are rejected', async () => {
      await rejects(() => makePost('missing-user'))
    })

    test('deleting a post cascades to revisions and term links, and orphans its children', async () => {
      const user = await makeUser()
      const parent = await makePost(user.id)
      const child = await makePost(user.id, { parentId: parent.id })
      await makeRevision(parent.id)
      const [taxonomy] = await db.select().from(s.taxonomies).limit(1)
      const [term] = await db
        .insert(s.terms)
        .values({ taxonomyId: taxonomy?.id ?? '', slug: newId().toLowerCase(), name: 'n' })
        .returning()
      await db.insert(s.termRelationships).values({ postId: parent.id, termId: term?.id ?? '' })

      await db.delete(s.posts).where(eq(s.posts.id, parent.id))

      expect(await db.select().from(s.revisions).where(eq(s.revisions.postId, parent.id))).toEqual(
        [],
      )
      expect(
        await db
          .select()
          .from(s.termRelationships)
          .where(eq(s.termRelationships.postId, parent.id)),
      ).toEqual([])
      const [orphan] = await db.select().from(s.posts).where(eq(s.posts.id, child.id))
      expect(orphan?.parentId).toBeNull()
    })

    test('deleting media clears the featured image but keeps the post', async () => {
      const user = await makeUser()
      const item = await makeMedia(user.id)
      const post = await makePost(user.id, { featuredImageId: item.id })
      await db.delete(s.media).where(eq(s.media.id, item.id))
      const [row] = await db.select().from(s.posts).where(eq(s.posts.id, post.id))
      expect(row?.featuredImageId).toBeNull()
    })

    test('deleting a user removes sessions and accounts, and keeps their uploads', async () => {
      const user = await makeUser()
      const item = await makeMedia(user.id)
      await db.insert(s.sessions).values({
        userId: user.id,
        token: newId(),
        expiresAt: new Date(Date.now() + 1000),
      })
      await db.insert(s.accounts).values({
        userId: user.id,
        providerId: 'credential',
        accountId: user.id,
      })

      await db.delete(s.users).where(eq(s.users.id, user.id))

      expect(await db.select().from(s.sessions).where(eq(s.sessions.userId, user.id))).toEqual([])
      expect(await db.select().from(s.accounts).where(eq(s.accounts.userId, user.id))).toEqual([])
      const [kept] = await db.select().from(s.media).where(eq(s.media.id, item.id))
      expect(kept?.uploadedBy).toBeNull()
    })
  })

  describe('revision immutability', () => {
    test('content and history fields cannot be changed', async () => {
      const user = await makeUser()
      const post = await makePost(user.id)
      const revision = await makeRevision(post.id, { authorId: user.id })
      const where = eq(s.revisions.id, revision.id)
      await rejects(() => db.update(s.revisions).set({ title: 'tampered' }).where(where))
      await rejects(() => db.update(s.revisions).set({ version: 99 }).where(where))
      await rejects(() => db.update(s.revisions).set({ contentAst: ast }).where(where))
      await rejects(() =>
        db
          .update(s.revisions)
          .set({ createdAt: new Date(0) })
          .where(where),
      )
      const other = await makeUser()
      await rejects(() => db.update(s.revisions).set({ authorId: other.id }).where(where))

      const [row] = await db.select().from(s.revisions).where(where)
      expect(row?.title).toBe('t')
      expect(row?.authorId).toBe(user.id)
    })

    test('deleting the author still works and nulls the attribution', async () => {
      const editor = await makeUser()
      const owner = await makeUser()
      const post = await makePost(owner.id)
      const revision = await makeRevision(post.id, { authorId: editor.id })

      await db.delete(s.users).where(eq(s.users.id, editor.id))

      const [row] = await db.select().from(s.revisions).where(eq(s.revisions.id, revision.id))
      expect(row?.authorId).toBeNull()
      expect(row?.title).toBe('t')
    })

    test('old revisions can be pruned', async () => {
      const user = await makeUser()
      const post = await makePost(user.id)
      const revision = await makeRevision(post.id)
      await db.delete(s.revisions).where(eq(s.revisions.id, revision.id))
      expect(await db.select().from(s.revisions).where(eq(s.revisions.id, revision.id))).toEqual([])
    })
  })

  describe('atomicWrite', () => {
    test('commits every statement, and returns their results in order', async () => {
      const user = await makeUser()
      const slug = newId().toLowerCase()
      const id = newId()
      const results = await atomicWrite(engine.handle, (tx) => [
        tx.insert(s.posts).values({ id, authorId: user.id, slug }).returning(),
        tx.insert(s.revisions).values({
          postId: id,
          version: 1,
          kind: 'snapshot',
          title: 't',
          contentAst: ast,
        }),
      ])
      expect((results[0] as { slug: string }[])[0]?.slug).toBe(slug)
      expect((await db.select().from(s.revisions).where(eq(s.revisions.postId, id))).length).toBe(1)
    })

    test('a failing statement undoes the ones before it', async () => {
      const user = await makeUser()
      const slug = newId().toLowerCase()
      await rejects(() =>
        atomicWrite(engine.handle, (tx) => [
          tx.insert(s.posts).values({ authorId: user.id, slug }),
          tx.insert(s.posts).values({ authorId: 'missing-user', slug: newId().toLowerCase() }),
        ]),
      )
      expect(await db.select().from(s.posts).where(eq(s.posts.slug, slug))).toEqual([])
    })

    test('the database is still usable after a failure', async () => {
      const user = await makeUser()
      await rejects(() =>
        atomicWrite(engine.handle, (tx) => [
          tx.insert(s.posts).values({ authorId: 'nope', slug: 'x' }),
        ]),
      )
      expect((await makePost(user.id)).authorId).toBe(user.id)
    })
  })

  describe('constraintViolation', () => {
    const failure = async (write: () => PromiseLike<unknown>) => {
      try {
        await write()
      } catch (error) {
        return error
      }
      throw new Error('Expected the write to fail')
    }

    test('recognizes a duplicate slug, and names it', async () => {
      const user = await makeUser()
      const slug = newId().toLowerCase()
      await makePost(user.id, { slug })
      const violation = constraintViolation(await failure(() => makePost(user.id, { slug })))
      expect(violation?.kind).toBe('unique')
      expect(violation?.target).toContain('slug')
    })

    test('recognizes a duplicate revision, and names it', async () => {
      const user = await makeUser()
      const { id } = await makePost(user.id)
      await makeRevision(id)
      const violation = constraintViolation(await failure(() => makeRevision(id)))
      expect(violation?.kind).toBe('unique')
      expect(violation?.target).toContain('revisions')
    })

    test('works on failures inside atomicWrite too', async () => {
      const user = await makeUser()
      const slug = newId().toLowerCase()
      await makePost(user.id, { slug })
      const error = await failure(() =>
        atomicWrite(engine.handle, (tx) => [
          tx.insert(s.posts).values({ authorId: user.id, slug }),
        ]),
      )
      expect(constraintViolation(error)?.kind).toBe('unique')
    })

    test('recognizes a missing reference and a failed check', async () => {
      const user = await makeUser()
      expect(constraintViolation(await failure(() => makePost('missing')))?.kind).toBe(
        'foreign_key',
      )
      expect(
        constraintViolation(await failure(() => makePost(user.id, { status: 'published' })))?.kind,
      ).toBe('check')
    })

    test('is not fooled by user text that looks like an error', async () => {
      const text = 'UNIQUE constraint failed: posts.slug'
      expect(constraintViolation(new Error('Connection lost'))).toBeNull()
      const wrapped = new Error(`Failed query: insert params: ${text}`, {
        cause: new Error('Connection lost'),
      })
      expect(constraintViolation(wrapped)).toBeNull()
    })
  })

  describe('comments', () => {
    const makeComment = async (
      postId: string,
      overrides: Partial<typeof schemaNs.comments.$inferInsert> = {},
    ) => {
      const [comment] = await db
        .insert(s.comments)
        .values({ postId, authorName: 'Guest', content: 'Hello', ...overrides })
        .returning()
      if (!comment) throw new Error('comment not created')
      return comment
    }

    test('start out awaiting moderation, and reject unknown statuses', async () => {
      const user = await makeUser()
      const { id } = await makePost(user.id)
      expect((await makeComment(id)).status).toBe('pending')
      await rejects(() => makeComment(id, { status: 'nope' as never }))
    })

    test('keep their byline when the account is deleted', async () => {
      const owner = await makeUser()
      const commenter = await makeUser()
      const { id } = await makePost(owner.id)
      const comment = await makeComment(id, { authorId: commenter.id, authorName: 'Ada' })

      await db.delete(s.users).where(eq(s.users.id, commenter.id))

      const [row] = await db.select().from(s.comments).where(eq(s.comments.id, comment.id))
      expect(row?.authorId).toBeNull()
      expect(row?.authorName).toBe('Ada')
    })

    test('are removed with their post, and replies survive a deleted parent', async () => {
      const user = await makeUser()
      const { id } = await makePost(user.id)
      const parent = await makeComment(id)
      const reply = await makeComment(id, { parentId: parent.id })
      await rejects(() =>
        db.update(s.comments).set({ parentId: parent.id }).where(eq(s.comments.id, parent.id)),
      )

      await db.delete(s.comments).where(eq(s.comments.id, parent.id))
      const [kept] = await db.select().from(s.comments).where(eq(s.comments.id, reply.id))
      expect(kept?.parentId).toBeNull()

      await db.delete(s.posts).where(eq(s.posts.id, id))
      expect(await db.select().from(s.comments).where(eq(s.comments.postId, id))).toEqual([])
    })

    test('load with their post, author and thread', async () => {
      const user = await makeUser({ name: 'Author' })
      const { id } = await makePost(user.id)
      const parent = await makeComment(id, { authorId: user.id })
      const reply = await makeComment(id, { parentId: parent.id })

      const found = await db.query.posts.findFirst({
        where: eq(s.posts.id, id),
        with: { comments: { with: { author: true, replies: true } } },
      })
      const top = found?.comments.find((comment) => comment.id === parent.id)
      expect(top?.author?.name).toBe('Author')
      expect(top?.replies.map((r) => r.id)).toEqual([reply.id])
    })
  })

  describe('relations', () => {
    test('a post loads its whole graph through the relational API', async () => {
      const user = await makeUser({ name: 'Author' })
      const image = await makeMedia(user.id)
      const parent = await makePost(user.id, { type: 'page', slug: newId().toLowerCase() })
      const post = await makePost(user.id, { featuredImageId: image.id, parentId: parent.id })
      const child = await makePost(user.id, { parentId: post.id })
      await makeRevision(post.id, { authorId: user.id })
      const [taxonomy] = await db.select().from(s.taxonomies).where(eq(s.taxonomies.slug, 'tag'))
      const [term] = await db
        .insert(s.terms)
        .values({ taxonomyId: taxonomy?.id ?? '', slug: newId().toLowerCase(), name: 'News' })
        .returning()
      await db.insert(s.termRelationships).values({ postId: post.id, termId: term?.id ?? '' })

      const found = await db.query.posts.findFirst({
        where: eq(s.posts.id, post.id),
        with: {
          author: true,
          featuredImage: true,
          parent: true,
          children: true,
          revisions: { with: { author: true } },
          termRelationships: { with: { term: { with: { taxonomy: true } } } },
        },
      })

      expect(found?.author.name).toBe('Author')
      expect(found?.featuredImage?.id).toBe(image.id)
      expect(found?.parent?.id).toBe(parent.id)
      expect(found?.children.map((c) => c.id)).toEqual([child.id])
      expect(found?.revisions[0]?.author?.id).toBe(user.id)
      expect(found?.termRelationships[0]?.term.taxonomy.slug).toBe('tag')
    })

    test('a user sees their sessions, not those they impersonate', async () => {
      const admin = await makeUser()
      const user = await makeUser()
      await db.insert(s.sessions).values({
        userId: user.id,
        impersonatedBy: admin.id,
        token: newId(),
        expiresAt: new Date(Date.now() + 1000),
      })
      const found = await db.query.users.findFirst({
        where: eq(s.users.id, admin.id),
        with: { sessions: true },
      })
      expect(found?.sessions).toEqual([])
    })
  })

  test('the feed returns published posts newest first', async () => {
    const user = await makeUser()
    const type = 'feedtest'
    const stamp = (day: number) => new Date(Date.UTC(2026, 0, day))
    await makePost(user.id, { type, slug: 'old', status: 'published', publishedAt: stamp(1) })
    await makePost(user.id, { type, slug: 'new', status: 'published', publishedAt: stamp(9) })
    await makePost(user.id, { type, slug: 'draft' })
    const rows = await db
      .select({ slug: s.posts.slug })
      .from(s.posts)
      .where(and(eq(s.posts.type, type), eq(s.posts.status, 'published')))
      .orderBy(desc(s.posts.publishedAt), desc(s.posts.id))
    expect(rows.map((r) => r.slug)).toEqual(['new', 'old'])
  })
})
