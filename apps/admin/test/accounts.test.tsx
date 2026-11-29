import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from 'bun:test'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ADMIN, startTestServer, type TestServer } from '../../server/test/helpers'
import { createBrowser, htmlOf, openAdmin } from './browser'

/**
 * Getting into an account without an administrator's help, as people do it in the admin: a forgotten
 * password, an invitation, signing up and confirming the address. And what a server that can't send
 * email offers instead.
 */

afterEach(() => cleanup())

const NEW_PASSWORD = 'a fresh password'

let server: TestServer
let plain: TestServer
const mail: string[] = []
let logged: ReturnType<typeof spyOn>

beforeAll(async () => {
  logged = spyOn(console, 'info').mockImplementation((...args: unknown[]) => {
    const text = String(args[0])
    if (text.startsWith('[mail]')) mail.push(text)
  })
  server = await startTestServer('libsql', { MAIL_PROVIDER: 'log', ALLOW_REGISTRATION: 'true' })
  await server.setUp()
  plain = await startTestServer('libsql')
  await plain.setUp()
}, 60_000)
afterAll(async () => {
  logged.mockRestore()
  await server.stop()
  await plain.stop()
})

const lastMailTo = (to: string) => {
  const found = mail.filter((message) => message.startsWith(`[mail] To ${to}:`)).at(-1)
  if (!found) throw new Error(`No email to ${to}`)
  return found
}
const linkIn = (message: string) => new URL(/https?:\/\/\S+/.exec(message)?.[0] ?? '')
const signedInAs = async (on: TestServer, email: string, password: string) => {
  const browser = createBrowser(on)
  const cookie = await on.signIn(email, password)
  const [name = '', value = ''] = cookie.split('=')
  browser.cookies.set(name, value)
  return browser
}

describe('a forgotten password', () => {
  test('is reset from an emailed link, and the new one signs in', async () => {
    openAdmin(createBrowser(server), '/admin/sign-in')
    await userEvent.click(await screen.findByRole('link', { name: 'Forgot your password?' }))
    await userEvent.type(await screen.findByLabelText('Email'), ADMIN.email)
    await userEvent.click(screen.getByRole('button', { name: 'Email me a link' }))
    await screen.findByText(/If there’s an account for ada@example\.com, we’ve emailed it a link/)

    const link = linkIn(lastMailTo(ADMIN.email))
    expect(link.pathname).toBe('/admin/reset-password')
    cleanup()
    openAdmin(createBrowser(server), `${link.pathname}${link.search}`)
    await userEvent.type(await screen.findByLabelText(/^New password/), NEW_PASSWORD)
    await userEvent.type(screen.getByLabelText('The same again'), 'a different one')
    await userEvent.click(screen.getByRole('button', { name: 'Save password' }))
    expect((await screen.findByRole('alert')).textContent).toBe(
      'The two passwords aren’t the same.',
    )
    await userEvent.clear(screen.getByLabelText('The same again'))
    await userEvent.type(screen.getByLabelText('The same again'), NEW_PASSWORD)
    await userEvent.click(screen.getByRole('button', { name: 'Save password' }))
    await screen.findByText('Your password is saved. Sign in with it.')

    await userEvent.type(screen.getByLabelText('Email'), ADMIN.email)
    await userEvent.type(screen.getByLabelText('Password'), NEW_PASSWORD)
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    await screen.findByRole('heading', { name: 'Dashboard' }, { timeout: 10_000 })
  }, 30_000)

  test('a link that’s been used, or made up, says to ask for a new one', async () => {
    openAdmin(createBrowser(server), '/admin/reset-password?token=not-a-real-token')
    await userEvent.type(await screen.findByLabelText(/^New password/), 'whatever it is')
    await userEvent.type(screen.getByLabelText('The same again'), 'whatever it is')
    await userEvent.click(screen.getByRole('button', { name: 'Save password' }))
    await screen.findByRole('heading', { name: 'This link doesn’t work any more' })
    expect(screen.getByRole('link', { name: 'Get a new link' })).toBeTruthy()
  })
})

