import { mergeAttributes, Node } from '@tiptap/react'

/**
 * Blocks the text editor has no node for, such as a plugin's, or one from a plugin that's switched
 * off. ProseMirror drops anything its schema doesn't name, so each such block goes into the editor
 * wrapped in a `preservedBlock`, which keeps the whole block as it was, and comes out unwrapped again.
 * It can be moved or deleted here; it's changed in the page builder.
 */
export const PRESERVED = 'preservedBlock'

export const PreservedBlock = Node.create({
  name: PRESERVED,
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,
  addAttributes: () => ({
    node: {
      default: null,
      parseHTML: (element: HTMLElement) => {
        const raw = element.getAttribute('data-of-node')
        if (raw === null) return null
        try {
          return JSON.parse(raw) as unknown
        } catch {
          return null
        }
      },
      renderHTML: (attributes: Record<string, unknown>) =>
        attributes['node'] ? { 'data-of-node': JSON.stringify(attributes['node']) } : {},
    },
  }),
  parseHTML: () => [{ tag: 'div[data-type="of-preserved"]' }],
  renderHTML: ({ HTMLAttributes, node }) => {
    const kept = node.attrs['node'] as { type?: unknown } | null
    const type = typeof kept?.type === 'string' ? kept.type : 'block'
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-type': 'of-preserved',
        class: 'editor-layout editor-preserved',
      }),
      `${type}: kept as it is. Change it in the page builder.`,
    ]
  },
})
