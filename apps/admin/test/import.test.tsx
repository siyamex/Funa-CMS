import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import type { Role } from '@funa-cms/shared'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ADMIN, startTestServer, type TestServer } from '../../server/test/helpers'
import { createBrowser, htmlOf, openAdmin } from './browser'

const FIXTURE = new URL('../../../packages/wxr-import/test/fixtures/export.xml', import.meta.url)

afterEach(() => cleanup())

let server: TestServer
const cookies = {} as Record<Role, string>

beforeAll(async () => {
  server = await startTestServer('libsql')
  await server.setUp()
  cookies.super_admin = await server.signIn(ADMIN.email, ADMIN.password)
  cookies.editor = (await server.userWithRole('editor')).cookie
})
afterAll(() => server.stop())

const browserAs = (role: Role) => {
  const browser = createBrowser(server)
  const [name = '', value = ''] = cookies[role].split('=')
  browser.cookies.set(name, value)
  return browser
}

const exportFile = async () =>
  new File([await Bun.file(FIXTURE).text()], 'field-notes.xml', { type: 'text/xml' })

describe('importing from the old site', () => {
  test('a super admin uploads an export and sees what came across', async () => {
    openAdmin(browserAs('super_admin'), '/admin/import')
    await screen.findByRole('heading', { name: 'Import a WXR export' })
    await userEvent.upload(screen.getByLabelText('WXR export file'), await exportFile())
    await userEvent.selectOptions(
      screen.getByLabelText('Role for the people it brings in'),
      'editor',
    )
    await userEvent.click(screen.getByRole('button', { name: 'Import' }))

    const report = await screen.findByRole('region', { name: 'Import report' }, { timeout: 20_000 })
    expect(within(report).getByRole('status').textContent).toBe(
      'Imported from https://old.example.com.',
    )
    const row = (label: string) =>
      within(report).getByRole('row', { name: new RegExp(`^${label}`) })
    expect(row('Posts and pages').textContent).toContain('4 imported')
    expect(row('People').textContent).toContain('2 imported')
    expect(row('Comments').textContent).toContain('3 imported, 1 left out')
    expect(row('Old addresses').textContent).toMatch(/\d+ redirects added/)
    // This server has nowhere to keep files, and the report says so.
    expect(
      within(within(report).getByRole('list', { name: 'Left out' })).getByText(
        'Files, since this server has no file storage set up: 1',
      ),
    ).toBeTruthy()
    expect(
      within(report).getByText(/The old site’s menu “Main” is the “primary” menu here\./),
    ).toBeTruthy()

    // The people came in with the chosen role.
    const response = await server.request('/api/users?role=editor', {
      headers: { cookie: cookies.super_admin },
    })
    const { items } = (await response.json()) as { items: { email: string }[] }
    expect(items.map((user) => user.email)).toContain('jo@old.example.com')

    // A second run finds it all there.
    await userEvent.upload(screen.getByLabelText('WXR export file'), await exportFile())
    await userEvent.click(screen.getByRole('button', { name: 'Import' }))
    await waitFor(
      () => {
        const again = screen.getByRole('region', { name: 'Import report' })
        const posts = within(again).getByRole('row', { name: /^Posts and pages/ })
        expect(posts.textContent).toContain('0 imported, 4 already here')
      },
      { timeout: 20_000 },
    )
  }, 60_000)

  test('a file that isn’t an export is refused with the reason', async () => {
    openAdmin(browserAs('super_admin'), '/admin/import')
    await userEvent.upload(
      await screen.findByLabelText('WXR export file'),
      new File(['<rss><channel><item/></channel></rss>'], 'feed.xml', { type: 'text/xml' }),
    )
    await userEvent.click(screen.getByRole('button', { name: 'Import' }))
    expect((await screen.findByRole('alert', {}, { timeout: 10_000 })).textContent).toBe(
      'This isn’t a WXR export: it has none of the format’s elements.',
    )
  })

  test('asks for a file before sending anything', async () => {
    openAdmin(browserAs('super_admin'), '/admin/import')
    await userEvent.click(await screen.findByRole('button', { name: 'Import' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Choose the export file first.')
  })

  test('only super admins see it', async () => {
    openAdmin(browserAs('editor'), '/admin/import')
    await screen.findByText('Your role doesn’t include importing content.')
    const nav = screen.getByRole('navigation', { name: 'Admin' })
    expect(htmlOf(within(nav).queryByRole('link', { name: 'Import' }))).toBeNull()
  })
})
