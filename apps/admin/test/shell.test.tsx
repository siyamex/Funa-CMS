import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { defineAdminPlugin } from '@funa-cms/core-sdk/admin'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ADMIN, SETUP_TOKEN, startTestServer, type TestServer } from '../../server/test/helpers'
import { safeRedirect } from '../src/redirect'
import { createBrowser, htmlOf, openAdmin } from './browser'

const Widget = ({ text }: { text: string }) => <p>{text}</p>

afterEach(() => {
  cleanup()
  document.documentElement.dir = 'ltr'
  document.documentElement.lang = 'en'
})

const fill = async (label: RegExp | string, value: string) => {
  const input = screen.getByLabelText(label)
  await userEvent.clear(input)
  if (value) await userEvent.type(input, value)
}

describe('first run', () => {
  let server: TestServer
  beforeAll(async () => {
    server = await startTestServer('libsql')
  })
  afterAll(() => server.stop())

  test('a fresh site asks for setup, refuses a wrong token, then signs the new admin in', async () => {
    const browser = createBrowser(server)
    const view = openAdmin(browser)
    await screen.findByRole('heading', { name: 'Set up your site' })

    await fill('Setup token', 'wrong-token-wrong-token')
    await fill(/Site title/, 'Field Notes')
    await fill('Your name', ADMIN.name)
    await fill('Email', ADMIN.email)
    await fill('Password', ADMIN.password)
    await fill('Confirm password', 'something else')
    expect(screen.getByText('The passwords don’t match')).toBeTruthy()
    await fill('Confirm password', ADMIN.password)

    await userEvent.click(screen.getByRole('button', { name: 'Create account' }))
    expect((await screen.findByRole('alert')).textContent).toContain(
      'The setup token is not correct',
    )

    await fill('Setup token', SETUP_TOKEN)
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }))
    await screen.findByRole('heading', { name: 'Dashboard' })
    expect(screen.getByText(/Signed in as Ada, Super admin/)).toBeTruthy()
    expect(browser.cookies.size).toBeGreaterThan(0)
    await waitFor(() => expect(document.title).toBe('Field Notes admin'))

    // Setup is over, so its page sends you on.
    await view.history.push('/admin/setup')
    await screen.findByRole('heading', { name: 'Dashboard' })
  })
})

describe('signing in and out', () => {
  let server: TestServer
  beforeAll(async () => {
    server = await startTestServer('libsql')
    await server.setUp()
  })
  afterAll(() => server.stop())

  test('the admin asks for a sign-in, refuses a wrong password, then lets you in', async () => {
    const view = openAdmin(createBrowser(server))
    await screen.findByRole('heading', { name: 'Sign in' })
    expect(view.history.location.pathname).toBe('/admin/sign-in')

    await fill('Email', ADMIN.email)
    await fill('Password', 'not the password')
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    expect((await screen.findByRole('alert')).textContent?.toLowerCase()).toContain('invalid')

    await fill('Password', ADMIN.password)
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    await screen.findByRole('heading', { name: 'Dashboard' })
    expect(view.history.location.pathname).toBe('/admin/')
  })

  test('a crafted link cannot send you to another site after signing in', async () => {
    const view = openAdmin(createBrowser(server), '/admin/sign-in?redirect=%2F%2Fevil.example%2F')
    await screen.findByRole('heading', { name: 'Sign in' })
    await fill('Email', ADMIN.email)
    await fill('Password', ADMIN.password)
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    await screen.findByRole('heading', { name: 'Dashboard' })
    expect(view.history.location.href).toBe('/admin/')
  })

  test('a reader signing in to comment goes back to the post, and only within the site', async () => {
    const visited: string[] = []
    const location = window.location as Location & { assign: (url: string) => void }
    const original = location.assign
    location.assign = (url: string) => {
      visited.push(url)
    }
    try {
      for (const [asked, expected] of [
        ['%2F2025%2F03%2Fhello%23respond', '/2025/03/hello#respond'],
        ['%2F%2Fevil.example%2F', '/'],
      ] as const) {
        openAdmin(createBrowser(server), `/admin/sign-in?return=${asked}`)
        await screen.findByRole('heading', { name: 'Sign in' })
        await fill('Email', ADMIN.email)
        await fill('Password', ADMIN.password)
        await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
        await waitFor(() => expect(visited.at(-1)).toBe(expected))
        cleanup()
      }
    } finally {
      location.assign = original
    }
  })

  test('signing out ends the session and returns to sign-in', async () => {
    const browser = createBrowser(server)
    await browser.api.request('/api/auth/sign-in/email', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: ADMIN.email, password: ADMIN.password }),
    })
    openAdmin(browser)
    await screen.findByRole('heading', { name: 'Dashboard' })

    await userEvent.click(screen.getByRole('button', { name: 'Your account' }))
    expect(screen.getByText(ADMIN.email)).toBeTruthy()
    expect(screen.getByText('Super admin')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }))
    await screen.findByRole('heading', { name: 'Sign in' })
    const me = await browser.api.request('/api/me')
    expect(await me.json()).toBeNull()
  })

  test('a subscriber is told the admin isn’t for them, and can sign out', async () => {
    const subscriber = await server.userWithRole('subscriber')
    const browser = createBrowser(server)
    const [name = '', value = ''] = subscriber.cookie.split('=')
    browser.cookies.set(name, value)
    openAdmin(browser)
    await screen.findByRole('heading', { name: 'No access to the admin' })
    expect(htmlOf(screen.queryByRole('navigation', { name: 'Admin' }))).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }))
    await screen.findByRole('heading', { name: 'Sign in' })
  })

  test('an unknown page says so', async () => {
    const browser = createBrowser(server)
    const [name = '', value = ''] = (await server.signIn(ADMIN.email, ADMIN.password)).split('=')
    browser.cookies.set(name, value)
    openAdmin(browser, '/admin/no-such-page')
    await screen.findByRole('heading', { name: 'Page not found' })
  })
})

