import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import type { AstDoc, AstNode, Role } from '@funa-cms/shared'
import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ADMIN, startTestServer, type TestServer } from '../../server/test/helpers'
import { createBrowser, htmlOf, openAdmin } from './browser'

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

interface ServerPost {
  id: string
  title: string
  contentAst: AstDoc
  contentHtml: string
}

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
  return (await response.json()) as ServerPost
}

const outline = () => screen.getByRole('navigation', { name: 'Page outline' })
const settings = () => screen.getByRole('region', { name: 'Element settings' })
/** Selects a block by its line in the outline, the way a keyboard user would. */
const pick = (name: RegExp) => userEvent.click(within(outline()).getByRole('button', { name }))
const outlineLabels = () =>
  within(outline())
    .getAllByRole('button')
    .map((button) => button.getAttribute('aria-label') ?? '')

/** The words of each block, nested as the page is. */
function shape(node: AstDoc | AstNode): unknown {
  if (node.type === 'paragraph') return node.content?.[0]?.text ?? ''
  if (node.type === 'heading') return `# ${node.content?.[0]?.text ?? ''}`
  if (node.type === 'button') return `[${String(node.attrs?.['label'])}]`
  if (node.type === 'embed') return `video:${String(node.attrs?.['id'])}`
  if (node.type === 'doc') return (node.content ?? []).map(shape)
  return { [node.type]: (node.content ?? []).map(shape) }
}

