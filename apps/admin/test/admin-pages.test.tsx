import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { definePlugin, SDK_API_VERSION } from '@funa-cms/core-sdk'
import { defineAdminPlugin } from '@funa-cms/core-sdk/admin'
import { newId, type Role, THEMES_PATH } from '@funa-cms/shared'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ADMIN, startTestServer, type TestServer } from '../../server/test/helpers'
import { createBrowser, htmlOf, openAdmin } from './browser'

afterEach(() => {
  cleanup()
  document.documentElement.dir = 'ltr'
})

let server: TestServer
const cookies = {} as Record<Role, string>

const helloPlugin = definePlugin({
  slug: 'hello',
  name: 'Hello',
  version: '1.0.0',
  apiVersion: SDK_API_VERSION,
  setup() {},
})

const quietColors = (background: string, accent: string) => ({
  background,
  text: '#111111',
  muted: '#666666',
  surface: '#eeeeee',
  border: '#dddddd',
  accent,
  onAccent: '#ffffff',
  contrast: '#111111',
  onContrast: '#ffffff',
})

/** Stands in for the website, which lists the installed themes. Switched off to test its absence. */
let siteUp = true
const site = {
  render: async (request: Request) => {
    if (!siteUp) return new Response('The website is not available right now.', { status: 502 })
    if (new URL(request.url).pathname !== THEMES_PATH)
      return new Response('Not found', { status: 404 })
    return Response.json({
      themes: [
        {
          slug: 'default',
          name: 'Default',
          version: '1.0.0',
          description: 'Plain and readable.',
          menus: { primary: 'Main menu', footer: 'Footer' },
        },
        {
          slug: 'quiet',
          name: 'Quiet',
          version: '2.1.0',
          description: null,
          menus: {},
          style: {
            palettes: [
              { id: 'day', label: 'Day', colors: quietColors('#ffffff', '#225588'), dark: null },
              {
                id: 'dusk',
                label: 'Dusk',
                colors: quietColors('#101018', '#ffaa33'),
                dark: quietColors('#000000', '#ffaa33'),
              },
            ],
            fonts: [
              {
                id: 'sans',
                label: 'Sans',
                heading: 'system-ui, sans-serif',
                body: 'system-ui, sans-serif',
              },
              { id: 'serif', label: 'Serif', heading: 'Georgia, serif', body: 'Georgia, serif' },
            ],
          },
        },
      ],
    })
  },
}

beforeAll(async () => {
  server = await startTestServer('libsql', {}, { installedPlugins: [helloPlugin], site })
  await server.setUp()
  cookies.super_admin = await server.signIn(ADMIN.email, ADMIN.password)
  for (const role of ['editor', 'author'] as const)
    cookies[role] = (await server.userWithRole(role)).cookie
})
afterAll(() => server.stop())

const browserAs = (role: Role, cookie = cookies[role]) => {
  const browser = createBrowser(server)
  const [name = '', value = ''] = cookie.split('=')
  browser.cookies.set(name, value)
  return browser
}

