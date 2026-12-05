import { describe, expect, test } from 'bun:test'
import {
  type AstDoc,
  cloneSubtree,
  EDITOR_VERSION,
  editorVersionOf,
  type PageModel,
  problemsOf,
  stylesOf,
  subtreeIds,
  toAstDoc,
  toPageModel,
  withEditorVersion,
} from '../src'

/** Ids that are the same on every run, so tests can name nodes. */
const counting = () => {
  let n = 0
  return () => {
    n += 1
    return `id${n}`
  }
}

/** A page built in the page builder: sections, columns, styles per device, a plugin's block. */
const designed: AstDoc = {
  type: 'doc',
  content: [
    {
      type: 'section',
      attrs: {
        width: 'wide',
        padding: 'large',
        background: 'accent',
        design: {
          base: { paddingTop: 'xlarge' },
          phone: { paddingTop: 'small' },
          hidden: ['tablet'],
          animation: 'rise',
        },
      },
      content: [
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Hello' }] },
        {
          type: 'columns',
          attrs: { widths: [60, 40] },
          content: [
            {
              type: 'column',
              content: [
                {
                  type: 'paragraph',
                  content: [
                    { type: 'text', text: 'Some ' },
                    { type: 'text', text: 'bold', marks: [{ type: 'bold' }] },
                    {
                      type: 'text',
                      text: ' and a link',
                      marks: [{ type: 'link', attrs: { href: 'https://example.com' } }],
                    },
                  ],
                },
                {
                  type: 'bulletList',
                  content: [
                    {
                      type: 'listItem',
                      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'One' }] }],
                    },
                  ],
                },
              ],
            },
            {
              type: 'column',
              content: [
                { type: 'image', attrs: { mediaId: 'm1', alt: 'A boat', src: '/media/boat.png' } },
                {
                  type: 'buttons',
                  content: [
                    { type: 'button', attrs: { label: 'Go', href: '/go', style: 'primary' } },
                  ],
                },
              ],
            },
          ],
        },
        { type: 'acme:pricing', attrs: { plan: 'pro' } },
      ],
    },
  ],
}

/** Shapes a careless converter loses: empty attrs and content, text outside a text block, the unknown. */
const awkward: AstDoc = {
  type: 'doc',
  attrs: { lang: 'dv' },
  content: [
    { type: 'paragraph' },
    { type: 'paragraph', attrs: {} },
    { type: 'section', attrs: {}, content: [] },
    {
      type: 'someone:widget',
      attrs: { design: { base: { notAStyle: 'x' } } },
      content: [{ type: 'text', text: 'kept', marks: [{ type: 'italic' }] }],
    },
    { type: 'horizontalRule' },
  ],
}

describe('the page model', () => {
  test('a page comes back from it exactly as it went in', () => {
    for (const doc of [designed, awkward, { type: 'doc', content: [] } as AstDoc]) {
      const model = toPageModel(doc)
      expect(problemsOf(model)).toEqual([])
      expect(toAstDoc(model)).toEqual(doc)
      // And again, from what came back.
      expect(toAstDoc(toPageModel(toAstDoc(model)))).toEqual(doc)
    }
  })

  test('nodes are flat, each knowing its parent and its children in order', () => {
    const model = toPageModel(designed, counting())
    const root = model.nodes[model.rootId]
    expect(root?.type).toBe('doc')
    expect(root?.parentId).toBeNull()
    const section = model.nodes[root?.children[0] as string]
    expect(section?.type).toBe('section')
    expect(section?.parentId).toBe(model.rootId)
    expect(section?.children.map((id) => model.nodes[id]?.type)).toEqual([
      'heading',
      'columns',
      'acme:pricing',
    ])
    // Every node is in the map, the rich text's own runs aren't: they stay with their block.
    expect(Object.values(model.nodes).map((node) => node.type)).not.toContain('text')
    // The page, its section, heading, columns, two columns, a paragraph, a list, an image, a row of
    // buttons and its button, and the plugin's block.
    expect(Object.keys(model.nodes)).toHaveLength(12)
  })

  test('settings and styles are kept apart; styles are read with anything not allowed dropped', () => {
    const model = toPageModel(designed, counting())
    const section = Object.values(model.nodes).find((node) => node.type === 'section')
    expect(section?.props).toEqual({ width: 'wide', padding: 'large', background: 'accent' })
    expect(stylesOf(section as NonNullable<typeof section>)).toEqual({
      base: { paddingTop: 'xlarge' },
      phone: { paddingTop: 'small' },
      hidden: ['tablet'],
      animation: 'rise',
    })
    const widget = Object.values(toPageModel(awkward).nodes).find(
      (node) => node.type === 'someone:widget',
    )
    // Stored as it was, so nothing is lost, but nothing unknown reaches a page either.
    expect(widget?.styles).toEqual({ base: { notAStyle: 'x' } })
    expect(stylesOf(widget as NonNullable<typeof widget>)).toBeNull()
  })

  test('a block of text keeps its words, marks and list items as one piece', () => {
    const model = toPageModel(designed)
    const paragraph = Object.values(model.nodes).find((node) => node.type === 'paragraph')
    expect(paragraph?.children).toEqual([])
    expect(paragraph?.rich?.[1]).toEqual({ type: 'text', text: 'bold', marks: [{ type: 'bold' }] })
    const list = Object.values(model.nodes).find((node) => node.type === 'bulletList')
    expect(list?.rich?.[0]?.type).toBe('listItem')
  })
})

