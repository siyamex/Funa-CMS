import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ADMIN, startTestServer, type TestServer } from '../../server/test/helpers'
import { niceTop } from '../src/dashboard/activity-chart'
import { collect, countByWeek, lastWeeks, weekStart } from '../src/dashboard/data'
import { timeAgo } from '../src/pages/dashboard'
import { createBrowser, htmlOf, openAdmin } from './browser'

afterEach(() => cleanup())

describe('counting for the dashboard', () => {
  test('weeks start on Monday, and dates fall into the right one', () => {
    // 2026-11-26 is a Thursday.
    expect(weekStart(new Date(2026, 10, 26, 15, 30)).toDateString()).toBe(
      new Date(2026, 10, 23).toDateString(),
    )
    // A Sunday belongs to the week that began six days before.
    expect(weekStart(new Date(2026, 10, 29)).toDateString()).toBe(
      new Date(2026, 10, 23).toDateString(),
    )
    const weeks = lastWeeks(new Date(2026, 10, 26), 3)
    expect(weeks.map((week) => week.getDate())).toEqual([9, 16, 23])
    expect(
      countByWeek(
        [
          new Date(2026, 10, 9, 0, 0),
          new Date(2026, 10, 15, 23, 59),
          new Date(2026, 10, 16, 8).toISOString(),
          new Date(2026, 10, 29, 23),
          new Date(2026, 10, 8, 23, 59),
          new Date(2026, 10, 30),
          null,
          'not a date',
        ],
        weeks,
      ),
    ).toEqual([2, 1, 1])
  })

  test('reads pages until the list ends, the limit, or far enough back', async () => {
    const pages = [
      { items: [5, 4, 3], nextCursor: 'b' },
      { items: [2, 1], nextCursor: 'c' },
      { items: [0], nextCursor: null },
    ]
    let asked = 0
    const load = async (cursor: string | undefined) => {
      asked += 1
      const page = pages[cursor === undefined ? 0 : cursor === 'b' ? 1 : 2]
      if (!page) throw new Error('no such page')
      return page
    }
    expect(await collect(load, 100)).toEqual({ items: [5, 4, 3, 2, 1, 0], complete: true })
    expect(asked).toBe(3)
    asked = 0
    expect(await collect(load, 4)).toEqual({ items: [5, 4, 3, 2], complete: false })
    asked = 0
    expect(await collect(load, 100, (item) => item <= 3)).toEqual({
      items: [5, 4, 3],
      complete: true,
    })
    expect(asked).toBe(1)
  })

  test('the scale rounds up to plain numbers', () => {
    expect(niceTop(0)).toEqual({ top: 4, step: 1 })
    expect(niceTop(3)).toEqual({ top: 3, step: 1 })
    expect(niceTop(7)).toEqual({ top: 8, step: 2 })
    expect(niceTop(23)).toEqual({ top: 30, step: 10 })
    expect(niceTop(180)).toEqual({ top: 200, step: 50 })
  })

  test('says how long ago, in words', () => {
    const now = Date.UTC(2026, 10, 30, 12)
    expect(timeAgo(new Date(now - 30_000), now)).toBe('now')
    expect(timeAgo(new Date(now - 3 * 3600_000), now)).toBe('3 hours ago')
    expect(timeAgo(new Date(now - 86_400_000), now)).toBe('yesterday')
  })
})