describe('the page builder', () => {
  test('lays a page out by adding, arranging and setting elements, and saves it as sections', async () => {
    const view = openAdmin(browserAs('super_admin'), '/admin/content/page/edit')
    await userEvent.type(await screen.findByLabelText('Title'), 'Landing')
    await userEvent.click(screen.getByRole('button', { name: 'Design' }))

    // A new page starts with a section to fill.
    await within(outline()).findByRole('button', { name: /^Section/ })
    expect(outlineLabels()).toEqual([
      'Section',
      'Heading 2: A new section',
      'Text: Say what this part of the page is about.',
    ])

    // Two columns, added into the selected section.
    await pick(/^Section/)
    await userEvent.click(screen.getByRole('button', { name: /^Two columns/ }))
    expect(outlineLabels()).toContain('2 columns')

    // The section's background, as the theme's accent.
    await pick(/^Section/)
    await userEvent.click(within(settings()).getByRole('tab', { name: 'Style' }))
    await userEvent.click(within(settings()).getByRole('button', { name: 'Accent' }))
    expect(htmlOf(document.querySelector('.builder-canvas section'))).toContain('of-bg-accent')
    // The tab stays as chosen while picking other elements, until another is chosen.
    await userEvent.click(within(settings()).getByRole('tab', { name: 'Content' }))

    // Three columns, then wide in the middle.
    await pick(/^2 columns/)
    await userEvent.click(within(settings()).getByRole('button', { name: '3' }))
    expect(outlineLabels()).toContain('3 columns')
    await userEvent.click(within(settings()).getByRole('button', { name: 'Wide middle' }))
    const widths = [...document.querySelectorAll<HTMLElement>('.builder-canvas .of-column')].map(
      (each) => each.style.getPropertyValue('--of-col'),
    )
    expect(widths).toEqual(['25%', '50%', '25%'])

    // A button, with a link that has to be safe.
    await pick(/^Section/)
    await userEvent.click(screen.getByRole('button', { name: /^Button/ }))
    await pick(/^Button: Find out more/)
    const label = within(settings()).getByLabelText('Label')
    await userEvent.clear(label)
    await userEvent.type(label, 'Get started')
    const link = within(settings()).getByLabelText('Link')
    await userEvent.type(link, 'javascript:alert(1)')
    await within(settings()).findByText(/Use a web address/)
    await userEvent.clear(link)
    await userEvent.type(link, '/contact')
    expect(within(settings()).queryByText(/Use a web address/)).toBeNull()

    // A video from its address.
    await pick(/^Section/)
    await userEvent.click(screen.getByRole('button', { name: /^Video/ }))
    await userEvent.type(
      within(settings()).getByLabelText('Video address'),
      'https://youtu.be/dQw4w9WgXcQ',
    )
    await waitFor(() =>
      expect(document.querySelector('.builder-canvas iframe')?.getAttribute('src')).toBe(
        'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
      ),
    )

    // Duplicate the video, then delete the copy; move the buttons above the columns.
    await userEvent.click(within(settings()).getByRole('button', { name: 'Duplicate' }))
    expect(outlineLabels().filter((each) => each === 'Video')).toHaveLength(2)
    await userEvent.click(within(settings()).getByRole('button', { name: 'Delete' }))
    expect(outlineLabels().filter((each) => each === 'Video')).toHaveLength(1)
    await pick(/^Buttons/)
    await userEvent.click(within(settings()).getByRole('button', { name: 'Move up' }))

    // The heading's words, typed on the canvas.
    await pick(/^Heading 2: A new section/)
    const editing = (await waitFor(() => {
      const element = document.querySelector('.builder-canvas .builder-text')
      if (!element) throw new Error('The heading isn’t being edited')
      return element
    })) as HTMLElement & {
      editor: { commands: { setContent: (doc: unknown, options: unknown) => void } }
    }
    act(() =>
      editing.editor.commands.setContent(
        {
          type: 'doc',
          content: [
            { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Welcome' }] },
          ],
        },
        { emitUpdate: true },
      ),
    )
    await within(outline()).findByRole('button', { name: /^Heading 2: Welcome/ })

    // Undo takes the words back, and redo brings them again.
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await within(outline()).findByRole('button', { name: /^Heading 2: A new section/ })
    await userEvent.click(screen.getByRole('button', { name: 'Redo' }))
    await within(outline()).findByRole('button', { name: /^Heading 2: Welcome/ })

    // Saved through the post editor, as a draft, like any page.
    await userEvent.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(() => expect(view.history.location.search).toContain('id='), { timeout: 10_000 })
    const id = new URLSearchParams(view.history.location.search).get('id') ?? ''
    await waitFor(async () => {
      const saved = await getPost(id)
      expect(shape(saved.contentAst)).toEqual([
        {
          section: [
            '# Welcome',
            'Say what this part of the page is about.',
            { buttons: ['[Get started]'] },
            {
              columns: [
                { column: ['# A heading', 'A few words about it.'] },
                { column: ['# A heading', 'A few words about it.'] },
                { column: ['# A heading', 'A few words about it.'] },
              ],
            },
            'video:dQw4w9WgXcQ',
          ],
        },
      ])
    })
    const saved = await getPost(id)
    expect(saved.title).toBe('Landing')
    expect(saved.contentAst.content[0]?.attrs).toEqual({ padding: 'large', background: 'accent' })
    expect(saved.contentHtml).toContain(
      '<section class="of-section of-section--contained of-pad-large of-bg-accent">',
    )
    expect(saved.contentHtml).toContain(
      '<a class="of-button of-button--primary of-button--medium" href="/contact">Get started</a>',
    )
    expect(saved.contentHtml).toContain('style="--of-col:50%"')
  }, 60_000)

  test('a page opens in the builder when it’s laid out in sections, and can be written as text too', async () => {
    const created = await server.request('/api/posts', {
      method: 'POST',
      headers: { cookie: cookies.super_admin, 'content-type': 'application/json' },
      body: JSON.stringify({
        type: 'page',
        slug: 'designed-already',
        title: 'Designed',
        contentAst: {
          type: 'doc',
          content: [
            {
              type: 'section',
              attrs: { background: 'contrast' },
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hello there' }] }],
            },
          ],
        },
      }),
    })
    const { id } = (await created.json()) as { id: string }
    openAdmin(browserAs('super_admin'), `/admin/content/page/edit?id=${id}`)
    await within(await screen.findByRole('navigation', { name: 'Page outline' })).findByRole(
      'button',
      {
        name: /^Text: Hello there/,
      },
    )
    expect(screen.getByRole('button', { name: 'Design' }).getAttribute('aria-pressed')).toBe('true')

    // As text, the section is still there, outlined, with its words to edit.
    await userEvent.click(screen.getByRole('button', { name: 'Write' }))
    await waitFor(() =>
      expect(document.querySelector('.ProseMirror .editor-section')).not.toBeNull(),
    )
    expect(document.querySelector('.ProseMirror')?.textContent).toContain('Hello there')
    await userEvent.click(screen.getByRole('button', { name: 'Design' }))
    await within(outline()).findByRole('button', { name: /^Text: Hello there/ })
  }, 30_000)

  test('pressing Enter while typing makes new blocks, shown once, inside the one being typed in', async () => {
    openAdmin(browserAs('super_admin'), '/admin/content/page/edit')
    await userEvent.click(await screen.findByRole('button', { name: 'Design' }))
    await within(await screen.findByRole('navigation', { name: 'Page outline' })).findByRole(
      'button',
      {
        name: /^Text: Say what/,
      },
    )
    await pick(/^Text: Say what/)
    const editing = (await waitFor(() => {
      const element = document.querySelector('.builder-canvas .builder-text')
      if (!element) throw new Error('The text isn’t being edited')
      return element
    })) as HTMLElement & {
      editor: { commands: { setContent: (doc: unknown, options: unknown) => void } }
    }
    const paragraph = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] })
    act(() =>
      editing.editor.commands.setContent(
        { type: 'doc', content: [paragraph('First line'), paragraph('Second line')] },
        { emitUpdate: true },
      ),
    )
    await within(outline()).findByRole('button', { name: /^Text: Second line/ })
    // Both are in the page, but the canvas shows them once: inside the editor typing them.
    expect(
      document.querySelectorAll('.builder-canvas .builder-block[data-type="paragraph"]'),
    ).toHaveLength(1)
    expect(editing.querySelectorAll('p')).toHaveLength(2)
    // Selecting something else, they're blocks of their own.
    await pick(/^Section/)
    await waitFor(() =>
      expect(
        document.querySelectorAll('.builder-canvas .builder-block[data-type="paragraph"]'),
      ).toHaveLength(2),
    )
  }, 30_000)

  test('shortcuts: delete, undo, duplicate and move, away from text being typed', async () => {
    openAdmin(browserAs('super_admin'), '/admin/content/page/edit')
    await userEvent.click(await screen.findByRole('button', { name: 'Design' }))
    await within(await screen.findByRole('navigation', { name: 'Page outline' })).findByRole(
      'button',
      {
        name: /^Section/,
      },
    )
    await pick(/^Section/)
    await userEvent.click(screen.getByRole('button', { name: /^Space/ }))
    expect(outlineLabels()).toContain('Space')
    const space = within(outline()).getByRole('button', { name: /^Space/ })
    space.focus()
    await userEvent.keyboard('{Control>}d{/Control}')
    expect(outlineLabels().filter((each) => each === 'Space')).toHaveLength(2)
    await userEvent.keyboard('{Delete}')
    expect(outlineLabels().filter((each) => each === 'Space')).toHaveLength(1)
    await userEvent.keyboard('{Control>}z{/Control}')
    expect(outlineLabels().filter((each) => each === 'Space')).toHaveLength(2)
    await userEvent.click(
      within(outline()).getAllByRole('button', { name: /^Space/ })[0] as HTMLElement,
    )
    await userEvent.keyboard('{Alt>}{ArrowUp}{/Alt}')
    const labels = outlineLabels()
    expect(labels.indexOf('Space')).toBeLessThan(
      labels.findIndex((each) => each.startsWith('Text')),
    )
  }, 30_000)

  test('people who can’t edit a page see it, but can’t change it', async () => {
    const created = await server.request('/api/posts', {
      method: 'POST',
      headers: { cookie: cookies.super_admin, 'content-type': 'application/json' },
      body: JSON.stringify({
        type: 'page',
        slug: 'not-theirs',
        title: 'Not theirs',
        status: 'published',
        publishedAt: '2025-01-01T00:00:00Z',
        contentAst: {
          type: 'doc',
          content: [
            {
              type: 'section',
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Look only' }] }],
            },
          ],
        },
      }),
    })
    const { id } = (await created.json()) as { id: string }
    openAdmin(browserAs('author'), `/admin/content/page/edit?id=${id}`)
    await within(await screen.findByRole('navigation', { name: 'Page outline' })).findByRole(
      'button',
      {
        name: /^Text: Look only/,
      },
    )
    expect(htmlOf(document.querySelector('.builder-handle'))).toBeNull()
    const palette = screen.getByRole('region', { name: 'Elements' })
    const section = within(palette).getByRole('button', { name: /^Section/ }) as HTMLButtonElement
    expect(section.disabled).toBe(true)
  }, 30_000)
})