describe('the menu, the top bar and search', () => {
  let server: TestServer
  let cookie = ''
  beforeAll(async () => {
    server = await startTestServer('libsql')
    await server.setUp()
    cookie = await server.signIn(ADMIN.email, ADMIN.password)
  })
  afterAll(() => server.stop())

  const signedIn = () => {
    const browser = createBrowser(server)
    const [name = '', value = ''] = cookie.split('=')
    browser.cookies.set(name, value)
    return browser
  }
  const api = async <T,>(method: string, path: string, body?: unknown): Promise<T> => {
    const response = await server.request(path, {
      method,
      headers: { cookie, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    if (!response.ok) throw new Error(`${method} ${path}: ${response.status}`)
    return (await response.json()) as T
  }

  /** Opens one of the top bar's menus and gives back its panel. */
  const openMenu = async (name: string) => {
    const button = screen.getByRole('button', { name })
    await userEvent.click(button)
    const panel = document.getElementById(button.getAttribute('aria-controls') ?? '')
    if (!panel) throw new Error(`${name} didn't open`)
    return panel
  }

  afterEach(() => {
    try {
      localStorage.removeItem('of-admin-menu-collapsed')
    } catch {
      // Nothing was stored.
    }
  })

  test('groups each place, marks the current one, and narrows to icons, remembered', async () => {
    const view = openAdmin(signedIn(), '/admin/settings')
    const nav = await screen.findByRole('navigation', { name: 'Admin' })
    expect(within(nav).getByText('Content')).toBeTruthy()
    expect(within(nav).getByText('Manage')).toBeTruthy()
    await within(nav).findByRole('link', { name: 'Posts' })
    for (const name of ['Dashboard', 'Posts', 'Pages', 'Users', 'Plugins'])
      expect(within(nav).getByRole('link', { name })).toBeTruthy()
    // Media is a place, and also one of the settings tabs shown beneath Settings.
    expect(within(nav).getAllByRole('link', { name: 'Media' })).toHaveLength(2)
    const settings = within(nav).getByRole('link', { name: 'Settings' })
    expect(settings.getAttribute('aria-current')).toBe('page')
    // Settings is open, so its tabs show beneath it.
    await userEvent.click(within(nav).getByRole('link', { name: 'Menus' }))
    await waitFor(() => expect(view.history.location.search).toContain('tab=menus'))
    expect(within(nav).getByRole('link', { name: 'Menus' }).getAttribute('aria-current')).toBe(
      'page',
    )

    await userEvent.click(within(nav).getByRole('button', { name: 'Collapse the menu' }))
    expect(localStorage.getItem('of-admin-menu-collapsed')).toBe('1')
    // Narrowed, the names stay for screen readers and the tabs fold away.
    expect(within(nav).getByRole('link', { name: 'Settings' })).toBeTruthy()
    expect(htmlOf(within(nav).queryByRole('link', { name: 'Menus' }))).toBeNull()
    cleanup()

    openAdmin(signedIn())
    const again = await screen.findByRole('navigation', { name: 'Admin' })
    await userEvent.click(within(again).getByRole('button', { name: 'Expand the menu' }))
    expect(localStorage.getItem('of-admin-menu-collapsed')).toBeNull()
  })

  test('Ctrl+K searches places and posts; arrows and Enter go to one', async () => {
    const post = await api<{ id: string }>('POST', '/api/posts', {
      type: 'post',
      slug: 'harbour-lights',
      title: 'Harbour lights',
      contentAst: { type: 'doc', content: [] },
      status: 'draft',
    })
    const view = openAdmin(signedIn())
    await screen.findByRole('heading', { name: 'Dashboard' })

    await userEvent.keyboard('{Control>}k{/Control}')
    const dialog = await screen.findByRole('dialog', { name: 'Search the admin' })
    const input = within(dialog).getByRole('combobox', { name: 'Search the admin' })
    await userEvent.type(input, 'user')
    const options = within(dialog).getAllByRole('option')
    expect(options[0]?.textContent).toContain('Users')
    expect(options[0]?.getAttribute('aria-selected')).toBe('true')
    await userEvent.keyboard('{Enter}')
    await screen.findByRole('heading', { name: 'Users' })
    expect(htmlOf(screen.queryByRole('dialog', { name: 'Search the admin' }))).toBeNull()

    await userEvent.click(screen.getByRole('button', { name: 'Search the admin' }))
    const reopened = await screen.findByRole('dialog', { name: 'Search the admin' })
    await userEvent.type(within(reopened).getByRole('combobox'), 'harbour')
    const found = await within(reopened).findByRole('option', { name: /Harbour lights/ })
    expect(found.textContent).toContain('Post · draft')
    await userEvent.click(found)
    await waitFor(() => expect(view.history.location.pathname).toBe('/admin/content/post/edit'))
    expect(view.history.location.search).toContain(post.id)

    await userEvent.click(screen.getByRole('button', { name: 'Search the admin' }))
    const empty = await screen.findByRole('dialog', { name: 'Search the admin' })
    await userEvent.type(within(empty).getByRole('combobox'), 'zzqx')
    await within(empty).findByText('Nothing matches “zzqx”.')
    await userEvent.keyboard('{Escape}')
    await waitFor(() =>
      expect(htmlOf(screen.queryByRole('dialog', { name: 'Search the admin' }))).toBeNull(),
    )
  })

  test('shows what’s waiting: nothing at first, then comments and form messages', async () => {
    openAdmin(signedIn())
    await screen.findByRole('heading', { name: 'Dashboard' })
    await userEvent.click(screen.getByRole('button', { name: 'Waiting for you: nothing' }))
    expect(screen.getByText('You’re all caught up.')).toBeTruthy()
    await userEvent.keyboard('{Escape}')
    expect(htmlOf(screen.queryByText('You’re all caught up.'))).toBeNull()
    cleanup()

    const post = await api<{ id: string }>('POST', '/api/posts', {
      type: 'post',
      slug: 'talked-about',
      title: 'Talked about',
      contentAst: { type: 'doc', content: [] },
      status: 'published',
      publishedAt: '2020-01-01T00:00:00Z',
    })
    const sent = await server.request('/api/comments', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        postId: post.id,
        content: 'Lovely',
        authorName: 'Guest Reader',
        authorEmail: 'reader@example.com',
      }),
    })
    expect(sent.ok).toBe(true)
    await api('POST', '/api/posts', {
      type: 'page',
      slug: 'contact',
      title: 'Contact',
      meta: {},
      status: 'published',
      publishedAt: new Date(Date.now() - 1000).toISOString(),
      contentAst: {
        type: 'doc',
        content: [
          {
            type: 'form',
            attrs: { formId: 'contactform00001', name: 'Contact us' },
            content: [{ type: 'formField', attrs: { name: 'who', kind: 'text', label: 'Name' } }],
          },
        ],
      },
    })
    for (const who of ['Ada', 'Grace']) {
      const body = new FormData()
      body.append('of_form', 'contactform00001')
      body.append('who', who)
      const response = await server.request('/api/forms/submit', {
        method: 'POST',
        headers: { origin: 'http://localhost:3000', accept: 'application/json' },
        body,
      })
      expect(response.status).toBe(201)
    }

    const view = openAdmin(signedIn())
    await userEvent.click(await screen.findByRole('button', { name: 'Waiting for you: 3' }))
    expect(screen.getByRole('link', { name: /new in Contact us/ }).textContent).toContain('2')
    await userEvent.click(screen.getByRole('link', { name: /1\s*comment to approve/ }))
    await waitFor(() => expect(view.history.location.pathname).toBe('/admin/comments'))
    expect(view.history.location.search).toContain('status=pending')
    // The menu counts them too.
    const nav = screen.getByRole('navigation', { name: 'Admin' })
    expect(within(nav).getByRole('link', { name: /Forms/ }).textContent).toContain('2')
  })

  test('makes something new from the top bar, as far as the role allows', async () => {
    const view = openAdmin(signedIn())
    await screen.findByRole('heading', { name: 'Dashboard' })
    const menu = await openMenu('Create something new')
    for (const name of ['New post', 'Upload media', 'Add a user'])
      expect(within(menu).getByRole('link', { name })).toBeTruthy()
    await userEvent.click(within(menu).getByRole('link', { name: 'New page' }))
    await waitFor(() => expect(view.history.location.pathname).toBe('/admin/content/page/edit'))
    cleanup()

    const author = await server.userWithRole('author')
    const browser = createBrowser(server)
    const [name = '', value = ''] = author.cookie.split('=')
    browser.cookies.set(name, value)
    openAdmin(browser)
    await screen.findByRole('heading', { name: 'Dashboard' })
    const authorMenu = await openMenu('Create something new')
    expect(within(authorMenu).getByRole('link', { name: 'New post' })).toBeTruthy()
    expect(htmlOf(within(authorMenu).queryByRole('link', { name: 'Add a user' }))).toBeNull()
  })
})

