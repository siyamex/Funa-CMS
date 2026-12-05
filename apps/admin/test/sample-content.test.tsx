import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { cleanup, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ADMIN, startTestServer, type TestServer } from '../../server/test/helpers'
import { createBrowser, openAdmin } from './browser'

/** The sample content card on the Import page: adding the demo site, and taking it away again. */

afterEach(() => cleanup())

let server: TestServer
let cookie = ''

beforeAll(async () => {
  server = await startTestServer('libsql')
  await server.setUp()
  cookie = await server.signIn(ADMIN.email, ADMIN.password)
}, 60_000)
afterAll(() => server.stop())

const signedIn = () => {
  const browser = createBrowser(server)
  const [name = '', value = ''] = cookie.split('=')
  browser.cookies.set(name, value)
  return browser
}

const publishedCount = async () => {
  const response = await server.request('/api/site/page?path=%2F')
  const page = (await response.json()) as { route: { listing?: { totalItems: number } } }
  return page.route.listing?.totalItems ?? 0
}

describe('sample content', () => {
  test('is added with one click, says what it did, and is removed after asking first', async () => {
    openAdmin(signedIn(), '/admin/import')
    const card = (
      await screen.findByRole('heading', { name: 'Sample content' }, { timeout: 5000 })
    ).closest('section') as HTMLElement
    await userEvent.click(
      await within(card).findByRole('button', { name: 'Add sample content' }, { timeout: 5000 }),
    )
    await within(card).findByText(
      'Added 12 articles and 4 pages. The main and footer menus were filled too.',
      undefined,
      { timeout: 10_000 },
    )
    await within(card).findByText('On the site now: 12 articles and 4 pages.')
    expect(await publishedCount()).toBe(12)

    await userEvent.click(within(card).getByRole('button', { name: 'Remove the sample content' }))
    const dialog = await screen.findByRole('dialog', { name: 'Remove the sample content?' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove it' }))
    await within(card).findByText(
      'Removed 12 articles and 4 pages. The main and footer menus were emptied too.',
      undefined,
      { timeout: 10_000 },
    )
    await within(card).findByRole('button', { name: 'Add sample content' })
    expect(await publishedCount()).toBe(0)
  }, 30_000)
})
