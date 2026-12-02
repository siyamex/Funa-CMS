import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { socialSignInAdmin } from '@funa-cms/plugin-social-sign-in/admin'
import { socialSignInPlugin } from '@funa-cms/plugin-social-sign-in/server'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ADMIN, startTestServer, type TestServer } from '../../server/test/helpers'
import { createBrowser, openAdmin } from './browser'

/**
 * The social sign-in plugin in the admin: the buttons on the sign-in page, what someone sent back with
 * an error is told, the plugin's Settings tab, and connecting a service from the profile. The service's
 * own pages can't run in a test, so each flow is followed up to the address the browser is sent to.
 */

afterEach(() => cleanup())

let server: TestServer
let cookie = ''

beforeAll(async () => {
  server = await startTestServer(
    'libsql',
    {
      GOOGLE_CLIENT_ID: 'google-client-id',
      GOOGLE_CLIENT_SECRET: 'google-client-secret',
      GITHUB_CLIENT_ID: 'github-client-id',
      GITHUB_CLIENT_SECRET: 'github-client-secret',
    },
    { installedPlugins: [socialSignInPlugin], reloadable: true },
  )
  await server.setUp()
  cookie = await server.signIn(ADMIN.email, ADMIN.password)
  const on = await server.request('/api/settings/plugins.active', {
    method: 'PUT',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({
      value: [{ slug: 'social-sign-in', options: { providers: { google: true, github: true } } }],
    }),
  })
  expect(on.status).toBe(200)
}, 60_000)
afterAll(() => server.stop())

const signedIn = () => {
  const browser = createBrowser(server)
  const [name = '', value = ''] = cookie.split('=')
  browser.cookies.set(name, value)
  return browser
}

/** Catches where the page sends the browser, instead of leaving the test's page. */
async function capturingNavigation(run: (visited: string[]) => Promise<void>) {
  const visited: string[] = []
  const location = window.location as Location & { assign: (url: string) => void }
  const original = location.assign
  location.assign = (url: string) => {
    visited.push(url)
  }
  try {
    await run(visited)
  } finally {
    location.assign = original
  }
}

describe('the sign-in page', () => {
  test('offers each service that’s on, and sends the browser to the one chosen', async () => {
    await capturingNavigation(async (visited) => {
      openAdmin(createBrowser(server), '/admin/sign-in')
      const services = await screen.findByRole(
        'list',
        { name: 'Sign in with another account' },
        { timeout: 5000 },
      )
      expect(
        within(services)
          .getAllByRole('button')
          .map((button) => button.textContent),
      ).toEqual(['Continue with Google', 'Continue with GitHub'])
      // Each button wears its own service's mark, hidden from screen readers beside the name.
      expect(
        within(services)
          .getAllByRole('button')
          .map((button) => button.querySelector('svg')?.getAttribute('data-social-icon')),
      ).toEqual(['google', 'github'])
      await userEvent.click(within(services).getByRole('button', { name: 'Continue with Google' }))
      await waitFor(() => expect(visited).toHaveLength(1))
      const address = new URL(visited[0] ?? '')
      expect(address.origin).toBe('https://accounts.google.com')
      expect(address.searchParams.get('redirect_uri')).toBe(
        'http://localhost:3000/api/auth/callback/google',
      )
    })
  }, 30_000)

  test('someone sent back with a problem is told what happened, in plain words', async () => {
    openAdmin(createBrowser(server), '/admin/sign-in?via=google&error=signup_disabled')
    await screen.findByText(/There’s no account here for your Google address/, undefined, {
      timeout: 5000,
    })
    cleanup()
    openAdmin(createBrowser(server), '/admin/sign-in?via=github&error=account_not_linked')
    await screen.findByText(/GitHub hasn’t confirmed it’s yours/, undefined, { timeout: 5000 })
    // Not mistaken for an expired confirmation link.
    expect(screen.queryByText(/confirmation link has expired/)).toBeNull()
  }, 30_000)
})

describe('the Settings tab', () => {
  test('says what each service still needs, and saves the services chosen', async () => {
    openAdmin(signedIn(), '/admin/settings?tab=plugin:social-sign-in:settings', [socialSignInAdmin])
    const google = await screen.findByLabelText('Offer Google', {}, { timeout: 5000 })
    expect((google as HTMLInputElement).checked).toBe(true)
    await screen.findAllByText('On the sign-in page')

    await userEvent.click(screen.getByLabelText('Offer Discord'))
    await screen.findByText('Needs its keys')
    screen.getByText('DISCORD_CLIENT_ID')
    screen.getByText('DISCORD_CLIENT_SECRET')
    screen.getAllByText('http://localhost:3000/api/auth/callback/discord')

    await userEvent.click(screen.getByLabelText('Offer GitHub'))
    await userEvent.click(screen.getByRole('button', { name: 'Save sign-in settings' }))
    await screen.findByText('Saved')
    const response = await server.request('/api/settings/plugins.active', { headers: { cookie } })
    const { value } = (await response.json()) as {
      value: { slug: string; options: { providers: Record<string, boolean> } }[]
    }
    expect(value.find((each) => each.slug === 'social-sign-in')?.options.providers).toMatchObject({
      google: true,
      github: false,
      discord: true,
    })
    // Saved but still missing its keys: Discord stays off the sign-in page.
    const settings = (await (await server.request('/api/settings/public')).json()) as {
      accounts: { social: { id: string }[] }
    }
    expect(settings.accounts.social.map((each) => each.id)).toEqual(['google'])
  }, 30_000)
})

describe('the profile', () => {
  test('lists the services to connect, and connecting one goes to the service', async () => {
    await capturingNavigation(async (visited) => {
      openAdmin(signedIn(), '/admin/profile')
      const card = (
        await screen.findByRole('heading', { name: 'Connected accounts' }, { timeout: 5000 })
      ).closest('section') as HTMLElement
      await within(card).findByText('Not connected')
      // Someone with a password keeps the form to change it.
      screen.getByLabelText('Current password')
      await userEvent.click(within(card).getByRole('button', { name: 'Connect Google' }))
      await waitFor(() => expect(visited).toHaveLength(1))
      expect(new URL(visited[0] ?? '').origin).toBe('https://accounts.google.com')
    })
  }, 30_000)

  test('coming back from connecting one says so, and a failure says why', async () => {
    openAdmin(signedIn(), '/admin/profile?linked=google')
    await screen.findByText('Google is connected.', undefined, { timeout: 5000 })
    cleanup()
    openAdmin(
      signedIn(),
      '/admin/profile?via=google&error=account_already_linked_to_different_user',
    )
    await screen.findByText(/already connected to someone else’s account here/, undefined, {
      timeout: 5000,
    })
  }, 30_000)
})