describe('the site’s language and direction', () => {
  let server: TestServer
  beforeAll(async () => {
    server = await startTestServer('libsql')
    await server.setUp()
  })
  afterAll(() => server.stop())

  test('a right-to-left site gets a right-to-left admin', async () => {
    const cookie = await server.signIn(ADMIN.email, ADMIN.password)
    const current = (await (
      await server.request('/api/settings/site.general', { headers: { cookie } })
    ).json()) as { value: Record<string, unknown> }
    const saved = await server.request('/api/settings/site.general', {
      method: 'PUT',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ value: { ...current.value, locale: 'fa', direction: 'rtl' } }),
    })
    expect(saved.status).toBe(200)

    openAdmin(createBrowser(server), '/admin/sign-in')
    await screen.findByRole('heading', { name: 'Sign in' })
    await waitFor(() => expect(document.documentElement.dir).toBe('rtl'))
    expect(document.documentElement.lang).toBe('fa')
  })
})

describe('plugin panels', () => {
  let server: TestServer
  let editorCookie = ''
  beforeAll(async () => {
    server = await startTestServer('libsql')
    await server.setUp()
    editorCookie = (await server.userWithRole('editor')).cookie
  })
  afterAll(() => server.stop())

  const plugins = [
    defineAdminPlugin({
      slug: 'stats',
      setup({ slots }) {
        slots.addFill('dashboard:widgets', {
          id: 'visits',
          meta: { title: 'Visits' },
          component: () => <Widget text="1,234 visits" />,
        })
        slots.addFill('dashboard:widgets', {
          id: 'admin-only',
          meta: { title: 'Accounts' },
          capability: 'user.manage',
          component: () => <Widget text="Account report" />,
        })
      },
    }),
    defineAdminPlugin({
      slug: 'broken',
      setup() {
        throw new Error('missing configuration')
      },
    }),
    defineAdminPlugin({
      slug: 'switched-off',
      setup({ slots }) {
        slots.addFill('dashboard:widgets', {
          id: 'ghost',
          meta: { title: 'Ghost' },
          component: () => <Widget text="should not appear" />,
        })
      },
    }),
  ]

  /** The server reports these as running. `switched-off` is installed but inactive. */
  const active = (path: string, body: unknown) =>
    path === '/api/me' ? { ...(body as object), plugins: ['stats', 'broken'] } : body

  const browserFor = (cookie: string) => {
    const browser = createBrowser(server, { rewrite: active })
    const [name = '', value = ''] = cookie.split('=')
    browser.cookies.set(name, value)
    return browser
  }

  test('active plugins add widgets, gated by capability, and failures are reported to admins', async () => {
    openAdmin(browserFor(await server.signIn(ADMIN.email, ADMIN.password)), '/admin/', plugins)
    await screen.findByRole('heading', { name: 'Dashboard' })
    expect(screen.getByRole('heading', { name: 'Visits' })).toBeTruthy()
    expect(screen.getByText('1,234 visits')).toBeTruthy()
    expect(screen.getByText('Account report')).toBeTruthy()
    expect(htmlOf(screen.queryByText('should not appear'))).toBeNull()
    expect(screen.getByRole('status').textContent).toContain('broken (missing configuration)')
  })

  test('an editor sees only what their role allows, and no plugin diagnostics', async () => {
    openAdmin(browserFor(editorCookie), '/admin/', plugins)
    await screen.findByRole('heading', { name: 'Dashboard' })
    expect(screen.getByText('1,234 visits')).toBeTruthy()
    expect(htmlOf(screen.queryByText('Account report'))).toBeNull()
    expect(htmlOf(screen.queryByRole('status'))).toBeNull()
  })
})

describe('safeRedirect', () => {
  test('keeps paths inside the admin and refuses everything else', () => {
    expect(safeRedirect('/posts/123?tab=seo')).toBe('/posts/123?tab=seo')
    for (const value of [
      '//evil.example',
      'https://evil.example',
      '/\\evil.example',
      'javascript:alert(1)',
      '/ok\t//evil',
      '',
      undefined,
      42,
    ]) {
      expect(safeRedirect(value)).toBe('/')
    }
  })
})
