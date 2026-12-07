import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { engineNames } from '@funa-cms/db/testing'
import { councilPreset } from '@funa-cms/preset-council/server'
import { schoolPreset } from '@funa-cms/preset-school/server'
import { ADMIN, startTestServer, type TestServer } from './helpers'

interface Listed {
  route: { listing: { items: { title: string; publishedAt: string }[] } }
}

describe.each(engineNames)('%s: the school preset', (name) => {
  let server: TestServer
  let admin = ''

  const send = (method: string, path: string, body?: unknown) =>
    server.request(path, {
      method,
      headers: { 'content-type': 'application/json', cookie: admin, origin: 'http://localhost' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  const ok = async (response: Response) => {
    const text = await response.text()
    expect(response.ok, text).toBe(true)
    return JSON.parse(text)
  }
  const list = async (path: string) => {
    const response = await server.request(`/api/site/page?path=${encodeURIComponent(path)}`)
    return ((await response.json()) as Listed).route.listing.items
  }
  const publish = async (type: string, title: string, meta: Record<string, unknown> = {}) =>
    ok(
      await send('POST', '/api/posts', {
        type,
        title,
        slug: title.toLowerCase().replaceAll(' ', '-'),
        contentAst: { type: 'doc', content: [] },
        status: 'published',
        publishedAt: new Date(Date.now() - 1000).toISOString(),
        meta,
      }),
    )
  /** A day so many days from now, as a date field stores it. */
  const day = (offset: number) =>
    new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10)

  beforeAll(async () => {
    server = await startTestServer(
      name,
      {},
      { installedPlugins: [councilPreset, schoolPreset], reloadable: true },
    )
    await server.setUp()
    admin = await server.signIn(ADMIN.email, ADMIN.password)
    await ok(
      await send('PUT', '/api/settings/plugins.active', {
        value: [
          { slug: 'council', options: {} },
          { slug: 'school', options: {} },
        ],
      }),
    )
  }, 60_000)
  afterAll(() => server.stop())

  test('sits beside the council preset, sharing pages rather than repeating them', async () => {
    await ok(await send('POST', '/api/plugins/council/starter', { language: 'en' }))
    const report = await ok(await send('POST', '/api/plugins/school/starter', { language: 'en' }))
    expect(report.kept).toEqual(expect.arrayContaining(['page:about', 'page:contact', 'menu']))
    expect(report.created).toContain('term:audience/parents')
  })

  test('lists the calendar with what’s coming first, dated by when it happens', async () => {
    await publish('event', 'Long ago', { startsAt: `${day(-30)}T09:00` })
    await publish('event', 'Next month', { startsAt: `${day(30)}T09:00` })
    await publish('event', 'Last week', { startsAt: `${day(-7)}T09:00` })
    await publish('event', 'Running now', {
      startsAt: `${day(-2)}T09:00`,
      endsAt: `${day(2)}T15:00`,
    })
    await publish('event', 'Tomorrow', { startsAt: `${day(1)}T09:00` })
    await publish('event', 'No date yet')

    const items = await list('/event/')
    expect(items.map((item) => item.title)).toEqual([
      'Running now',
      'Tomorrow',
      'Next month',
      'Last week',
      'Long ago',
      'No date yet',
    ])
    expect(items[1]?.publishedAt.slice(0, 10)).toBe(day(1))
  })

  test('lists staff by name', async () => {
    await publish('staff', 'Zahira', { position: 'Teacher' })
    await publish('staff', 'Ahmed', { position: 'Principal', email: 'principal@school.mv' })
    expect((await list('/staff/')).map((item) => item.title)).toEqual(['Ahmed', 'Zahira'])
  })

  test('refuses a bad email or photo address', async () => {
    for (const [type, meta] of [
      ['staff', { email: 'not-an-email' }],
      ['album', { photos: [{ url: 'data:text/html,x', alt: '' }] }],
    ] as const) {
      const response = await send('POST', '/api/posts', {
        type,
        title: 'Bad',
        slug: `bad-${type}`,
        contentAst: { type: 'doc', content: [] },
        meta,
      })
      expect(response.status).toBe(400)
    }
  })
})
