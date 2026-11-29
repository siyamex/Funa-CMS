import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import type { AstDoc, AstNode, Role } from '@funa-cms/shared'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ADMIN, startTestServer, type TestServer } from '../../server/test/helpers'
import { CLIPBOARD_KEY } from '../src/builder/clipboard'
import { createBrowser, openAdmin } from './browser'

/**
 * The page builder's Style and Settings tabs, several elements picked at once, and copying and
 * pasting, through the admin as people use it, saving to a real server.
 */

afterEach(() => {
  cleanup()
  localStorage.removeItem(CLIPBOARD_KEY)
})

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

const getPost = async (id: string) => {
  const response = await server.request(`/api/posts/${id}`, {
    headers: { cookie: cookies.super_admin },
  })
  return (await response.json()) as { contentAst: AstDoc; contentHtml: string }
}

const outline = () => screen.getByRole('navigation', { name: 'Page outline' })
const settings = () => screen.getByRole('region', { name: 'Element settings' })
const pick = (name: RegExp) => userEvent.click(within(outline()).getByRole('button', { name }))
/** Shift or Ctrl held, to pick one more. */
const pickMore = (name: RegExp) =>
  act(() => {
    fireEvent.click(within(outline()).getByRole('button', { name }), { ctrlKey: true })
  })
const tab = (name: string) => userEvent.click(within(settings()).getByRole('tab', { name }))
/** A setting's control, to change it. */
const control = (label: string) => within(settings()).getByLabelText(label)
/** A setting's control, to read it. */
const field = (label: string) => control(label) as unknown as HTMLSelectElement
const device = (name: 'Desktop' | 'Tablet' | 'Phone') =>
  userEvent.click(screen.getByRole('button', { name }))
const outlineLabels = () =>
  within(outline())
    .getAllByRole('button')
    .map((button) => button.getAttribute('aria-label') ?? '')

async function newDesignedPage(title: string) {
  const view = openAdmin(browserAs('super_admin'), '/admin/content/page/edit')
  await userEvent.type(await screen.findByLabelText('Title'), title)
  await userEvent.click(screen.getByRole('button', { name: 'Design' }))
  await within(outline()).findByRole('button', { name: /^Heading 2: A new section/ })
  return view
}

async function save(view: ReturnType<typeof openAdmin>) {
  await userEvent.click(screen.getByRole('button', { name: 'Save draft' }))
  await waitFor(() => expect(view.history.location.search).toContain('id='), { timeout: 10_000 })
  return new URLSearchParams(view.history.location.search).get('id') ?? ''
}

const canvasHeading = () => document.querySelector<HTMLElement>('.builder-canvas h2')
const designOfFirst = (doc: AstDoc, type: string): unknown => {
  let found: AstNode | undefined
  const walk = (nodes: readonly AstNode[]) => {
    for (const node of nodes) {
      if (!found && node.type === type) found = node
      walk(node.content ?? [])
    }
  }
  walk(doc.content)
  return found?.attrs?.['design']
}

