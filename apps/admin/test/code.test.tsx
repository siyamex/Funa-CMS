import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from 'bun:test'
import type { AstDoc, AstNode, Role } from '@funa-cms/shared'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ADMIN, startTestServer, type TestServer } from '../../server/test/helpers'
import { createBrowser, htmlOf, openAdmin } from './browser'

/**
 * The site's own code in the admin: the HTML element and entrance animations in the page builder, a
 * page's CSS and the site's, all for super admins only, and moving a whole site with one file.
 */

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

const outline = () => screen.getByRole('navigation', { name: 'Page outline' })
const settings = () => screen.getByRole('region', { name: 'Element settings' })
const elements = () => screen.getByRole('region', { name: 'Elements' })
const canvas = () => document.querySelector('.builder-canvas') as HTMLElement
const panel = (name: string) => screen.getByRole('region', { name })

const find = (doc: AstDoc, type: string): AstNode | undefined => {
  let found: AstNode | undefined
  const walk = (nodes: readonly AstNode[]) => {
    for (const node of nodes) {
      if (!found && node.type === type) found = node
      walk(node.content ?? [])
    }
  }
  walk(doc.content)
  return found
}
const saved = async (id: string) => {
  const response = await server.request(`/api/posts/${id}`, {
    headers: { cookie: cookies.super_admin },
  })
  return (await response.json()) as {
    contentAst: AstDoc
    contentHtml: string
    meta: Record<string, unknown>
  }
}

describe('code in the page builder', () => {
  let pageId = ''

  test('a super admin adds an HTML element, an animation and the page’s CSS', async () => {
    const view = openAdmin(browserAs('super_admin'), '/admin/content/page/edit')
    await userEvent.type(await screen.findByLabelText('Title'), 'With code')
    await userEvent.click(screen.getByRole('button', { name: 'Design' }))
    await within(outline()).findByRole('button', { name: /^Heading 2/ })

    await userEvent.click(within(elements()).getByRole('button', { name: /^HTML/ }))
    await within(outline()).findByRole('button', { name: 'HTML' })
    expect(within(canvas()).getByText('Add code in the settings')).toBeTruthy()
    const code = within(settings()).getByLabelText('Code') as HTMLTextAreaElement
    expect(code.readOnly).toBe(false)
    await userEvent.click(code)
    await userEvent.paste('<div id="w">Widget</div><script>w.textContent = "Ran"</script>')
    // Shown as code, never run here.
    await waitFor(() =>
      expect(canvas().querySelector('.of-html--code pre')?.textContent).toBe(
        '<div id="w">Widget</div><script>w.textContent = "Ran"</script>',
      ),
    )
    expect(canvas().querySelector('iframe')).toBeNull()
    expect(canvas().querySelector('#w')).toBeNull()

    const height = within(settings()).getByLabelText('Height, in pixels') as HTMLInputElement
    await userEvent.clear(height)
    await userEvent.type(height, '20')
    expect(within(settings()).getByText('From 40 to 2000 pixels')).toBeTruthy()
    await userEvent.type(height, '0')
    await userEvent.type(within(settings()).getByLabelText('What it is'), 'Booking widget')
    await within(outline()).findByRole('button', { name: 'HTML: Booking widget' })

    // The heading rises into place.
    await userEvent.click(within(outline()).getByRole('button', { name: /^Heading 2/ }))
    await userEvent.click(within(settings()).getByRole('tab', { name: 'Settings' }))
    await userEvent.selectOptions(
      within(settings()).getByLabelText('As it scrolls into view'),
      'rise',
    )

    const css = within(panel('Custom CSS')).getByLabelText(
      'Styles for this page alone, after the site’s own.',
    )
    await userEvent.click(css)
    await userEvent.paste('h2 { color: teal }')
    expect(within(panel('Custom CSS')).getByText('18 of 20,000 characters')).toBeTruthy()

    await userEvent.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(() => expect(view.history.location.search).toContain('id='), {
      timeout: 10_000,
    })
    pageId = new URLSearchParams(view.history.location.search).get('id') ?? ''
    await waitFor(async () => {
      const post = await saved(pageId)
      expect(find(post.contentAst, 'html')?.attrs).toEqual({
        code: '<div id="w">Widget</div><script>w.textContent = "Ran"</script>',
        height: 200,
        title: 'Booking widget',
      })
      expect(find(post.contentAst, 'heading')?.attrs?.['design']).toEqual({ animation: 'rise' })
      expect(post.meta['css']).toBe('h2 { color: teal }')
      expect(post.contentHtml).toContain('<iframe srcdoc=')
      expect(post.contentHtml).toContain('of-anim of-anim--rise')
    })
  }, 60_000)

  test('an editor sees the code, but can’t add or change it', async () => {
    openAdmin(browserAs('editor'), `/admin/content/page/edit?id=${pageId}`)
    await screen.findByDisplayValue('With code')
    await userEvent.click(screen.getByRole('button', { name: 'Design' }))
    await within(outline()).findByRole('button', { name: 'HTML: Booking widget' })
    expect(htmlOf(within(elements()).queryByRole('button', { name: /^HTML/ }))).toBeNull()

    await userEvent.click(within(outline()).getByRole('button', { name: 'HTML: Booking widget' }))
    const code = within(settings()).getByLabelText('Code') as HTMLTextAreaElement
    expect(code.readOnly).toBe(true)
    expect(
      within(settings()).getByText(
        'Only a super admin can change the code. You can still move this element or take it away.',
      ),
    ).toBeTruthy()
    const css = within(panel('Custom CSS')).getByLabelText(
      'Styles for this page alone, after the site’s own.',
    ) as HTMLTextAreaElement
    expect(css.readOnly).toBe(true)
    expect(css.value).toBe('h2 { color: teal }')
    expect(
      within(panel('Custom CSS')).getByText('Only a super admin can change this.'),
    ).toBeTruthy()
  }, 30_000)

  test('a page with no CSS shows an editor no CSS box at all', async () => {
    openAdmin(browserAs('editor'), '/admin/content/page/edit')
    await screen.findByLabelText('Title')
    await screen.findByRole('region', { name: 'Search engines' })
    expect(htmlOf(screen.queryByRole('region', { name: 'Custom CSS' }))).toBeNull()
  })
})

