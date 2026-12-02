import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SDK_API_VERSION } from '@funa-cms/core-sdk'
import { THEMES_PATH } from '@funa-cms/shared'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createPluginUploadStore } from '../../server/src/plugin-uploads/store'
import { ADMIN, startTestServer, type TestServer } from '../../server/test/helpers'
import { pluginZip } from '../../server/test/zip'
import { createBrowser, htmlOf, openAdmin } from './browser'

/**
 * Uploading a plugin under Plugins: checked first, with what to change; installed where the server
 * allows it; and removed again.
 */

afterEach(() => cleanup())

let server: TestServer
let cookie = ''
const dir = mkdtempSync(join(tmpdir(), 'of admin plugin uploads '))

/** Stands in for the website, with one theme that has a main menu and a footer. */
const site = {
  render: async (request: Request) =>
    new URL(request.url).pathname === THEMES_PATH
      ? Response.json({
          themes: [
            {
              slug: 'default',
              name: 'Default',
              version: '1.0.0',
              description: null,
              category: 'blog',
              rtl: true,
              menus: { primary: 'Main menu', footer: 'Footer' },
              style: null,
            },
          ],
        })
      : new Response('Not found', { status: 404 }),
}

beforeAll(async () => {
  server = await startTestServer(
    'libsql',
    {},
    {
      site,
      reloadable: true,
      pluginUploads: createPluginUploadStore({ root: dir, installsAllowed: true }),
    },
  )
  await server.setUp()
  cookie = await server.signIn(ADMIN.email, ADMIN.password)
}, 60_000)
afterAll(async () => {
  await server.stop()
  rmSync(dir, { recursive: true, force: true })
})

const browser = () => {
  const made = createBrowser(server)
  const [name = '', value = ''] = cookie.split('=')
  made.cookies.set(name, value)
  return made
}

const manifest = (changes: Record<string, unknown> = {}) => ({
  slug: 'share-bar',
  name: 'Share bar',
  version: '1.0.0',
  description: 'Links to share each post.',
  author: 'Ada',
  apiVersion: SDK_API_VERSION,
  server: 'server.js',
  ...changes,
})
const code = `export default { slug: 'share-bar', name: 'Share bar', version: '1.0.0', apiVersion: ${SDK_API_VERSION}, setup() {} }`

const choose = async (zip: Uint8Array<ArrayBuffer>) => {
  await userEvent.upload(
    await screen.findByLabelText('Plugin package'),
    new File([zip], 'share-bar.zip', { type: 'application/zip' }),
  )
  await userEvent.click(screen.getByRole('button', { name: 'Check it' }))
}

describe('uploading a plugin', () => {
  test('what has to change is listed, the theme included, and nothing is installed', async () => {
    openAdmin(browser(), '/admin/plugins')
    await choose(
      await pluginZip(
        manifest({
          apiVersion: SDK_API_VERSION + 1,
          requires: { plugins: ['analytics'], theme: { menus: ['social'] } },
        }),
        `import x from 'left-pad'\n${code}`,
      ),
    )
    const found = await screen.findByRole('region', { name: 'What the check found' })
    await within(found).findByText('Share bar 1.0.0 needs changes before it can work here')
    const checks = within(found).getByRole('list', { name: 'Checks' })
    for (const title of [
      'Plugin API',
      'Modules it imports',
      'Needs “analytics”',
      'Menu locations',
    ]) {
      within(checks).getByText(title)
    }
    // Each problem says what to do about it.
    expect(within(checks).getAllByText('What to do:').length).toBeGreaterThanOrEqual(4)
    within(checks).getByText(/“social” menu, which Default doesn’t show/)
    expect(htmlOf(within(found).queryByRole('button', { name: 'Install' }))).toBeNull()
  })

  test('one that fits is installed, listed as uploaded, and removed again', async () => {
    openAdmin(browser(), '/admin/plugins')
    await choose(await pluginZip(manifest(), code))
    await screen.findByText('Share bar 1.0.0 fits this site')
    await userEvent.click(screen.getByRole('button', { name: 'Install' }))
    await screen.findByText('Installed Share bar 1.0.0. Turn it on in the list above.')
    const list = await screen.findByRole('list', { name: 'Installed plugins' })
    await within(list).findByText('Uploaded')

    await userEvent.click(within(list).getByRole('button', { name: 'Remove Share bar' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove' }))
    await screen.findByText('No plugins are installed.')
    await waitFor(async () => {
      const response = await server.request('/api/plugins', { headers: { cookie } })
      expect(((await response.json()) as { items: unknown[] }).items).toEqual([])
    })
  })
})
