import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { engineNames } from '@funa-cms/db/testing'
import { ADMIN, startTestServer, type TestServer } from './helpers'

/**
 * Unpublished changes to a live page, and who is editing a page. The draft is kept apart: visitors
 * see the page as published until someone publishes, and a lock keeps two people from overwriting each
 * other's work, freeing itself after a minute without a heartbeat.
 */
interface Saved {
  id: string
  version: number
}
const text = (value: string) => ({ type: 'paragraph', content: [{ type: 'text', text: value }] })
const doc = (value: string) => ({
  type: 'doc',
  content: [{ type: 'section', content: [text(value)] }],
})
const live = () => ({
  status: 'published',
  publishedAt: new Date(Date.now() - 1000).toISOString(),
})

describe.each(engineNames)('%s', (name) => {
  let server: TestServer
  let admin = ''
  let editor = ''
  let editorId = ''
  let author = ''

  const send = (method: string, path: string, body: unknown, cookie = admin) =>
    server.request(path, {
      method,
      headers: { cookie, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  const ok = async <T>(response: Response): Promise<T> => {
    if (!response.ok) throw new Error(`${response.status} ${await response.text()}`)
    return (await response.json()) as T
  }
  const make = async (slug: string, extra: Record<string, unknown> = {}) =>
    ok<Saved>(
      await send('POST', '/api/posts', {
        type: 'page',
        slug,
        title: slug,
        contentAst: doc('as published'),
        ...extra,
      }),
    )
  const sitePage = async (path: string) =>
    JSON.stringify(
      await (await server.request(`/api/site/page?path=${encodeURIComponent(path)}`)).json(),
    )

  beforeAll(async () => {
    server = await startTestServer(name)
    await server.setUp()
    admin = await server.signIn(ADMIN.email, ADMIN.password)
    const person = await server.userWithRole('editor')
    editor = person.cookie
    editorId = person.id
    author = (await server.userWithRole('author')).cookie
  }, 60_000)
  afterAll(() => server.stop())

  describe('drafts of a live page', () => {
    test('kept apart: visitors keep seeing the published page until it is published', async () => {
      const page = await make('live-one', live())
      expect(
        (await ok<{ draft: unknown }>(await send('GET', `/api/posts/${page.id}/draft`, undefined)))
          .draft,
      ).toBeNull()
      const saved = await ok<{ baseVersion: number; updatedBy: { name: string } }>(
        await send('PUT', `/api/posts/${page.id}/draft`, {
          contentAst: doc('only a draft'),
          baseVersion: page.version,
        }),
      )
      expect(saved.baseVersion).toBe(page.version)
      expect(saved.updatedBy.name).toBe(ADMIN.name)
      expect(await sitePage('/live-one')).toContain('as published')
      expect(await sitePage('/live-one')).not.toContain('only a draft')
      const read = await ok<{ draft: { contentAst: unknown } }>(
        await send('GET', `/api/posts/${page.id}/draft`, undefined),
      )
      expect(JSON.stringify(read.draft.contentAst)).toContain('only a draft')
    })

    test('saving again replaces it; discarding removes it; the page itself is untouched', async () => {
      const page = await make('live-two', live())
      for (const word of ['first', 'second']) {
        await ok(
          await send('PUT', `/api/posts/${page.id}/draft`, {
            contentAst: doc(word),
            baseVersion: page.version,
          }),
        )
      }
      const read = await ok<{ draft: { contentAst: unknown } }>(
        await send('GET', `/api/posts/${page.id}/draft`, undefined),
      )
      expect(JSON.stringify(read.draft.contentAst)).toContain('second')
      expect(JSON.stringify(read.draft.contentAst)).not.toContain('first')
      expect((await send('DELETE', `/api/posts/${page.id}/draft`, undefined)).status).toBe(204)
      expect(
        (await ok<{ draft: unknown }>(await send('GET', `/api/posts/${page.id}/draft`, undefined)))
          .draft,
      ).toBeNull()
      const after = await ok<Saved>(await send('GET', `/api/posts/${page.id}`, undefined))
      expect(after.version).toBe(page.version)
    })

    test('a page that is not live saves as it is, so it has no draft of its own', async () => {
      const page = await make('not-live')
      const response = await send('PUT', `/api/posts/${page.id}/draft`, {
        contentAst: doc('x'),
        baseVersion: page.version,
      })
      expect(response.status).toBe(409)
      expect(((await response.json()) as { error: { code: string } }).error.code).toBe('not_live')
    })

    test('a page that is not a page is refused, and so is someone who cannot edit it', async () => {
      const page = await make('live-three', live())
      const bad = await send('PUT', `/api/posts/${page.id}/draft`, {
        contentAst: { type: 'page', content: [] },
        baseVersion: 1,
      })
      expect(bad.status).toBe(400)
      // An author may not touch a page they don't own.
      expect(
        (await send('GET', `/api/posts/${page.id}/draft`, undefined, author)).status,
      ).toBeGreaterThanOrEqual(403)
      expect(
        (
          await send(
            'PUT',
            `/api/posts/${page.id}/draft`,
            { contentAst: doc('x'), baseVersion: 1 },
            author,
          )
        ).status,
      ).toBeGreaterThanOrEqual(403)
      expect((await send('GET', `/api/posts/${page.id}/draft`, undefined, '')).status).toBe(401)
    })

    test('code can’t be slipped into a draft for someone else to publish', async () => {
      const code = (value: string) => ({ type: 'html', attrs: { code: value } })
      const withCode = (...codes: string[]) => ({ type: 'doc', content: codes.map(code) })
      const page = await make('live-code', { ...live(), contentAst: withCode('<b>kept</b>') })
      const put = (contentAst: unknown, cookie: string) =>
        send('PUT', `/api/posts/${page.id}/draft`, { contentAst, baseVersion: 1 }, cookie)

      const added = await put(withCode('<b>kept</b>', '<script>x()</script>'), editor)
      expect(added.status).toBe(403)
      expect(await added.text()).toContain('code_not_allowed')
      // What the page already holds may be moved, copied or taken away.
      expect((await put(withCode('<b>kept</b>', '<b>kept</b>'), editor)).status).toBe(200)
      // A super admin's code in the draft may be carried on by someone who couldn't have added it.
      expect((await put(withCode('<b>kept</b>', '<i>new</i>'), admin)).status).toBe(200)
      expect((await put(withCode('<i>new</i>'), editor)).status).toBe(200)
    })

    test('it goes with its page', async () => {
      const page = await make('live-four', live())
      await ok(
        await send('PUT', `/api/posts/${page.id}/draft`, {
          contentAst: doc('gone soon'),
          baseVersion: page.version,
        }),
      )
      expect((await send('DELETE', `/api/posts/${page.id}`, undefined)).status).toBeLessThan(300)
      const runtime = await server.currentRuntime()
      const { commonQueries } = await import('@funa-cms/db')
      const { db, schema } = commonQueries(runtime.handle)
      expect(await db.select().from(schema.postDrafts)).toEqual(
        (await db.select().from(schema.postDrafts)).filter((row) => row.postId !== page.id),
      )
    })
  })

  describe('edit locks', () => {
    test('the first to ask has it, and renewing keeps it', async () => {
      const page = await make('lock-one', live())
      const first = await ok<{ mine: boolean; expiresAt: string }>(
        await send('POST', `/api/posts/${page.id}/lock`, {}),
      )
      expect(first.mine).toBe(true)
      const again = await ok<{ expiresAt: string }>(
        await send('POST', `/api/posts/${page.id}/lock`, {}),
      )
      expect(new Date(again.expiresAt).getTime()).toBeGreaterThanOrEqual(
        new Date(first.expiresAt).getTime(),
      )
      const seen = await ok<{ lock: { mine: boolean; by: { name: string } } }>(
        await send('GET', `/api/posts/${page.id}/lock`, undefined),
      )
      expect(seen.lock.mine).toBe(true)
    })

    test('someone else is told who has it, and cannot write the draft', async () => {
      const page = await make('lock-two', live())
      await ok(await send('POST', `/api/posts/${page.id}/lock`, {}))
      const refused = await send('POST', `/api/posts/${page.id}/lock`, {}, editor)
      expect(refused.status).toBe(423)
      const body = (await refused.json()) as {
        error: { code: string; details: { by: { name: string } } }
      }
      expect(body.error.code).toBe('locked')
      expect(body.error.details.by.name).toBe(ADMIN.name)
      const write = await send(
        'PUT',
        `/api/posts/${page.id}/draft`,
        { contentAst: doc('mine now'), baseVersion: page.version },
        editor,
      )
      expect(write.status).toBe(423)
      const seen = await ok<{ lock: { mine: boolean } }>(
        await send('GET', `/api/posts/${page.id}/lock`, undefined, editor),
      )
      expect(seen.lock.mine).toBe(false)
    })

    test('taking it moves it to the one who asks; letting go frees it; others cannot let go of it', async () => {
      const page = await make('lock-three', live())
      await ok(await send('POST', `/api/posts/${page.id}/lock`, {}))
      const taken = await ok<{ mine: boolean; by: { id: string } }>(
        await send('POST', `/api/posts/${page.id}/lock`, { take: true }, editor),
      )
      expect(taken.by.id).toBe(editorId)
      // The previous holder can no longer write, and letting go of someone else's lock does nothing.
      expect((await send('DELETE', `/api/posts/${page.id}/lock`, undefined)).status).toBe(204)
      expect(
        (
          await ok<{ lock: { by: { id: string } } }>(
            await send('GET', `/api/posts/${page.id}/lock`, undefined),
          )
        ).lock.by.id,
      ).toBe(editorId)
      expect((await send('DELETE', `/api/posts/${page.id}/lock`, undefined, editor)).status).toBe(
        204,
      )
      expect(
        (await ok<{ lock: unknown }>(await send('GET', `/api/posts/${page.id}/lock`, undefined)))
          .lock,
      ).toBeNull()
    })

    test('one that has run out is free for anyone', async () => {
      const page = await make('lock-four', live())
      await ok(await send('POST', `/api/posts/${page.id}/lock`, {}))
      const runtime = await server.currentRuntime()
      const { commonQueries } = await import('@funa-cms/db')
      const { db, schema } = commonQueries(runtime.handle)
      const { eq } = await import('drizzle-orm')
      await db
        .update(schema.editLocks)
        .set({ expiresAt: new Date(Date.now() - 1000) })
        .where(eq(schema.editLocks.postId, page.id))
      expect(
        (await ok<{ lock: unknown }>(await send('GET', `/api/posts/${page.id}/lock`, undefined)))
          .lock,
      ).toBeNull()
      const got = await ok<{ mine: boolean }>(
        await send('POST', `/api/posts/${page.id}/lock`, {}, editor),
      )
      expect(got.mine).toBe(true)
    })

    test('an unknown take or field is refused', async () => {
      const page = await make('lock-five', live())
      expect((await send('POST', `/api/posts/${page.id}/lock`, { force: true })).status).toBe(400)
    })
  })
})