const api = async <T,>(method: string, path: string, role: Role, body?: unknown): Promise<T> => {
  const response = await server.request(path, {
    method,
    headers: {
      cookie: cookies[role],
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  if (!response.ok)
    throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`)
  return (response.status === 204 ? undefined : await response.json()) as T
}

const setting = <T,>(key: string) =>
  api<{ value: T }>('GET', `/api/settings/${key}`, 'super_admin').then((result) => result.value)

describe('users', () => {
  test('an admin adds a user, changes their role, bans them and sets a password', async () => {
    const email = `new-${newId().slice(-6).toLowerCase()}@example.com`
    openAdmin(browserAs('super_admin'), '/admin/users')
    await screen.findByRole('table')
    await userEvent.click(screen.getByRole('button', { name: 'Add user' }))
    let dialog = await screen.findByRole('dialog')
    await userEvent.type(within(dialog).getByLabelText('Name'), 'Nadia')
    await userEvent.type(within(dialog).getByLabelText('Email'), email)
    await userEvent.type(within(dialog).getByLabelText('Password'), 'short')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add user' }))
    await within(dialog).findByText(/at least 10 characters/)
    await userEvent.clear(within(dialog).getByLabelText('Password'))
    await userEvent.type(within(dialog).getByLabelText('Password'), 'a long enough password')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add user' }))
    const table = screen.getByRole('table')
    await within(table).findByText(email)

    await userEvent.click(within(table).getByRole('button', { name: 'Edit Nadia' }))
    dialog = await screen.findByRole('dialog')
    await userEvent.selectOptions(within(dialog).getByLabelText('Role'), 'editor')
    await userEvent.click(within(dialog).getByLabelText(/Banned/))
    await userEvent.type(within(dialog).getByLabelText(/Reason/), 'Testing bans')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }))
    await within(dialog).findByText('Saved.')
    const { items } = await api<{
      items: { email: string; role: string; banned: boolean; banReason: string }[]
    }>('GET', `/api/users?search=${encodeURIComponent(email)}`, 'super_admin')
    expect(items.map(({ role, banned, banReason }) => ({ role, banned, banReason }))).toEqual([
      { role: 'editor', banned: true, banReason: 'Testing bans' },
    ])

    await userEvent.type(within(dialog).getByLabelText('New password'), 'another long password')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Set password' }))
    await within(dialog).findByText(/Password changed/)
  })

  test('your own account can’t be banned or deleted from here', async () => {
    openAdmin(browserAs('super_admin'), '/admin/users')
    const table = await screen.findByRole('table')
    const row = (await within(table).findByText('(you)')).closest('tr') as HTMLElement
    await userEvent.click(within(row).getByRole('button', { name: /Edit/ }))
    const dialog = await screen.findByRole('dialog')
    expect((within(dialog).getByLabelText(/Banned/) as HTMLInputElement).disabled).toBe(true)
    expect(htmlOf(within(dialog).queryByRole('button', { name: 'Delete user' }))).toBeNull()
  })

  test('deleting someone who wrote posts asks who should get them', async () => {
    const leaving = await server.userWithRole('author')
    const name = 'author'
    await server.request('/api/posts', {
      method: 'POST',
      headers: { cookie: leaving.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({
        type: 'post',
        slug: newId().toLowerCase(),
        title: 'Left behind',
        contentAst: { type: 'doc', content: [] },
      }),
    })
    const editors = await api<{ items: { id: string; name: string }[] }>(
      'GET',
      '/api/users?role=editor',
      'super_admin',
    )
    // Banned people can't inherit posts, and an earlier test banned one editor.
    const heir = editors.items.find((user) => !(user as { banned?: boolean }).banned)
    if (!heir) throw new Error('No editor to inherit')

    const { email } = await api<{ email: string }>('GET', `/api/users/${leaving.id}`, 'super_admin')
    openAdmin(browserAs('super_admin'), `/admin/users`)
    const table = await screen.findByRole('table')
    await userEvent.type(screen.getByLabelText('Search users'), email)
    await userEvent.click(screen.getByRole('button', { name: 'Search' }))
    await waitFor(() => expect(within(table).getAllByRole('row').length).toBe(2))
    await userEvent.click(within(table).getByRole('button', { name: `Edit ${name}` }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete user' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete permanently' }))
    await within(dialog).findByText(/has 1 post/)
    await userEvent.type(within(dialog).getByLabelText('Give their posts to'), heir.name)
    await userEvent.click(
      await within(dialog).findByRole('button', { name: new RegExp(heir.name) }),
    )
    await waitFor(() => expect(htmlOf(screen.queryByRole('dialog'))).toBeNull())

    const gone = await server.request(`/api/users/${leaving.id}`, {
      headers: { cookie: cookies.super_admin },
    })
    expect(gone.status).toBe(404)
    const { items } = await api<{ items: { authorId: string; title: string }[] }>(
      'GET',
      '/api/posts?order=updated&search=Left%20behind',
      'super_admin',
    )
    expect(items.map((item) => item.authorId)).toEqual([heir.id])
  })

  test('editors see the list but change nothing', async () => {
    openAdmin(browserAs('editor'), '/admin/users')
    const table = await screen.findByRole('table')
    await within(table).findByText(ADMIN.email)
    expect(htmlOf(screen.queryByRole('button', { name: 'Add user' }))).toBeNull()
    expect(within(table).queryAllByRole('button')).toEqual([])
  })
})

describe('settings', () => {
  test('the site’s title and direction are saved, and the admin follows them', async () => {
    openAdmin(browserAs('super_admin'), '/admin/settings')
    const title = await screen.findByLabelText('Site title')
    await userEvent.clear(title)
    await userEvent.type(title, 'Field Notes')
    await userEvent.selectOptions(screen.getByLabelText('Text direction'), 'rtl')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText('Saved')
    expect(await setting<{ title: string; direction: string }>('site.general')).toMatchObject({
      title: 'Field Notes',
      direction: 'rtl',
    })
    await waitFor(() => expect(document.documentElement.dir).toBe('rtl'))

    // Passes the browser's own checks, but not the site's rules for language codes.
    await userEvent.selectOptions(screen.getByLabelText('Text direction'), 'ltr')
    const language = screen.getByLabelText('Language')
    await userEvent.clear(language)
    await userEvent.type(language, 'not a language!')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect((await screen.findByRole('alert')).textContent).toContain('locale')
    expect((await setting<{ direction: string }>('site.general')).direction).toBe('rtl')
    await userEvent.clear(language)
    await userEvent.type(language, 'en')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(async () =>
      expect((await setting<{ direction: string }>('site.general')).direction).toBe('ltr'),
    )
  })

  test('menus nest links and pages, and refuse unsafe links', async () => {
    const pageTitle = `Contact ${newId().slice(-4)}`
    await api('POST', '/api/posts', 'super_admin', {
      type: 'page',
      slug: newId().toLowerCase(),
      title: pageTitle,
      contentAst: { type: 'doc', content: [] },
      status: 'published',
      publishedAt: '2020-01-01T00:00:00Z',
    })
    openAdmin(browserAs('super_admin'), '/admin/settings?tab=menus')
    await screen.findByLabelText('Link text')
    const add = async (label: string, url: string) => {
      await userEvent.type(screen.getByLabelText('Link text'), label)
      await userEvent.type(screen.getByLabelText('Address'), url)
      await userEvent.click(screen.getByRole('button', { name: 'Add link' }))
    }
    await add('Bad', 'javascript:alert(1)')
    await screen.findByText(/Links can only be/)
    await userEvent.clear(screen.getByLabelText('Link text'))
    await userEvent.clear(screen.getByLabelText('Address'))
    await add('Blog', 'https://example.com/blog')
    await add('Archive', '/archive')

    await userEvent.type(screen.getByLabelText(/Search published pages/), pageTitle)
    await userEvent.click(await screen.findByRole('button', { name: pageTitle }))

    // Archive goes under Blog, and the page moves to the top.
    await userEvent.click(screen.getByRole('button', { name: 'Move Archive in' }))
    await userEvent.click(screen.getByRole('button', { name: `Move ${pageTitle} up` }))
    await userEvent.click(screen.getByRole('button', { name: 'Save menus' }))
    await screen.findByText('Saved')

    const menus =
      await setting<Record<string, { label: string; children: { label: string }[] }[]>>('nav.menus')
    expect(
      (menus['primary'] ?? []).map((entry) => [
        entry.label,
        entry.children.map((child) => child.label),
      ]),
    ).toEqual([
      [pageTitle, []],
      ['Blog', ['Archive']],
    ])
  })

  test('the themes are shown with the one in use, and another is activated after asking', async () => {
    // Options belong to a theme, so they go when it does.
    await api('PUT', '/api/settings/theme.active', 'super_admin', {
      value: { slug: 'default', options: { accent: 'teal' } },
    })
    openAdmin(browserAs('super_admin'), '/admin/theme')
    const current = await screen.findByRole('region', { name: 'The theme in use' })
    expect(within(current).getByRole('heading', { name: 'Default' })).toBeTruthy()
    const card = screen.getByRole('listitem', { name: 'Default' })
    await within(card).findByText('Plain and readable.')
    within(card).getByText('Menus: Main menu, Footer')
    within(card).getByText('Active')
    await userEvent.click(screen.getByRole('button', { name: 'Activate Quiet' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Activate' }))
    await screen.findByText('Saved. The site uses Quiet now.')
    expect(await setting('theme.active')).toEqual({ slug: 'quiet', options: {} })
    await api('PUT', '/api/settings/theme.active', 'super_admin', {
      value: { slug: 'default', options: {} },
    })
  })

  test('a theme’s palette, accent and fonts are chosen in the editor, and go when it does', async () => {
    await api('PUT', '/api/settings/theme.active', 'super_admin', {
      value: { slug: 'default', options: {} },
    })
    // Previewed from the gallery: tried unsaved, with its own look.
    openAdmin(browserAs('super_admin'), '/admin/theme/edit?theme=quiet')
    await screen.findByText('Trying it out: not on your site yet')
    // Colours are under Styles, beside the theme's sections.
    await userEvent.click(screen.getByRole('tab', { name: 'Styles' }))
    await userEvent.click(screen.getByRole('button', { name: 'Colours' }))
    // The theme's first palette and pairing are where it starts.
    expect(((await screen.findByRole('radio', { name: /Day/ })) as HTMLInputElement).checked).toBe(
      true,
    )
    await userEvent.click(screen.getByRole('radio', { name: /Dusk/ }))
    await screen.findAllByText('With a dark version')
    fireEvent.input(screen.getByLabelText('Accent colour'), { target: { value: '#00aa55' } })
    await userEvent.click(screen.getByRole('button', { name: 'Fonts' }))
    expect((screen.getByRole('radio', { name: /^Serif/ }) as HTMLInputElement).checked).toBe(false)
    await userEvent.click(screen.getByRole('radio', { name: /^Serif/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText('Saved')
    expect(await setting('theme.active')).toEqual({
      slug: 'quiet',
      options: { palette: 'dusk', font: 'serif', accent: '#00aa55' },
    })

    // Back to the palette's own accent, after trying one of the ready-made ones.
    await userEvent.click(screen.getByRole('button', { name: 'Colours' }))
    await userEvent.click(screen.getByRole('button', { name: 'Teal accent' }))
    await userEvent.click(screen.getByRole('button', { name: 'Use the palette’s accent' }))
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(async () =>
      expect(await setting('theme.active')).toEqual({
        slug: 'quiet',
        options: { palette: 'dusk', font: 'serif' },
      }),
    )

    // Another theme starts afresh, and the default theme here offers no choices.
    await userEvent.click(screen.getByRole('button', { name: 'Theme' }))
    await userEvent.click(screen.getByRole('radio', { name: /Default/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Colours' }))
    expect(htmlOf(screen.queryByRole('radio', { name: /Dusk/ }))).toBeNull()
    await screen.findByText(/doesn’t offer colour or font choices/)
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(async () =>
      expect(await setting('theme.active')).toEqual({ slug: 'default', options: {} }),
    )
  })

  test('text size, width, spacing, corners, buttons and light or dark are chosen for any theme', async () => {
    await api('PUT', '/api/settings/theme.active', 'super_admin', {
      value: { slug: 'default', options: {} },
    })
    openAdmin(browserAs('super_admin'), '/admin/theme/edit?panel=fonts')
    await userEvent.click(await screen.findByRole('radio', { name: 'Larger' }))
    await userEvent.click(screen.getByRole('button', { name: 'Spacing & shape' }))
    await userEvent.click(await screen.findByRole('radio', { name: 'Full width' }))
    await userEvent.click(screen.getByRole('radio', { name: 'Roomy' }))
    await userEvent.click(screen.getByRole('radio', { name: 'Round' }))
    await userEvent.click(screen.getByRole('radio', { name: 'Pill' }))
    await screen.findByText('Not saved yet')

    // Undo takes back the last change, and redo puts it back.
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect((screen.getByRole('radio', { name: 'Pill' }) as HTMLInputElement).checked).toBe(false)
    await userEvent.click(screen.getByRole('button', { name: 'Redo' }))
    expect((screen.getByRole('radio', { name: 'Pill' }) as HTMLInputElement).checked).toBe(true)

    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText('Saved')
    expect(await setting('theme.active')).toEqual({
      slug: 'default',
      options: {
        textSize: 'large',
        width: 'full',
        spacing: 'roomy',
        corners: 'round',
        buttons: 'pill',
      },
    })

    // Back to the theme's own: the choice leaves the options rather than being stored.
    await userEvent.click(screen.getByRole('button', { name: 'Fonts' }))
    await userEvent.click(screen.getAllByRole('radio', { name: 'The theme’s' })[0] as HTMLElement)
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(async () =>
      expect(await setting('theme.active')).toEqual({
        slug: 'default',
        options: { width: 'full', spacing: 'roomy', corners: 'round', buttons: 'pill' },
      }),
    )
    await api('PUT', '/api/settings/theme.active', 'super_admin', {
      value: { slug: 'default', options: {} },
    })
  })

  test('discarding changes goes back to what’s saved, and old addresses still work', async () => {
    openAdmin(browserAs('super_admin'), '/admin/settings?tab=appearance')
    await screen.findByRole('heading', { name: 'Theme', level: 1 })
    cleanup()

    openAdmin(browserAs('super_admin'), '/admin/theme?tab=design')
    await userEvent.click(await screen.findByRole('button', { name: 'Spacing & shape' }))
    await userEvent.click(await screen.findByRole('radio', { name: 'Compact' }))
    await userEvent.click(screen.getByRole('button', { name: 'Discard changes' }))
    expect(htmlOf(screen.queryByText('Not saved yet'))).toBeNull()
    expect((screen.getByRole('radio', { name: 'Compact' }) as HTMLInputElement).checked).toBe(false)
  })

  test('a theme that isn’t installed, or a website that can’t be reached, is said plainly', async () => {
    await api('PUT', '/api/settings/theme.active', 'super_admin', {
      value: { slug: 'gone', options: {} },
    })
    try {
      openAdmin(browserAs('super_admin'), '/admin/theme')
      const warning = await screen.findByRole('alert')
      expect(warning.textContent).toContain('“gone”, which isn’t installed')
      cleanup()

      siteUp = false
      openAdmin(browserAs('super_admin'), '/admin/theme')
      expect((await screen.findByRole('alert')).textContent).toContain('can’t be reached')
      expect((screen.getByLabelText('Theme') as HTMLInputElement).value).toBe('gone')
    } finally {
      siteUp = true
      await api('PUT', '/api/settings/theme.active', 'super_admin', {
        value: { slug: 'default', options: {} },
      })
    }
  })

  test('the menus editor offers the theme’s menu locations by name', async () => {
    openAdmin(browserAs('super_admin'), '/admin/settings?tab=menus')
    await screen.findByRole('option', { name: 'Footer (footer)' })
    expect(htmlOf(screen.getByRole('option', { name: 'Main menu (primary)' }))).toContain('primary')
  })

  test('comment rules, image sizes and the cache', async () => {
    openAdmin(browserAs('super_admin'), '/admin/settings?tab=comments')
    await userEvent.click(await screen.findByLabelText(/Only signed-in people/))
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText('Saved')
    expect(await setting('comments.policy')).toEqual({
      requireSignIn: true,
      holdForModeration: true,
    })
    cleanup()

    openAdmin(browserAs('super_admin'), '/admin/settings?tab=media')
    const widths = await screen.findByLabelText('Widths')
    await userEvent.clear(widths)
    await userEvent.type(widths, '480, 960')
    await userEvent.click(screen.getByLabelText('AVIF'))
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText('Saved')
    expect(await setting('media.images')).toEqual({
      widths: [480, 960],
      formats: ['webp'],
      quality: 75,
    })
    cleanup()

    openAdmin(browserAs('super_admin'), '/admin/settings?tab=cache')
    await userEvent.click(await screen.findByRole('button', { name: 'Empty the cache' }))
    await screen.findByText('Emptied')
  })

  test('plugins can add their own settings tab', async () => {
    const plugin = defineAdminPlugin({
      slug: 'hello',
      setup({ slots }) {
        slots.addFill('settings:tabs', {
          id: 'hello-settings',
          meta: { label: 'Hello' },
          component: () => <p>Hello’s own settings</p>,
        })
      },
    })
    const browser = createBrowser(server, {
      rewrite: (path, body) =>
        path === '/api/me' ? { ...(body as object), plugins: ['hello'] } : body,
    })
    const [name = '', value = ''] = cookies.super_admin.split('=')
    browser.cookies.set(name, value)
    openAdmin(browser, '/admin/settings', [plugin])
    await userEvent.click(await screen.findByRole('tab', { name: 'Hello' }))
    await screen.findByText('Hello’s own settings')
  })

  test('only super admins see settings, plugins and users’ controls', async () => {
    const view = openAdmin(browserAs('editor'))
    const nav = await screen.findByRole('navigation', { name: 'Admin' })
    await within(nav).findByRole('link', { name: 'Users' })
    expect(htmlOf(within(nav).queryByRole('link', { name: 'Settings' }))).toBeNull()
    expect(htmlOf(within(nav).queryByRole('link', { name: 'Plugins' }))).toBeNull()
    await view.history.push('/admin/settings')
    await screen.findByText('Your role doesn’t include changing the site’s settings.')
    await view.history.push('/admin/plugins')
    await screen.findByText('Your role doesn’t include managing plugins.')
  })
})

describe('plugins and your profile', () => {
  test('an installed plugin is turned on and off', async () => {
    openAdmin(browserAs('super_admin'), '/admin/plugins')
    const toggle = await screen.findByRole('checkbox', { name: 'Turn on Hello' })
    await userEvent.click(toggle)
    await waitFor(async () =>
      expect(await setting('plugins.active')).toEqual([{ slug: 'hello', options: {} }]),
    )
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Turn off Hello' }))
    await waitFor(async () => expect(await setting('plugins.active')).toEqual([]))
  })

  test('you can rename yourself and change your password', async () => {
    const email = `self-${newId().slice(-6).toLowerCase()}@example.com`
    await api('POST', '/api/users', 'super_admin', {
      name: 'Old Name',
      email,
      password: 'the first password',
      role: 'author',
    })
    const cookie = await server.signIn(email, 'the first password')
    openAdmin(browserAs('author', cookie), '/admin/profile')
    const nameBox = await screen.findByLabelText('Name shown on your posts')
    await userEvent.clear(nameBox)
    await userEvent.type(nameBox, 'New Name')
    await userEvent.click(screen.getByRole('button', { name: 'Save name' }))
    // The top bar's account menu shows the new name.
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Your account' }).textContent).toContain(
        'New Name',
      ),
    )

    // A mismatched confirmation is caught before anything is sent.
    await userEvent.type(screen.getByLabelText('Current password'), 'the first password')
    await userEvent.type(screen.getByLabelText('New password'), 'the second password')
    await userEvent.type(screen.getByLabelText('Confirm new password'), 'the third password')
    await userEvent.click(screen.getByRole('button', { name: 'Change password' }))
    expect((await screen.findByRole('alert')).textContent).toContain('don’t match')
    await server.signIn(email, 'the first password')
    await userEvent.clear(screen.getByLabelText('Current password'))
    await userEvent.clear(screen.getByLabelText('New password'))
    await userEvent.clear(screen.getByLabelText('Confirm new password'))

    await userEvent.type(screen.getByLabelText('Current password'), 'not my password')
    await userEvent.type(screen.getByLabelText('New password'), 'the second password')
    await userEvent.type(screen.getByLabelText('Confirm new password'), 'the second password')
    await userEvent.click(screen.getByRole('button', { name: 'Change password' }))
    await screen.findByRole('alert')
    await userEvent.clear(screen.getByLabelText('Current password'))
    await userEvent.type(screen.getByLabelText('Current password'), 'the first password')
    await userEvent.click(screen.getByRole('button', { name: 'Change password' }))
    await screen.findByText('Password changed')
    await server.signIn(email, 'the second password')
    await expect(server.signIn(email, 'the first password')).rejects.toThrow()
  })
})
