import { describe, expect, test } from 'bun:test'
import type { AstDoc } from '@funa-cms/shared'
import { sampleArticles, samplePages } from '../src/sample/articles'
import { toDoc } from '../src/sample/sample-content'
import { type CheckedPage, checkPage, isBuilt, summarize } from '../src/services/editor-check'

/**
 * The read-only check that says whether each stored page opens in the new visual editor and comes back
 * unchanged. Nothing here touches a database: the check takes the stored content itself.
 */

const text = (value: string) => ({ type: 'text', text: value })
const built: AstDoc = {
  type: 'doc',
  content: [
    {
      type: 'section',
      attrs: {
        width: 'wide',
        design: {
          base: { paddingTop: 'large' },
          phone: { paddingTop: 'small' },
          hidden: ['tablet'],
        },
      },
      content: [
        { type: 'heading', attrs: { level: 2 }, content: [text('Hello')] },
        { type: 'siteMenu', attrs: { menu: 'footer', layout: 'row' } },
        { type: 'copyright', attrs: { text: '', align: 'center' } },
      ],
    },
  ],
}

describe('checking a stored page for the new editor', () => {
  test('a page the page builder made converts cleanly, and says which editor saved it', () => {
    expect(checkPage(built)).toEqual({
      status: 'converted',
      editor: 1,
      nodes: 4,
      notes: [],
      pluginBlocks: [],
      usesRichStyles: false,
    })
    const saved = { ...built, attrs: { editor: 2 } }
    expect(checkPage(saved).editor).toBe(2)
    expect(checkPage(saved).status).toBe('converted')
  })

  test('every sample article and page converts cleanly', () => {
    for (const article of [...sampleArticles, ...samplePages]) {
      const check = checkPage(toDoc(article.body))
      expect({ title: article.title, status: check.status }).toEqual({
        title: article.title,
        status: 'converted',
      })
    }
  })

  test('an empty page does too', () => {
    expect(checkPage({ type: 'doc', content: [] }).status).toBe('converted')
  })

  test('an element nothing draws makes it partial, and is kept; a plugin’s block is only listed', () => {
    const odd = checkPage({
      type: 'doc',
      content: [
        { type: 'oldWidget', content: [text('kept')] },
        { type: 'acme:pricing', attrs: { plan: 'pro' } },
        { type: 'paragraph', content: [text('Hi')] },
      ],
    })
    expect(odd.status).toBe('partial')
    expect(odd.notes).toEqual(['Elements nothing draws: oldWidget. Kept as they are.'])
    expect(odd.pluginBlocks).toEqual(['acme:pricing'])
    // A plugin block alone is complete: its plugin draws it, on or off it's kept exactly.
    const plugin = checkPage({ type: 'doc', content: [{ type: 'acme:pricing' }] })
    expect(plugin.status).toBe('converted')
    expect(plugin.pluginBlocks).toEqual(['acme:pricing'])
  })

  test('a style the website already ignores makes it partial, not lost', () => {
    const check = checkPage({
      type: 'doc',
      content: [
        { type: 'paragraph', attrs: { design: { base: { fontSize: 'large', radius: 'round' } } } },
        { type: 'paragraph', attrs: { design: 'nonsense' } },
      ],
    })
    expect(check.status).toBe('partial')
    expect(check.notes[0]).toContain('2 elements have a style the website already ignores')
  })

  test('the richer styles are noticed, and are not a problem', () => {
    for (const design of [
      { base: { paddingTop: '24px' } },
      { phone: { width: '50%' } },
      { base: { gradient: '90,#000000,#ffffff' } },
      { whenHovered: { opacity: '70' } },
      { base: { cornerTopStart: 'full' } },
    ]) {
      const check = checkPage({ type: 'doc', content: [{ type: 'paragraph', attrs: { design } }] })
      expect({ design, rich: check.usesRichStyles, status: check.status }).toEqual({
        design,
        rich: true,
        status: 'converted',
      })
    }
    expect(checkPage(built).usesRichStyles).toBe(false)
  })

  test('a page that isn’t one fails with a reason, and never throws', () => {
    for (const stored of [null, undefined, 'text', 3, [], {}, { type: 'page', content: [] }]) {
      const check = checkPage(stored)
      expect(check.status).toBe('failed')
      expect(check.notes[0]).toContain('isn’t a valid page'.replace('’', "'"))
    }
    // Text with nothing in it breaks the text editor, so it's refused.
    const empty = checkPage({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: '' }] }],
    })
    expect(empty.status).toBe('failed')
  })

  test('a page nested past the limit fails cleanly instead of overflowing', () => {
    let node: Record<string, unknown> = { type: 'paragraph' }
    for (let i = 0; i < 200; i += 1) node = { type: 'blockquote', content: [node] }
    const check = checkPage({ type: 'doc', content: [node] })
    expect(check.status).toBe('failed')
    expect(check.notes[0]).toContain('depth')
  })
})

describe('the summary', () => {
  const page = (built: boolean, check: ReturnType<typeof checkPage>): CheckedPage => ({
    id: 'x',
    type: 'page',
    slug: 'x',
    title: 'X',
    status: 'published',
    built,
    check,
  })

  test('counts each status, the pages laid out with the builder, and the newer editor’s', () => {
    const rich = {
      type: 'doc',
      content: [{ type: 'paragraph', attrs: { design: { base: { width: '9px' } } } }],
    }
    const pages = [
      page(true, checkPage(built)),
      page(false, checkPage({ type: 'doc', content: [] })),
      page(false, checkPage({ type: 'doc', content: [{ type: 'mystery' }] })),
      page(false, checkPage(null)),
      page(true, checkPage({ ...built, attrs: { editor: 2 } })),
      page(false, checkPage(rich)),
    ]
    expect(summarize(pages)).toEqual({
      total: 6,
      converted: 4,
      partial: 1,
      failed: 1,
      savedByNewEditor: 1,
      built: 2,
      usingRichStyles: 1,
    })
  })

  test('a page is built when it has sections', () => {
    expect(isBuilt(built)).toBe(true)
    expect(isBuilt({ type: 'doc', content: [{ type: 'savedSection' }] })).toBe(true)
    expect(isBuilt({ type: 'doc', content: [{ type: 'paragraph' }] })).toBe(false)
    expect(isBuilt(null)).toBe(false)
  })
})