describe('styling in the page builder', () => {
  test('styles an element for each device, hides it on one, and saves every device’s styles', async () => {
    const view = await newDesignedPage('Styled')
    await pick(/^Heading 2: A new section/)
    await tab('Style')
    expect(within(settings()).getByText('Styles for desktops')).toBeTruthy()

    // Desktop: very large. The heading being typed in shows it at once.
    await userEvent.selectOptions(control('Text size'), 'huge')
    await waitFor(() =>
      expect(canvasHeading()?.style.getPropertyValue('--of-d-fs')).toBe('var(--of-text-huge)'),
    )

    // Phones: smaller, there alone. The phone shows what it inherits until it has its own.
    await device('Phone')
    expect(within(settings()).getByText('Styles for phones')).toBeTruthy()
    const size = field('Text size')
    expect(size.value).toBe('')
    expect(size.selectedOptions[0]?.textContent).toBe('As tablet: Display')
    await userEvent.selectOptions(control('Text size'), 'large')
    await waitFor(() =>
      expect(canvasHeading()?.style.getPropertyValue('--of-d-fs')).toBe('var(--of-text-large)'),
    )
    await device('Desktop')
    await waitFor(() =>
      expect(canvasHeading()?.style.getPropertyValue('--of-d-fs')).toBe('var(--of-text-huge)'),
    )

    // Typing in the heading keeps its styles.
    const editing = document.querySelector('.builder-canvas .builder-text') as HTMLElement & {
      editor: { commands: { insertContentAt: (at: number, text: string) => void } }
    }
    act(() => editing.editor.commands.insertContentAt(1, 'Now '))
    await within(outline()).findByRole('button', { name: /^Heading 2: Now A new section/ })

    // Hidden on phones: gone from the site there, faded here, and still in the outline.
    await tab('Settings')
    await userEvent.click(within(settings()).getByRole('checkbox', { name: 'Phones' }))
    await device('Phone')
    await within(outline()).findByRole('button', {
      name: 'Heading 2: Now A new section (hidden on phones)',
    })
    const block = document.querySelector('.builder-canvas .builder-block[data-type="heading"]')
    expect(block?.classList.contains('is-hidden-here')).toBe(true)
    expect(block?.getAttribute('aria-label')).toBe('Heading 2, hidden on phones')
    await device('Desktop')
    expect(block?.classList.contains('is-hidden-here')).toBe(false)

    // Clearing the phone's own styles takes it back to what it inherits.
    await device('Phone')
    await tab('Style')
    await userEvent.click(within(settings()).getByRole('button', { name: 'Clear phone styles' }))
    expect(field('Text size').value).toBe('')
    await userEvent.selectOptions(control('Text size'), 'large')

    const id = await save(view)
    await waitFor(async () => {
      const saved = await getPost(id)
      expect(designOfFirst(saved.contentAst, 'heading')).toEqual({
        base: { fontSize: 'huge' },
        phone: { fontSize: 'large' },
        hidden: ['phone'],
      })
      expect(saved.contentHtml).toContain(
        '<h2 class="of-d-fs of-d-fs-p of-hide-phone" style="--of-d-fs:var(--of-text-huge);--of-d-fs-p:var(--of-text-large)">Now A new section</h2>',
      )
    })
  }, 60_000)

  test('styling a block just typed into keeps the lines Enter made on the page', async () => {
    await newDesignedPage('Lines')
    await pick(/^Text: Say what/)
    const editing = (await waitFor(() => {
      const element = document.querySelector('.builder-canvas .builder-text')
      if (!element) throw new Error('The text isn’t being edited')
      return element
    })) as HTMLElement & {
      editor: { commands: { setContent: (doc: unknown, options: unknown) => void } }
    }
    const line = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] })
    act(() =>
      editing.editor.commands.setContent(
        { type: 'doc', content: [line('First line'), line('Second line')] },
        { emitUpdate: true },
      ),
    )
    await within(outline()).findByRole('button', { name: /^Text: Second line/ })
    // A style for the first line starts its editor afresh, holding just that line.
    await tab('Style')
    await userEvent.selectOptions(control('Weight'), 'bold')
    await waitFor(() => {
      const canvas = document.querySelector('.builder-canvas')?.textContent ?? ''
      expect(canvas).toContain('First line')
      expect(canvas).toContain('Second line')
    })
    expect(outlineLabels().filter((label) => label.startsWith('Text'))).toHaveLength(2)
  }, 30_000)

  test('warns when text and its background are too alike to read', async () => {
    await newDesignedPage('Contrast')
    await pick(/^Text: Say what/)
    await tab('Style')
    await userEvent.selectOptions(control('Text colour'), '__custom')
    fireEvent.input(within(settings()).getByLabelText('Text colour, your own'), {
      target: { value: '#777777' },
    })
    await userEvent.selectOptions(control('Background colour'), '__custom')
    fireEvent.input(within(settings()).getByLabelText('Background colour, your own'), {
      target: { value: '#888888' },
    })
    await within(settings()).findByText(/contrast 1\.\d to 1\. Aim for at least 4\.5/)
    fireEvent.input(within(settings()).getByLabelText('Text colour, your own'), {
      target: { value: '#000000' },
    })
    await waitFor(() => expect(within(settings()).queryByText(/Aim for at least/)).toBeNull())
  }, 30_000)

  test('several elements picked are styled, duplicated and deleted together', async () => {
    await newDesignedPage('Together')
    await pick(/^Heading 2: A new section/)
    await pickMore(/^Text: Say what/)
    expect(within(settings()).getByRole('heading', { name: '2 elements picked' })).toBeTruthy()
    // No Content tab for several: their content is each one's own.
    expect(
      within(settings())
        .getAllByRole('tab')
        .map((each) => each.textContent),
    ).toEqual(['Style', 'Settings'])

    await userEvent.selectOptions(control('Weight'), 'bold')
    // One of them on its own, then both again: they differ now.
    await pick(/^Text: Say what/)
    await tab('Style')
    expect(field('Weight').value).toBe('bold')
    await userEvent.selectOptions(control('Weight'), 'light')
    await pickMore(/^Heading 2: A new section/)
    expect(field('Weight').value).toBe('__mixed')
    expect(field('Weight').selectedOptions[0]?.textContent).toBe('Mixed')

    // Picking an element again with Ctrl takes it out.
    await pickMore(/^Heading 2: A new section/)
    expect(within(settings()).queryByRole('heading', { name: '2 elements picked' })).toBeNull()
    await pickMore(/^Heading 2: A new section/)

    await userEvent.click(within(settings()).getByRole('button', { name: 'Duplicate' }))
    expect(outlineLabels().filter((each) => each.startsWith('Heading 2'))).toHaveLength(2)
    expect(outlineLabels().filter((each) => each.startsWith('Text'))).toHaveLength(2)
    // The copies are what's picked now; deleting takes just them.
    await userEvent.click(within(settings()).getByRole('button', { name: 'Delete' }))
    expect(outlineLabels()).toEqual([
      'Section',
      'Heading 2: A new section',
      'Text: Say what this part of the page is about.',
    ])
  }, 30_000)

  test('copies elements to paste on another page, and pastes one’s styles onto others', async () => {
    await newDesignedPage('From')
    await pick(/^Heading 2: A new section/)
    await tab('Style')
    await userEvent.selectOptions(control('Corners'), 'large')
    await userEvent.selectOptions(control('Background colour'), 'accent')
    // Copied by shortcut, from the outline.
    within(outline())
      .getByRole('button', { name: /^Heading 2: A new section/ })
      .focus()
    await userEvent.keyboard('{Control>}c{/Control}')
    cleanup()

    // Another page, another time.
    const view = await newDesignedPage('To')
    await pick(/^Text: Say what/)
    await userEvent.click(within(settings()).getByRole('button', { name: 'Paste' }))
    expect(outlineLabels()).toEqual([
      'Section',
      'Heading 2: A new section',
      'Text: Say what this part of the page is about.',
      'Heading 2: A new section',
    ])
    // The paste is picked, as a copy of its own, with the styles it had.
    await tab('Style')
    expect(field('Corners').value).toBe('large')

    // Its styles, onto the text.
    await pick(/^Text: Say what/)
    await userEvent.click(within(settings()).getByRole('button', { name: 'Paste style' }))
    await tab('Style')
    expect(field('Corners').value).toBe('large')
    expect(field('Background colour').value).toBe('accent')

    const id = await save(view)
    await waitFor(async () => {
      const saved = await getPost(id)
      const section = saved.contentAst.content[0] as AstNode
      expect(section.content?.map((node) => [node.type, node.attrs?.['design']])).toEqual([
        ['heading', undefined],
        ['paragraph', { base: { radius: 'large', background: 'accent' } }],
        ['heading', { base: { radius: 'large', background: 'accent' } }],
      ])
    })
  }, 60_000)

  test('a clipboard entry that isn’t the builder’s own pastes nothing', async () => {
    localStorage.setItem(
      CLIPBOARD_KEY,
      JSON.stringify({ version: 1, nodes: [{ type: 'listItem', content: [] }] }),
    )
    await newDesignedPage('Junk')
    await pick(/^Section/)
    const paste = within(settings()).getByRole('button', { name: 'Paste' }) as HTMLButtonElement
    expect(paste.disabled).toBe(true)
    await userEvent.keyboard('{Control>}v{/Control}')
    expect(outlineLabels()).toHaveLength(3)
  }, 30_000)

  test('people who can’t edit a page can look at its styles, but not change them', async () => {
    const created = await server.request('/api/posts', {
      method: 'POST',
      headers: { cookie: cookies.super_admin, 'content-type': 'application/json' },
      body: JSON.stringify({
        type: 'page',
        slug: 'styled-not-theirs',
        title: 'Styled, not theirs',
        status: 'published',
        publishedAt: '2025-01-01T00:00:00Z',
        contentAst: {
          type: 'doc',
          content: [
            {
              type: 'section',
              content: [
                {
                  type: 'paragraph',
                  attrs: { design: { base: { fontSize: 'large' } } },
                  content: [{ type: 'text', text: 'Look only' }],
                },
              ],
            },
          ],
        },
      }),
    })
    const { id } = (await created.json()) as { id: string }
    openAdmin(browserAs('author'), `/admin/content/page/edit?id=${id}`)
    await within(await screen.findByRole('navigation', { name: 'Page outline' })).findByRole(
      'button',
      { name: /^Text: Look only/ },
    )
    await pick(/^Text: Look only/)
    await tab('Style')
    expect(field('Text size').value).toBe('large')
    expect(field('Text size').disabled || field('Text size').closest('fieldset')?.disabled).toBe(
      true,
    )
    const button = (name: string) =>
      within(settings()).getByRole('button', { name }) as HTMLButtonElement
    expect(button('Delete').disabled).toBe(true)
    expect(button('Duplicate').disabled).toBe(true)
    // Copying from a page one can't change is fine: to paste on a page one can.
    expect(button('Copy').disabled).toBe(false)
  }, 30_000)
})