describe('the site’s CSS', () => {
  test('a super admin sets it under Theme', async () => {
    openAdmin(browserAs('super_admin'), '/admin/theme?tab=css')
    // The editor's group is named Custom CSS too; the card inside it is the last.
    const headings = await screen.findAllByRole(
      'heading',
      { name: 'Custom CSS' },
      { timeout: 10_000 },
    )
    const section = headings.at(-1)?.closest('section') as HTMLElement
    const box = await within(section).findByRole('textbox', {}, { timeout: 10_000 })
    await userEvent.click(box)
    await userEvent.paste('body { --brand: teal }')
    await userEvent.click(within(section).getByRole('button', { name: 'Save the CSS' }))
    await within(section).findByText('Saved')
    const response = await server.request('/api/settings/site.css', {
      headers: { cookie: cookies.super_admin },
    })
    expect(((await response.json()) as { value: unknown }).value).toEqual({
      css: 'body { --brand: teal }',
    })
  })
})

describe('import and export', () => {
  test('a super admin downloads the site, and brings it back in', async () => {
    let downloaded = ''
    const click = spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      downloaded = this.download
    })
    try {
      openAdmin(browserAs('super_admin'), '/admin/import')
      await screen.findByRole('heading', { name: 'Import and export' })
      await userEvent.click(screen.getByRole('button', { name: 'Download the export' }))
      await screen.findByText('Downloaded', {}, { timeout: 10_000 })
      expect(downloaded).toMatch(/^site-export-\d{4}-\d{2}-\d{2}\.json$/)
    } finally {
      click.mockRestore()
    }

    const exported = await server.request('/api/export/site', {
      headers: { cookie: cookies.super_admin },
    })
    const file = new File([await exported.text()], 'site.json', { type: 'application/json' })
    const site = screen.getByRole('region', { name: 'Import another site' })
    await userEvent.upload(within(site).getByLabelText('Site export file'), file)
    await userEvent.click(within(site).getByLabelText(/^Bring in files/))
    await userEvent.click(within(site).getByRole('button', { name: 'Import the site' }))
    const report = await screen.findByRole(
      'region',
      { name: 'Site import report' },
      { timeout: 20_000 },
    )
    expect(within(report).getByRole('status').textContent).toBe(
      'Imported from http://localhost:3000.',
    )
    expect(within(report).getByRole('row', { name: /^Posts and pages/ }).textContent).toMatch(
      /0 imported, \d+ already here/,
    )
  }, 60_000)

  test('a file that isn’t a site export is refused with the reason', async () => {
    openAdmin(browserAs('super_admin'), '/admin/import')
    await userEvent.upload(
      await screen.findByLabelText('Site export file'),
      new File(['not json'], 'notes.json', { type: 'application/json' }),
    )
    await userEvent.click(screen.getByRole('button', { name: 'Import the site' }))
    expect((await screen.findByRole('alert', {}, { timeout: 10_000 })).textContent).toBe(
      'This file can’t be read as a site export. Choose the .json file the old site exported.',
    )
  })

  test('editors see neither', async () => {
    openAdmin(browserAs('editor'), '/admin/import')
    await screen.findByText('Your role doesn’t include importing content.')
    const nav = screen.getByRole('navigation', { name: 'Admin' })
    expect(htmlOf(within(nav).queryByRole('link', { name: 'Import and export' }))).toBeNull()
  })
})
