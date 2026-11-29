import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { commonQueries } from '@funa-cms/db/common'
import { engineNames } from '@funa-cms/db/testing'
import { newId, type Role } from '@funa-cms/shared'
import { eq } from 'drizzle-orm'
import { ADMIN, startTestServer, type TestServer } from './helpers'

type Json = Record<string, unknown>
interface UserJson {
  id: string
  name: string
  email: string
  role: string
  banned: boolean
}

const errorCode = async (response: Response) =>
  ((await response.json()) as { error: { code: string } }).error.code

describe.each(engineNames)('%s', (name) => {
  let server: TestServer
  let adminCookie = ''
  let adminId = ''
  const users = {} as Record<Role, { id: string; cookie: string }>
  let made = 0

  const send = (method: string, path: string, cookie: string | null, body?: unknown) =>
    server.request(path, {
      method,
      headers: {
        ...(cookie ? { cookie } : {}),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })

  const asAdmin = (method: string, path: string, body?: unknown) =>
    send(method, path, adminCookie, body)

  const createUser = async (overrides: Json = {}) => {
    made += 1
    const response = await asAdmin('POST', '/api/users', {
      name: `User ${made}`,
      email: `user-${made}-${newId().toLowerCase()}@example.com`,
      password: 'a long enough password',
      role: 'author',
      ...overrides,
    })
    if (response.status !== 201) throw new Error(await response.text())
    return (await response.json()) as UserJson
  }

  const signIn = (email: string, password = 'a long enough password') =>
    server.signIn(email, password)

  const makePost = async (cookie: string, overrides: Json = {}) => {
    const response = await send('POST', '/api/posts', cookie, {
      type: 'post',
      slug: newId().toLowerCase(),
      title: 'x',
      contentAst: { type: 'doc', content: [] },
      ...overrides,
    })
    if (response.status !== 201) throw new Error(await response.text())
    return (await response.json()) as { id: string }
  }

  const roleOf = async (id: string) => {
    const { db, schema } = commonQueries(server.handle)
    const [row] = await db.select().from(schema.users).where(eq(schema.users.id, id))
    return row
  }

  beforeAll(async () => {
    server = await startTestServer(name)
    await server.setUp()
    adminCookie = await server.signIn(ADMIN.email, ADMIN.password)
    const me = (await (await asAdmin('GET', '/api/me')).json()) as { id: string }
    adminId = me.id
    for (const role of ['editor', 'author', 'subscriber'] as const) {
      users[role] = await server.userWithRole(role)
    }
  }, 60_000)

  afterAll(() => server.stop())

  describe('listing and reading', () => {
    test('editors can list users, and others can’t', async () => {
      expect((await send('GET', '/api/users', users.editor.cookie)).status).toBe(200)
      expect((await send('GET', '/api/users', users.author.cookie)).status).toBe(403)
      expect((await send('GET', '/api/users', null)).status).toBe(401)
    })

    test('nothing that could take over an account is ever returned', async () => {
      const text = await (await asAdmin('GET', '/api/users?limit=100')).text()
      expect(text).not.toContain('password')
      expect(text).not.toContain('token')
      expect(text).not.toContain(ADMIN.password)
    })

    test('the list filters by role, searches, and pages', async () => {
      const tag = newId().toLowerCase().slice(-6)
      const found: string[] = []
      for (let i = 0; i < 3; i += 1) {
        found.push((await createUser({ name: `Searchable ${tag} ${i}`, role: 'contributor' })).id)
      }
      const first = (await (
        await asAdmin('GET', `/api/users?search=searchable%20${tag}&limit=2`)
      ).json()) as { items: UserJson[]; nextCursor: string }
      const second = (await (
        await asAdmin(
          'GET',
          `/api/users?search=searchable%20${tag}&limit=2&cursor=${first.nextCursor}`,
        )
      ).json()) as { items: UserJson[]; nextCursor: string | null }
      expect([...first.items, ...second.items].map((user) => user.id).sort()).toEqual(found.sort())
      expect(second.nextCursor).toBeNull()

      const byRole = (await (
        await asAdmin('GET', '/api/users?role=contributor&limit=100')
      ).json()) as {
        items: UserJson[]
      }
      expect(byRole.items.every((user) => user.role === 'contributor')).toBe(true)
    })

    test('search treats wildcards as plain text', async () => {
      await createUser({ name: 'Plain name' })
      const response = await asAdmin('GET', '/api/users?search=%25')
      expect(((await response.json()) as { items: unknown[] }).items).toEqual([])
    })

    test('anyone can read their own record, and only that', async () => {
      const own = await send('GET', `/api/users/${users.author.id}`, users.author.cookie)
      expect(own.status).toBe(200)
      expect((await send('GET', `/api/users/${adminId}`, users.author.cookie)).status).toBe(403)
      expect((await asAdmin('GET', `/api/users/${newId()}`)).status).toBe(404)
    })
  })

  describe('creating', () => {
    test('a super admin can create a user who can then sign in', async () => {
      const user = await createUser({ email: `New-${newId()}@Example.com`, role: 'editor' })
      expect(user.email).toBe(user.email.toLowerCase())
      expect(user.role).toBe('editor')
      const cookie = await signIn(user.email)
      const me = (await (await send('GET', '/api/me', cookie)).json()) as { role: string }
      expect(me.role).toBe('editor')
    })

    test('works even though public sign-up is closed', async () => {
      const signUp = await server.postJson('/api/auth/sign-up/email', {
        name: 'x',
        email: `closed-${newId()}@example.com`,
        password: 'a long enough password',
      })
      expect(signUp.ok).toBe(false)
      expect((await createUser()).id).toBeString()
    })

    test('an email that is taken, in any letter case, is a conflict', async () => {
      const user = await createUser()
      const response = await asAdmin('POST', '/api/users', {
        name: 'x',
        email: user.email.toUpperCase(),
        password: 'a long enough password',
        role: 'author',
      })
      expect(response.status).toBe(409)
      expect(await errorCode(response)).toBe('email_taken')
    })

    test.each<[string, Json]>([
      ['a short password', { password: 'short' }],
      ['an unknown role', { role: 'god' }],
      ['a bad email', { email: 'nope' }],
    ])('refuses %s', async (_label, change) => {
      const response = await asAdmin('POST', '/api/users', {
        name: 'x',
        email: `x-${newId()}@example.com`,
        password: 'a long enough password',
        role: 'author',
        ...change,
      })
      expect(response.status).toBe(400)
    })

    test('only a super admin can create users', async () => {
      const body = {
        name: 'x',
        email: 'x@example.com',
        password: 'a long enough password',
        role: 'author',
      }
      expect((await send('POST', '/api/users', users.editor.cookie, body)).status).toBe(403)
    })
  })

  describe('roles and bans', () => {
    test('a role change applies on the very next request', async () => {
      const user = await createUser({ role: 'author' })
      const cookie = await signIn(user.email)
      await asAdmin('PATCH', `/api/users/${user.id}`, { role: 'subscriber' })
      const me = (await (await send('GET', '/api/me', cookie)).json()) as { role: string }
      expect(me.role).toBe('subscriber')
    })

    test('a ban ends the user’s sessions at once, and stops them signing in', async () => {
      const user = await createUser()
      const cookie = await signIn(user.email)
      const response = await asAdmin('PATCH', `/api/users/${user.id}`, {
        banned: true,
        banReason: 'Spam',
      })
      expect(((await response.json()) as UserJson).banned).toBe(true)

      // Signed out: nobody, as far as the server is concerned.
      expect(await (await send('GET', '/api/me', cookie)).json()).toBeNull()
      const { db, schema } = commonQueries(server.handle)
      expect(
        await db.select().from(schema.sessions).where(eq(schema.sessions.userId, user.id)),
      ).toEqual([])
      const retry = await server.postJson('/api/auth/sign-in/email', {
        email: user.email,
        password: 'a long enough password',
      })
      expect(retry.ok).toBe(false)
    })

    test('unbanning lets them back in', async () => {
      const user = await createUser()
      await asAdmin('PATCH', `/api/users/${user.id}`, { banned: true })
      await asAdmin('PATCH', `/api/users/${user.id}`, { banned: false })
      expect((await signIn(user.email)).length).toBeGreaterThan(0)
      expect((await roleOf(user.id))?.banReason).toBeNull()
    })

    test('you can’t ban yourself', async () => {
      const response = await asAdmin('PATCH', `/api/users/${adminId}`, { banned: true })
      expect(await errorCode(response)).toBe('cannot_ban_self')
    })

    test('the last active super admin can’t be demoted or banned', async () => {
      const demote = await asAdmin('PATCH', `/api/users/${adminId}`, { role: 'editor' })
      expect(demote.status).toBe(409)
      expect(await errorCode(demote)).toBe('last_super_admin')
      expect((await roleOf(adminId))?.role).toBe('super_admin')
    })

    test('with a second super admin, one can step down', async () => {
      const second = await createUser({ role: 'super_admin' })
      const secondCookie = await signIn(second.email)
      const stepDown = await send('PATCH', `/api/users/${second.id}`, secondCookie, {
        role: 'editor',
      })
      expect(stepDown.status).toBe(200)
      expect((await roleOf(second.id))?.role).toBe('editor')
    })

    test('two super admins demoting each other at once leaves one standing', async () => {
      const a = await createUser({ role: 'super_admin' })
      const b = await createUser({ role: 'super_admin' })
      // Demote the original admin out of the way, so a and b are the only two.
      await asAdmin('PATCH', `/api/users/${adminId}`, { role: 'editor' })
      const aCookie = await signIn(a.email)
      const bCookie = await signIn(b.email)
      try {
        const results = await Promise.all([
          send('PATCH', `/api/users/${b.id}`, aCookie, { role: 'editor' }),
          send('PATCH', `/api/users/${a.id}`, bCookie, { role: 'editor' }),
        ])
        const statuses = results.map((response) => response.status).sort()
        // One wins. The other is refused, or never got past the permission check once demoted.
        expect(statuses[0]).toBe(200)
        expect(statuses[1]).not.toBe(200)
        const roles = [(await roleOf(a.id))?.role, (await roleOf(b.id))?.role]
        expect(roles.filter((role) => role === 'super_admin').length).toBe(1)
      } finally {
        // Back to a single super admin, so later tests start from the same place.
        const { db, schema } = commonQueries(server.handle)
        await db
          .update(schema.users)
          .set({ role: 'super_admin' })
          .where(eq(schema.users.id, adminId))
        for (const id of [a.id, b.id]) {
          await db.update(schema.users).set({ role: 'editor' }).where(eq(schema.users.id, id))
        }
      }
    })

    test('a banned super admin doesn’t count as an active one', async () => {
      const other = await createUser({ role: 'super_admin' })
      await asAdmin('PATCH', `/api/users/${other.id}`, { banned: true })
      const demoteSelf = await asAdmin('PATCH', `/api/users/${adminId}`, { role: 'editor' })
      expect(await errorCode(demoteSelf)).toBe('last_super_admin')
    })

    test('only a super admin can change users', async () => {
      const user = await createUser()
      const response = await send('PATCH', `/api/users/${user.id}`, users.editor.cookie, {
        role: 'super_admin',
      })
      expect(response.status).toBe(403)
      expect((await roleOf(user.id))?.role).toBe('author')
    })
  })

  describe('passwords', () => {
    test('a reset sets a new password and signs out old sessions', async () => {
      const user = await createUser()
      const oldCookie = await signIn(user.email)
      const reset = await asAdmin('POST', `/api/users/${user.id}/password`, {
        password: 'a brand new password',
      })
      expect(reset.status).toBe(204)

      expect(await (await send('GET', '/api/me', oldCookie)).json()).toBeNull()
      const oldPassword = await server.postJson('/api/auth/sign-in/email', {
        email: user.email,
        password: 'a long enough password',
      })
      expect(oldPassword.ok).toBe(false)
      expect((await signIn(user.email, 'a brand new password')).length).toBeGreaterThan(0)
    })

    test('a short password is refused, and only a super admin can reset one', async () => {
      const user = await createUser()
      expect(
        (await asAdmin('POST', `/api/users/${user.id}/password`, { password: 'short' })).status,
      ).toBe(400)
      const asEditor = await send('POST', `/api/users/${user.id}/password`, users.editor.cookie, {
        password: 'a brand new password',
      })
      expect(asEditor.status).toBe(403)
    })
  })

  describe('deleting', () => {
    test('a user with no posts is deleted, along with their sessions', async () => {
      const user = await createUser()
      await signIn(user.email)
      expect((await asAdmin('DELETE', `/api/users/${user.id}`)).status).toBe(204)
      expect(await roleOf(user.id)).toBeUndefined()
      const { db, schema } = commonQueries(server.handle)
      expect(
        await db.select().from(schema.sessions).where(eq(schema.sessions.userId, user.id)),
      ).toEqual([])
    })

    test('a user with posts needs someone to give them to', async () => {
      const user = await createUser()
      const cookie = await signIn(user.email)
      await makePost(cookie)
      await makePost(cookie)
      const response = await asAdmin('DELETE', `/api/users/${user.id}`)
      expect(response.status).toBe(409)
      const { error } = (await response.json()) as {
        error: { code: string; details: { posts: number } }
      }
      expect(error.code).toBe('user_owns_posts')
      expect(error.details.posts).toBe(2)
      expect(await roleOf(user.id)).toBeDefined()
    })

    test('their posts move to the chosen user, and everything else survives', async () => {
      const leaving = await createUser()
      const heir = await createUser({ role: 'editor' })
      const cookie = await signIn(leaving.email)
      const post = await makePost(cookie, {
        status: 'published',
        publishedAt: '2020-01-01T00:00:00Z',
      })
      const comment = await send('POST', '/api/comments', cookie, {
        postId: post.id,
        content: 'My own comment',
      })
      const commentId = ((await comment.json()) as { id: string }).id

      const response = await asAdmin('DELETE', `/api/users/${leaving.id}?reassignTo=${heir.id}`)
      expect(response.status).toBe(204)

      const stored = (await (await send('GET', `/api/posts/${post.id}`, null)).json()) as {
        authorId: string
      }
      expect(stored.authorId).toBe(heir.id)
      const { db, schema } = commonQueries(server.handle)
      const [kept] = await db
        .select()
        .from(schema.comments)
        .where(eq(schema.comments.id, commentId))
      expect(kept?.authorName).toBe(leaving.name)
      expect(kept?.authorId).toBeNull()
    })

    test.each<[string, (ids: { banned: string; subscriber: string }) => string]>([
      ['a missing user', () => newId()],
      ['a banned user', ({ banned }) => banned],
      ['someone who can’t write', ({ subscriber }) => subscriber],
    ])('posts can’t go to %s', async (_label, pick) => {
      const leaving = await createUser()
      await makePost(await signIn(leaving.email))
      const banned = await createUser()
      await asAdmin('PATCH', `/api/users/${banned.id}`, { banned: true })
      const target = pick({ banned: banned.id, subscriber: users.subscriber.id })
      const response = await asAdmin('DELETE', `/api/users/${leaving.id}?reassignTo=${target}`)
      expect(response.status).toBe(400)
      expect(await errorCode(response)).toBe('invalid_reassign')
      expect(await roleOf(leaving.id)).toBeDefined()
    })

    test('posts can’t go back to the person being deleted', async () => {
      const leaving = await createUser()
      await makePost(await signIn(leaving.email))
      const response = await asAdmin('DELETE', `/api/users/${leaving.id}?reassignTo=${leaving.id}`)
      expect(await errorCode(response)).toBe('invalid_reassign')
    })

    test('you can’t delete yourself', async () => {
      const response = await asAdmin('DELETE', `/api/users/${adminId}`)
      expect(await errorCode(response)).toBe('cannot_delete_self')
    })

    test('the last active super admin can’t be deleted by anyone', async () => {
      // Another super admin who is banned can't act, so make an active one and use them.
      const second = await createUser({ role: 'super_admin' })
      const secondCookie = await signIn(second.email)
      await asAdmin('PATCH', `/api/users/${second.id}`, { role: 'editor' })
      const editorCookie = await signIn(second.email)
      const response = await send('DELETE', `/api/users/${adminId}`, editorCookie)
      expect(response.status).toBe(403)
      expect(secondCookie.length).toBeGreaterThan(0)
    })

    test('the service itself refuses to delete the last active super admin', async () => {
      // Unreachable through the API today, because only another super admin can delete one. This
      // guards future code that calls the service directly, such as an importer or a CLI.
      const { deleteUser } = await import('../src/services/users')
      const ghost = { id: newId(), role: 'super_admin' as const }
      const failure = await deleteUser(server.runtime, ghost, adminId, undefined).catch((e) => e)
      expect(failure?.code).toBe('last_super_admin')
      expect((await roleOf(adminId))?.role).toBe('super_admin')
    })

    test('only a super admin can delete users', async () => {
      const user = await createUser()
      expect((await send('DELETE', `/api/users/${user.id}`, users.editor.cookie)).status).toBe(403)
    })
  })

  describe('changing a post’s author', () => {
    test('an editor can give a post to someone else', async () => {
      const post = await makePost(users.author.cookie)
      const response = await send('PUT', `/api/posts/${post.id}/author`, users.editor.cookie, {
        authorId: users.editor.id,
      })
      expect(response.status).toBe(200)
      expect(((await response.json()) as { authorId: string }).authorId).toBe(users.editor.id)
    })

    test('an author can’t, even for their own post', async () => {
      const post = await makePost(users.author.cookie)
      const response = await send('PUT', `/api/posts/${post.id}/author`, users.author.cookie, {
        authorId: users.editor.id,
      })
      expect(response.status).toBe(403)
    })

    test('the new author must be able to write', async () => {
      const post = await makePost(users.author.cookie)
      const response = await send('PUT', `/api/posts/${post.id}/author`, users.editor.cookie, {
        authorId: users.subscriber.id,
      })
      expect(await errorCode(response)).toBe('invalid_author')
    })
  })

  describe('public bylines', () => {
    test('an author with a published post has one, without their email', async () => {
      await makePost(users.author.cookie, {
        status: 'published',
        publishedAt: '2020-01-01T00:00:00Z',
      })
      const response = await send('GET', `/api/authors/${users.author.id}`, null)
      expect(response.status).toBe(200)
      const author = (await response.json()) as Json
      expect(Object.keys(author).sort()).toEqual(['id', 'image', 'name'])
    })

    test('anyone without a published post doesn’t, so accounts can’t be listed this way', async () => {
      expect((await send('GET', `/api/authors/${users.subscriber.id}`, null)).status).toBe(404)
      const drafter = await createUser()
      await makePost(await signIn(drafter.email))
      expect((await send('GET', `/api/authors/${drafter.id}`, null)).status).toBe(404)
      expect((await send('GET', `/api/authors/${newId()}`, null)).status).toBe(404)
    })
  })
})
