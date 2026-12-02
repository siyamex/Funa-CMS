import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { seoAdmin } from '@funa-cms/plugin-seo/admin'
import { seoPlugin } from '@funa-cms/plugin-seo/server'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ADMIN, startTestServer, type TestServer } from '../../server/test/helpers'
import { createBrowser, openAdmin } from './browser'

/** The SEO plugin's admin half: its check beside a post, and its Settings tab. */

afterEach(() => cleanup())

let server: TestServer
let cookie = ''

beforeAll(async () => {
  server = await startTestServer('libsql', {}, { installedPlugins: [seoPlugin], reloadable: true })
  await server.setUp()
  cookie = await server.signIn(ADMIN.email, ADMIN.password)
  const on = await server.request('/api/settings/plugins.active', {
    method: 'PUT',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ value: [{ slug: 'seo', options: {} }] }),
  })
  expect(on.status).toBe(200)
}, 60_000)
afterAll(() => server.stop())

const open = (path: string) => {
  const browser = createBrowser(server)
  const [name = '', value = ''] = cookie.split('=')
  browser.cookies.set(name, value)
  return openAdmin(browser, path, [seoAdmin])
}

const activeOptions = async () => {
  const response = await server.request('/api/settings/plugins.active', { headers: { cookie } })
  const { value } = (await response.json()) as {
    value: { slug: string; options: Record<string, unknown> }[]
  }
  return value.find((each) => each.slug === 'seo')?.options
}

describe('the SEO plugin in the admin', () => {
  test('the check beside a post scores it as it’s written, and keeps its keyphrase', async () => {
    const view = open('/admin/content/post/edit')
    await userEvent.type(
      await screen.findByLabelText('Title', {}, { timeout: 5000 }),
      'Reading tide tables',
    )
    const panel = (await screen.findByText('SEO check')).closest('section') as HTMLElement
    const findings = await within(panel).findByRole('list', { name: 'What the SEO check found' })
    await within(findings).findByText(/Add a focus keyphrase/)

    await userEvent.type(within(panel).getByLabelText('Focus keyphrase'), 'tide tables')
    await within(findings).findByText('The keyphrase is in the title.')
    within(findings).getByText('The keyphrase isn’t in the text yet.')
    within(panel).getByRole('img', { name: /^Score: \d+ out of 100$/ })
    const preview = within(panel).getByRole('region', { name: 'Search result preview' })
    within(preview).getByText(/^Reading tide tables/)

    await userEvent.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(() => expect(view.history.location.search).toContain('id='), { timeout: 10_000 })
    const id = new URLSearchParams(view.history.location.search).get('id') ?? ''
    await waitFor(async () => {
      const post = (await (
        await server.request(`/api/posts/${id}`, { headers: { cookie } })
      ).json()) as { meta: Record<string, unknown> }
      expect(post.meta['seoFocus']).toBe('tide tables')
    })
  }, 30_000)

  test('its settings are saved as the plugin’s, and a mistake is said before saving', async () => {
    open('/admin/settings?tab=plugin:seo:settings')
    const separator = await screen.findByLabelText('Separator', {}, { timeout: 5000 })
    await userEvent.selectOptions(separator, '|')
    await userEvent.type(screen.getByLabelText('X (Twitter) handle'), 'not valid!')
    await userEvent.click(screen.getByRole('button', { name: 'Save SEO settings' }))
    await screen.findByText(/^X \(Twitter\) handle: Use the handle/)

    await userEvent.clear(screen.getByLabelText('X (Twitter) handle'))
    await userEvent.type(screen.getByLabelText('X (Twitter) handle'), '@harbournotes')
    await userEvent.click(screen.getByLabelText('Authors’ pages'))
    await userEvent.click(screen.getByRole('button', { name: 'Save SEO settings' }))
    await screen.findByText('Saved')
    expect(await activeOptions()).toMatchObject({
      separator: '|',
      twitterHandle: '@harbournotes',
      noindex: { search: true, authors: true },
    })
  }, 30_000)
})