describe('the dashboard', () => {
  let server: TestServer
  let cookie = ''
  const DAY = 86_400_000
  beforeAll(async () => {
    server = await startTestServer('libsql')
    await server.setUp()
    cookie = await server.signIn(ADMIN.email, ADMIN.password)
    const api = async (path: string, body: unknown) => {
      const response = await server.request(path, {
        method: 'POST',
        headers: { cookie, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (!response.ok) throw new Error(`${path}: ${response.status} ${await response.text()}`)
      return (await response.json()) as { id: string }
    }
    const post = (
      type: string,
      slug: string,
      title: string,
      published: number | null,
      extra = {},
    ) =>
      api('/api/posts', {
        type,
        slug,
        title,
        contentAst: { type: 'doc', content: [] },
        ...(published === null
          ? {}
          : { status: 'published', publishedAt: new Date(Date.now() - published).toISOString() }),
        ...extra,
      })
    const recent = await post('post', 'this-week', 'This week', 60_000)
    await post('post', 'weeks-ago', 'Weeks ago', 21 * DAY)
    await post('post', 'long-ago', 'Long ago', 20 * 7 * DAY)
    await post('post', 'half', 'Half-written thoughts', null)
    await post('post', 'another', 'Another draft', null)
    await post('page', 'about', 'About', DAY)
    await post('page', 'plans', 'Plans', null)
    await post('page', 'contact', 'Contact', 1000, {
      meta: {},
      contentAst: {
        type: 'doc',
        content: [
          {
            type: 'form',
            attrs: { formId: 'dashform00000001', name: 'Contact us' },
            content: [{ type: 'formField', attrs: { name: 'who', kind: 'text', label: 'Name' } }],
          },
        ],
      },
    })
    for (const words of ['Lovely', 'Thanks for this']) {
      const sent = await server.request('/api/comments', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          postId: recent.id,
          content: words,
          authorName: 'Guest Reader',
          authorEmail: 'reader@example.com',
        }),
      })
      if (!sent.ok) throw new Error(`comment: ${sent.status}`)
    }
    const body = new FormData()
    body.append('of_form', 'dashform00000001')
    body.append('who', 'Ada')
    const sent = await server.request('/api/forms/submit', {
      method: 'POST',
      headers: { origin: 'http://localhost:3000', accept: 'application/json' },
      body,
    })
    if (sent.status !== 201) throw new Error(`form: ${sent.status}`)
  })
  afterAll(() => server.stop())

  const as = (sessionCookie: string) => {
    const browser = createBrowser(server)
    const [name = '', value = ''] = sessionCookie.split('=')
    browser.cookies.set(name, value)
    return browser
  }
  const tile = (glance: HTMLElement, name: RegExp) => within(glance).getByRole('link', { name })

  test('counts everything from the site’s own lists, and charts the last twelve weeks', async () => {
    openAdmin(as(cookie))
    await screen.findByRole('heading', { name: 'Dashboard' })
    const glance = screen.getByRole('region', { name: 'At a glance' })
    await waitFor(() => expect(tile(glance, /^Posts/).textContent).toContain('2 drafts'))
    expect(tile(glance, /^Posts/).textContent).toContain('3')
    expect(tile(glance, /^Pages/).textContent).toContain('1 draft')
    await waitFor(() =>
      expect(tile(glance, /^Comments waiting/).textContent).toContain('0 approved'),
    )
    expect(tile(glance, /^Comments waiting/).textContent).toContain('2')
    await waitFor(() => expect(tile(glance, /^New messages/).textContent).toContain('1 received'))
    await waitFor(() => expect(tile(glance, /^Media files/).textContent).toContain('0 B used'))
    await waitFor(() =>
      expect(tile(glance, /^People/).textContent).toContain('1 joined this month'),
    )

    // Only what was published in the last twelve weeks: not the post from twenty weeks ago.
    const totals = await screen.findByRole('list', { name: 'Totals' })
    await waitFor(() => expect(totals.textContent).toContain('Posts published2'))
    expect(totals.textContent).toContain('Comments2')
    expect(totals.textContent).toContain('Form messages1')
    const weeks = within(
      screen.getByRole('figure', { name: 'Last 12 weeks, by week' }),
    ).getAllByRole('button')
    expect(weeks).toHaveLength(12)
    expect(weeks.at(-1)?.getAttribute('aria-label')).toMatch(
      /Posts published: 1, Comments: 2, Form messages: 1$/,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Table' }))
    const table = screen.getByRole('table', { name: 'Last 12 weeks, by week' })
    expect(within(table).getAllByRole('row')).toHaveLength(13)

    const states = screen.getByRole('list', { name: 'Posts and pages by state' })
    expect(within(states).getByText('Published').parentElement?.textContent).toContain('5')
    expect(within(states).getByText('Drafts').parentElement?.textContent).toContain('3')

    const drafts = screen.getByRole('region', { name: 'Your drafts' })
    for (const name of ['Half-written thoughts', 'Another draft', 'Plans'])
      expect(within(drafts).getByRole('link', { name: new RegExp(name) })).toBeTruthy()
    const waiting = screen.getByRole('region', { name: 'Comments to approve' })
    expect(within(waiting).getByText('Thanks for this')).toBeTruthy()
    const latest = screen.getByRole('region', { name: 'Latest messages' })
    expect(within(latest).getByRole('link', { name: /Contact us \(new\)/ })).toBeTruthy()
    expect(
      within(screen.getByRole('region', { name: 'Storage' })).getByText('No files uploaded yet.'),
    ).toBeTruthy()
  })

  test('shows each person only what their role can open', async () => {
    const author = await server.userWithRole('author')
    openAdmin(as(author.cookie))
    await screen.findByRole('heading', { name: 'Dashboard' })
    const glance = screen.getByRole('region', { name: 'At a glance' })
    await waitFor(() => expect(tile(glance, /^Posts/).textContent).toContain('3'))
    expect(tile(glance, /^Media files/)).toBeTruthy()
    for (const name of [/^Comments waiting/, /^New messages/, /^People/])
      expect(htmlOf(within(glance).queryByRole('link', { name }))).toBeNull()
    for (const name of ['Comments to approve', 'Latest messages'])
      expect(htmlOf(screen.queryByRole('region', { name }))).toBeNull()
    // Their own drafts only: they have none.
    const drafts = screen.getByRole('region', { name: 'Your drafts' })
    await within(drafts).findByText(/Nothing in progress/)
    const totals = await screen.findByRole('list', { name: 'Totals' })
    expect(totals.textContent).toBe('Posts published2')
  })
})
