import type { AstDoc, AstNode } from '@funa-cms/shared'
import { getSchema } from '@tiptap/react'
import { contentExtensions } from './extensions'
import { PRESERVED } from './preserved-node'

let known: ReadonlySet<string> | null = null

/** Every node the text editor's schema names. */
function knownNodes(): ReadonlySet<string> {
  if (!known) known = new Set(Object.keys(getSchema(contentExtensions('')).nodes))
  return known
}

/** A document with each block the editor can't hold wrapped, so nothing is lost on the way in. */
export function wrapUnknown(document: AstDoc): AstDoc {
  const names = knownNodes()
  const visit = (node: AstNode): AstNode => {
    if (!names.has(node.type)) return { type: PRESERVED, attrs: { node } }
    return node.content ? { ...node, content: node.content.map(visit) } : node
  }
  return { ...document, content: document.content.map(visit) }
}

/** The editor's document with every wrapped block back as it was. */
export function unwrapUnknown(document: AstDoc): AstDoc {
  const visit = (node: AstNode): AstNode | null => {
    if (node.type === PRESERVED) {
      const kept = node.attrs?.['node']
      return kept && typeof kept === 'object' ? (kept as AstNode) : null
    }
    if (!node.content) return node
    return {
      ...node,
      content: node.content.map(visit).filter((child): child is AstNode => child !== null),
    }
  }
  return {
    ...document,
    content: document.content.map(visit).filter((child): child is AstNode => child !== null),
  }
}