describe('which editor saved a page', () => {
  test('a page without the mark is the old editor’s; the new editor marks what it saves', () => {
    expect(editorVersionOf(designed)).toBe(1)
    const marked = withEditorVersion(designed, 2)
    expect(marked.attrs).toEqual({ editor: EDITOR_VERSION })
    expect(editorVersionOf(marked)).toBe(2)
    // The mark travels through the model, like everything else on the document.
    expect(editorVersionOf(toAstDoc(toPageModel(marked)))).toBe(2)
    // Taking it away leaves the page as it was, and the document's other settings alone.
    expect(withEditorVersion(marked, 1)).toEqual(designed)
    expect(withEditorVersion(withEditorVersion(awkward, 2), 1)).toEqual(awkward)
  })
})

describe('copying part of a page', () => {
  test('gives every node a new id, keeps its shape, and shares nothing with the original', () => {
    const model = toPageModel(designed, counting())
    const section = model.nodes[model.rootId]?.children[0] as string
    const copy = cloneSubtree(model, section, counting())
    const originalIds = new Set(subtreeIds(model, section))
    const copyIds = Object.keys(copy.nodes)
    expect(copyIds).toHaveLength(originalIds.size)
    expect(copy.nodes[copy.rootId]?.parentId).toBeNull()
    // Put back under the page, it's a page of its own with the same content.
    const page: PageModel = {
      rootId: 'page',
      nodes: {
        page: { id: 'page', type: 'doc', parentId: null, children: [copy.rootId], props: {} },
        ...Object.fromEntries(
          Object.entries(copy.nodes).map(([id, node]) => [
            id,
            id === copy.rootId ? { ...node, parentId: 'page' } : node,
          ]),
        ),
      },
    }
    expect(problemsOf(page)).toEqual([])
    expect(toAstDoc(page)).toEqual(designed)
    // Changing the copy leaves the original alone.
    ;(copy.nodes[copy.rootId]?.props as Record<string, unknown>)['width'] = 'full'
    expect(model.nodes[section]?.props['width']).toBe('wide')
  })

  test('cutting off the node’s own parent, whatever it was', () => {
    const model = toPageModel(designed, counting())
    const heading = Object.values(model.nodes).find((node) => node.type === 'heading')?.id as string
    const copy = cloneSubtree(model, heading, counting())
    expect(Object.keys(copy.nodes)).toHaveLength(1)
    expect(copy.nodes[copy.rootId]?.parentId).toBeNull()
  })
})

describe('a model that has gone wrong', () => {
  test('is caught: a wrong parent, a node twice, a stray node, a missing one', () => {
    const fresh = () => toPageModel(designed, counting())
    const wrongParent = fresh()
    const heading = Object.values(wrongParent.nodes).find((node) => node.type === 'heading')
    if (heading) heading.parentId = 'elsewhere'
    expect(problemsOf(wrongParent).join()).toContain('names elsewhere as its parent')

    const twice = fresh()
    const section = twice.nodes[twice.nodes[twice.rootId]?.children[0] as string]
    section?.children.push(section.children[0] as string)
    expect(problemsOf(twice).join()).toContain('reached twice')

    const stray = fresh()
    stray.nodes['loose'] = {
      id: 'loose',
      type: 'paragraph',
      parentId: null,
      children: [],
      props: {},
    }
    expect(problemsOf(stray)).toContain("loose isn't on the page")

    const missing = fresh()
    missing.nodes[missing.rootId]?.children.push('ghost')
    expect(problemsOf(missing)).toContain('ghost is listed but missing')
    expect(() => toAstDoc(missing)).toThrow('no node ghost')
  })
})

describe('a large page', () => {
  test('converts both ways quickly enough for the editor to open it at once', () => {
    const big: AstDoc = {
      type: 'doc',
      content: Array.from({ length: 500 }, (_, n) => ({
        type: 'section',
        attrs: { design: { base: { paddingTop: 'large' } } },
        content: Array.from({ length: 20 }, (_, m) => ({
          type: 'paragraph',
          content: [{ type: 'text', text: `Section ${n}, paragraph ${m}` }],
        })),
      })),
    }
    const started = performance.now()
    const model = toPageModel(big)
    const back = toAstDoc(model)
    const took = performance.now() - started
    expect(Object.keys(model.nodes)).toHaveLength(1 + 500 + 500 * 20)
    expect(back).toEqual(big)
    expect(took).toBeLessThan(500)
  })
})