describe('signing up', () => {
  test('asks for the address to be confirmed before signing in', async () => {
    openAdmin(createBrowser(server), '/admin/sign-in')
    await userEvent.click(await screen.findByRole('link', { name: 'Create an account' }))
    await userEvent.type(await screen.findByLabelText('Name'), 'Rea Der')
    await userEvent.type(screen.getByLabelText('Email'), 'rea@example.com')
    await userEvent.type(screen.getByLabelText(/^Password/), 'a reader password')
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }))
    await screen.findByRole('heading', { name: 'Check your email' })
    expect(lastMailTo('rea@example.com')).toContain('Confirm your email address')
    cleanup()

    openAdmin(createBrowser(server), '/admin/sign-in')
    await userEvent.type(await screen.findByLabelText('Email'), 'rea@example.com')
    await userEvent.type(screen.getByLabelText('Password'), 'a reader password')
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Confirm your email address first: we’ve emailed you a new link. Open it, then sign in.',
    )
    cleanup()

    // The emailed link confirms it, and lands on the sign-in page, saying so.
    const link = linkIn(lastMailTo('rea@example.com'))
    const confirmed = await server.request(`${link.pathname}${link.search}`, { redirect: 'manual' })
    const landing = new URL(confirmed.headers.get('location') ?? '')
    openAdmin(createBrowser(server), `${landing.pathname}${landing.search}`)
    await screen.findByText('Your email address is confirmed. Sign in to carry on.')
  }, 30_000)
})

describe('inviting someone', () => {
  test('emails them a link instead of an admin choosing their password', async () => {
    // The password the first test chose.
    openAdmin(await signedInAs(server, ADMIN.email, NEW_PASSWORD), '/admin/users')
    await userEvent.click(await screen.findByRole('button', { name: 'Add user' }))
    const dialog = await screen.findByRole('dialog')
    expect(
      (within(dialog).getByLabelText(/Email them an invitation/) as HTMLInputElement).checked,
    ).toBe(true)
    expect(htmlOf(within(dialog).queryByLabelText(/^Password/))).toBeNull()
    await userEvent.type(within(dialog).getByLabelText(/^Name/), 'Grace')
    await userEvent.type(within(dialog).getByLabelText(/^Email$/), 'grace@example.com')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add and invite' }))
    await screen.findByText(
      'Invited grace@example.com: they’ve been emailed a link to choose a password.',
    )
    expect(lastMailTo('grace@example.com')).toContain('You’re invited to My Site')

    // And anyone can be sent one again from their details.
    await userEvent.click(await screen.findByRole('button', { name: 'Edit Grace' }))
    const details = await screen.findByRole('dialog')
    await userEvent.click(within(details).getByRole('button', { name: 'Email a password link' }))
    await waitFor(() =>
      expect(
        within(details).queryByRole('status')?.textContent ??
          within(details).queryByRole('alert')?.textContent,
      ).toBe('Emailed grace@example.com a link to choose a password. It works once, for 24 hours.'),
    )
  }, 30_000)
})

describe('a server that can’t send email', () => {
  test('says so, and an admin sets passwords instead', async () => {
    openAdmin(createBrowser(plain), '/admin/sign-in')
    expect(htmlOf(screen.queryByRole('link', { name: 'Create an account' }))).toBeNull()
    await userEvent.click(await screen.findByRole('link', { name: 'Forgot your password?' }))
    await screen.findByText(/This site can’t send email, so it can’t send you a link\./)
    cleanup()

    openAdmin(await signedInAs(plain, ADMIN.email, ADMIN.password), '/admin/users')
    await userEvent.click(await screen.findByRole('button', { name: 'Add user' }))
    const dialog = await screen.findByRole('dialog')
    expect(htmlOf(within(dialog).queryByLabelText(/Email them an invitation/))).toBeNull()
    await waitFor(() => expect(within(dialog).getByLabelText(/^Password/)).toBeTruthy())
  }, 30_000)
})
