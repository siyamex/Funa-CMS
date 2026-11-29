import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import type { AstDoc, AstNode, Role } from '@funa-cms/shared'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ADMIN, startTestServer, type TestServer } from '../../server/test/helpers'
import { cloneFresh, createElement } from '../src/builder/model'
import { createBrowser, htmlOf, openAdmin } from './browser'

/** Forms built in the page builder, and what's sent with them, read in the admin's inbox. */

afterEach(() => cleanup())

let server: TestServer
const cookies = {} as Record<Role, string>

beforeAll(async () => {
  server = await startTestServer('libsql')
  await server.setUp()
  cookies.super_admin = await server.signIn(ADMIN.email, ADMIN.password)
  cookies.author = (await server.userWithRole('author')).cookie
})
afterAll(() => server.stop())

const browserAs = (role: Role) => {
  const browser = createBrowser(server)
  const [name = '', value = ''] = cookies[role].split('=')
  browser.cookies.set(name, value)
  return browser
}
const api = async <T,>(method: string, path: string, body?: unknown): Promise<T> => {
  const response = await server.request(path, {
    method,
    headers: {
      cookie: cookies.super_admin,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  if (!response.ok)
    throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`)
  return (response.status === 204 ? undefined : await response.json()) as T
}

const outline = () => screen.getByRole('navigation', { name: 'Page outline' })
const settings = () => screen.getByRole('region', { name: 'Element settings' })
const elements = () => screen.getByRole('region', { name: 'Elements' })
const canvas = () => document.querySelector('.builder-canvas') as HTMLElement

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

describe('building a form', () => {
  test('starts as a contact form, takes more questions with choices, and is saved', async () => {
    const view = openAdmin(browserAs('super_admin'), '/admin/content/page/edit')
    await userEvent.type(await screen.findByLabelText('Title', {}, { timeout: 5000 }), 'Contact us')
    await userEvent.click(screen.getByRole('button', { name: 'Design' }))
    await within(outline()).findByRole('button', { name: /^Heading 2/ })
    await userEvent.click(within(elements()).getByRole('button', { name: /^Form/ }))
    await within(outline()).findByRole('button', { name: 'Form: Contact form' })
    expect(within(outline()).getByRole('button', { name: 'Field: Message' })).toBeTruthy()
    await waitFor(() => expect(canvas().querySelectorAll('.of-form__field')).toHaveLength(3))

    // Another question: a dropdown, with its choices one a line.
    await userEvent.click(within(outline()).getByRole('button', { name: 'Form: Contact form' }))
    await userEvent.selectOptions(within(settings()).getByLabelText('Add a field'), 'select')
    await userEvent.click(within(settings()).getByRole('button', { name: 'Add' }))
    await within(outline()).findByRole('button', { name: 'Field: Dropdown' })
    const question = within(settings()).getByLabelText('Question')
    await userEvent.clear(question)
    await userEvent.type(question, 'What about?')
    const choices = within(settings()).getByLabelText('Choices, one a line')
    await userEvent.clear(choices)
    await userEvent.type(choices, 'Sales{Enter}Help{Enter}Help')
    await userEvent.click(within(settings()).getByLabelText('Needs an answer'))
    await waitFor(() =>
      expect(
        [...canvas().querySelectorAll('.of-form__field--select option')].map(
          (option) => option.textContent,
        ),
      ).toEqual(['Choose…', 'Sales', 'Help']),
    )

    await userEvent.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(() => expect(view.history.location.search).toContain('id='), { timeout: 10_000 })
    const id = new URLSearchParams(view.history.location.search).get('id') ?? ''
    await waitFor(async () => {
      const page = await api<{ contentAst: AstDoc; contentHtml: string }>('GET', `/api/posts/${id}`)
      const form = find(page.contentAst, 'form')
      expect(form?.attrs?.['formId']).toMatch(/^[a-z0-9]{16}$/)
      expect(form?.content?.at(-1)?.attrs).toMatchObject({
        kind: 'select',
        label: 'What about?',
        required: true,
        options: ['Sales', 'Help'],
      })
      expect(page.contentHtml).toContain('action="/api/forms/submit"')
    })
  }, 30_000)

  test('a copied form is a new form, so what’s sent with each is kept apart', () => {
    const form = createElement('form')
    const copy = cloneFresh(form)
    expect(copy.attrs?.['formId']).not.toBe(form.attrs?.['formId'])
    expect(copy.attrs?.['formId']).toMatch(/^[a-z0-9]{16}$/)
    // Its questions keep their names, which are the form's own.
    expect(copy.content?.map((field) => field.attrs?.['name'])).toEqual(
      form.content?.map((field) => field.attrs?.['name']),
    )
  })
})

describe('the inbox', () => {
  const FORM = 'inboxform0000001'

  beforeAll(async () => {
    await api('POST', '/api/posts', {
      type: 'page',
      slug: 'quote',
      title: 'Quote',
      meta: {},
      status: 'published',
      publishedAt: new Date(Date.now() - 1000).toISOString(),
      contentAst: {
        type: 'doc',
        content: [
          {
            type: 'form',
            attrs: { formId: FORM, name: 'Quote request' },
            content: [
              { type: 'formField', attrs: { name: 'who', kind: 'text', label: 'Name' } },
              { type: 'formField', attrs: { name: 'note', kind: 'textarea', label: 'Details' } },
            ],
          },
        ],
      },
    })
    for (const who of ['Ada', 'Grace']) {
      const body = new FormData()
      body.append('of_form', FORM)
      body.append('who', who)
      body.append('note', `Hello from ${who}`)
      const response = await server.request('/api/forms/submit', {
        method: 'POST',
        headers: { origin: 'http://localhost:3000', accept: 'application/json' },
        body,
      })
      if (response.status !== 201) throw new Error(`Submit failed: ${response.status}`)
    }
  })

  test('shows each form with what’s new, opens one as read, and marks, sorts out and deletes', async () => {
    openAdmin(browserAs('super_admin'), '/admin/forms')
    const forms = await screen.findByRole('navigation', { name: 'Forms' })
    const quote = await within(forms).findByRole('button', { name: /^Quote request/ })
    expect(quote.textContent).toContain('2')
    await userEvent.click(quote)
    const sent = screen.getByRole('region', { name: 'Sent' })
    await userEvent.click(await within(sent).findByRole('button', { name: /Hello from Grace/ }))
    const opened = screen.getByRole('region', { name: 'Opened' })
    await within(opened).findByText('Hello from Grace')
    expect(within(opened).getByText('Details')).toBeTruthy()
    // Opening it marked it read.
    await waitFor(() =>
      expect(within(forms).getByRole('button', { name: /^Quote request/ }).textContent).toContain(
        '1',
      ),
    )
    await within(opened).findByRole('button', { name: 'Mark as unread' })

    await userEvent.click(within(opened).getByRole('button', { name: 'Spam' }))
    await within(opened).findByRole('button', { name: 'Not spam' })
    await waitFor(() =>
      expect(htmlOf(within(sent).queryByRole('button', { name: /Hello from Grace/ }))).toBeNull(),
    )
    await userEvent.click(within(forms).getByRole('button', { name: 'Spam' }))
    // Another view closes what was open; it's opened again from the spam.
    await userEvent.click(await within(sent).findByRole('button', { name: /Hello from Grace/ }))
    await userEvent.click(await within(opened).findByRole('button', { name: 'Delete' }))
    const dialog = await screen.findByRole('dialog', { name: 'Delete this for good?' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
    await within(sent).findByText('No spam.')
  }, 30_000)

  test('sets where each is emailed, and says when the server can’t send email', async () => {
    openAdmin(browserAs('super_admin'), '/admin/forms')
    await screen.findByText(/isn’t set up to send email/)
    await userEvent.type(screen.getByLabelText('Email each one to'), 'owner@example.com')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText('Saved')
    expect(await api('GET', '/api/settings/forms.notify')).toEqual({
      key: 'forms.notify',
      value: { email: 'owner@example.com' },
    })
  })

  test('is for those who handle forms only', async () => {
    openAdmin(browserAs('author'), '/admin/forms')
    await screen.findByText(/Your role doesn’t include reading/)
    const nav = screen.getByRole('navigation', { name: 'Admin' })
    expect(htmlOf(within(nav).queryByRole('link', { name: 'Forms' }))).toBeNull()
  })
})
