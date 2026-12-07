import type { AstDoc, AstMark, AstNode } from './ast'
import { cleanDesign, type Design } from './design'

/**
 * The page as the visual editor (editor v2) works on it: a flat map of nodes, each with an id, its
 * parent and its children in order, its settings (`props`) apart from its styles (`styles`), and, for
 * a block of text, its words as the text editor keeps them. A flat map lets the editor find, change and
 * move one node without walking or copying the whole page, and lets each node on the canvas redraw on
 * its own.
 *
 * The page is still stored as it always was, as a tree (`AstDoc`): that's what the website renders,
 * what revisions record and what plugins read. `toPageModel` and `toAstDoc` convert between the two
 * without losing or changing anything, so a page opened in the new editor and saved untouched is the
 * same page, value for value. Ids live only in the editor; a page loaded again gets new ones.
 */

/** What every page saved by the new editor is marked with, on the document itself. */
export const EDITOR_VERSION = 2
export type EditorVersion = 1 | 2

/**
 * Which editor last saved a page: 2 for the new visual editor, 1 for everything before it. The mark is
 * part of the content, so each revision records it too, and restoring an old revision restores it.
 */
export const editorVersionOf = (doc: AstDoc): EditorVersion =>
  doc.attrs?.['editor'] === EDITOR_VERSION ? 2 : 1

/** The page marked as saved by an editor. Version 1 takes the mark away, leaving the page as it was. */
export function withEditorVersion(doc: AstDoc, version: EditorVersion): AstDoc {
  const { editor: _old, ...rest } = doc.attrs ?? {}
  if (version === 1) {
    const { attrs: _attrs, ...withoutAttrs } = doc
    return Object.keys(rest).length > 0 ? { ...withoutAttrs, attrs: rest } : withoutAttrs
  }
  return { ...doc, attrs: { ...rest, editor: EDITOR_VERSION } }
}

/**
 * Blocks whose words are one piece of rich text, typed and formatted in the text editor: their inline
 * content (text, marks, list items, table cells) stays a small tree of its own inside the node, rather
 * than every run of text becoming a node of the page.
 */
export const RICH_TEXT_TYPES: ReadonlySet<string> = new Set([
  'heading',
  'paragraph',
  'bulletList',
  'orderedList',
  'blockquote',
  'codeBlock',
  'table',
])

export interface PageNode {
  id: string
  type: string
  /** Null only for the page itself. */
  parentId: string | null
  /** The node's own nodes, in order. Empty for a block of rich text, whose words are in `rich`. */
  children: string[]
  /** Its settings: everything in the stored `attrs` but its styles. */
  props: Record<string, unknown>
  /**
   * Its styles as stored: desktop's, and the tablet's and phone's where they differ, the devices it's
   * hidden on, its animation and hover effect. Kept exactly as stored; read through `stylesOf`, which
   * drops anything not allowed.
   */
  styles?: unknown
  /** For a block of rich text: its words, as the text editor keeps them. */
  rich?: AstNode[]
  /** For text outside a block of rich text, such as a plugin's own. */
  text?: string
  marks?: AstMark[]
  /** Keeps the stored shape exact: an `attrs` or `content` that was there, but empty. */
  keep?: { attrs?: true; content?: true }
}

export interface PageModel {
  rootId: string
  nodes: Record<string, PageNode>
}

/** A node's styles, with anything not allowed dropped, as the website reads them. */
export const stylesOf = (node: PageNode): Design | null => cleanDesign(node.styles)

/** Makes ids for nodes. A fresh one each call; tests pass a counter to get the same ids every time. */
export type IdMaker = () => string

let counter = 0
/** Short ids, unique in this browser tab or process, which is as far as ids reach. */
export const defaultIdMaker: IdMaker = () => {
  counter += 1
  return `n${counter.toString(36)}${Math.random().toString(36).slice(2, 6)}`
}

const isEmpty = (value: Record<string, unknown>) => Object.keys(value).length === 0

/** The flat model of a stored page. Nothing is dropped: anything unknown is kept as it is. */
export function toPageModel(doc: AstDoc, makeId: IdMaker = defaultIdMaker): PageModel {
  const nodes: Record<string, PageNode> = {}
  const add = (node: AstNode | AstDoc, parentId: string | null): string => {
    const id = makeId()
    const { design, ...props } = node.attrs ?? {}
    const entry: PageNode = { id, type: node.type, parentId, children: [], props }
    if (design !== undefined) entry.styles = design
    const keep: NonNullable<PageNode['keep']> = {}
    if (node.attrs && isEmpty(node.attrs)) keep.attrs = true
    const content = node.content
    if (content && content.length === 0) keep.content = true
    if ('text' in node && node.text !== undefined) entry.text = node.text
    if ('marks' in node && node.marks !== undefined) entry.marks = node.marks
    if (!isEmpty(keep)) entry.keep = keep
    nodes[id] = entry
    if (content && content.length > 0) {
      if (RICH_TEXT_TYPES.has(node.type)) entry.rich = content
      else entry.children = content.map((child) => add(child, id))
    }
    return id
  }
  const rootId = add(doc, null)
  return { rootId, nodes }
}

/** One node of the stored tree, with everything under it. `named`, if given, learns each node's id. */
function toAstNode(model: PageModel, id: string, named?: Map<AstNode, string>): AstNode {
  const node = model.nodes[id]
  if (!node) throw new Error(`The page has no node ${id}`)
  const out: AstNode = { type: node.type }
  const attrs: Record<string, unknown> = { ...node.props }
  if (node.styles !== undefined) attrs['design'] = node.styles
  if (!isEmpty(attrs) || node.keep?.attrs) out.attrs = attrs
  if (node.marks !== undefined) out.marks = node.marks
  const content = node.rich ?? node.children.map((child) => toAstNode(model, child, named))
  if (content.length > 0 || node.keep?.content) out.content = content
  if (node.text !== undefined) out.text = node.text
  named?.set(out, id)
  return out
}

/** One node of the page, with everything under it, as the stored element it came from. */
export const astNodeOf = (model: PageModel, id: string): AstNode => toAstNode(model, id)

/**
 * The stored tree of a page, exactly as `toPageModel` found it, with the editor's changes. With
 * `named`, it also learns which editor id each node of the tree came from, so what's drawn from the
 * tree can be traced back to the editor's nodes.
 */
export function toAstDoc(model: PageModel, named?: Map<AstNode, string>): AstDoc {
  const root = toAstNode(model, model.rootId, named)
  if (root.type !== 'doc') throw new Error('A page starts with its document')
  const doc: AstDoc = { type: 'doc', content: root.content ?? [] }
  named?.set(doc as unknown as AstNode, model.rootId)
  if (root.attrs) doc.attrs = root.attrs
  return doc
}

/** Every node under one, the node itself first, in the page's order. */
export function subtreeIds(model: PageModel, id: string): string[] {
  const ids: string[] = []
  const stack = [id]
  while (stack.length > 0) {
    const next = stack.pop() as string
    ids.push(next)
    const children = model.nodes[next]?.children ?? []
    for (let index = children.length - 1; index >= 0; index -= 1) {
      stack.push(children[index] as string)
    }
  }
  return ids
}

/**
 * A node and everything under it as new nodes with new ids, for copying, duplicating and pasting,
 * so a copy never shares an id with what it was copied from. Values are copied too, so changing the
 * copy never changes the original.
 */
export function cloneSubtree(
  model: PageModel,
  id: string,
  makeId: IdMaker = defaultIdMaker,
): { rootId: string; nodes: Record<string, PageNode> } {
  const fresh = new Map(subtreeIds(model, id).map((old) => [old, makeId()]))
  const nodes: Record<string, PageNode> = {}
  for (const [old, next] of fresh) {
    const node = model.nodes[old] as PageNode
    nodes[next] = {
      ...structuredClone(node),
      id: next,
      parentId: old === id ? null : (fresh.get(node.parentId as string) ?? null),
      children: node.children.map((child) => fresh.get(child) as string),
    }
  }
  return { rootId: fresh.get(id) as string, nodes }
}

/**
 * What's wrong with a model, if anything: a child that names another parent, a node listed twice, a
 * node nothing reaches, or a loop. The editor keeps these true after every change; tests check them.
 */
export function problemsOf(model: PageModel): string[] {
  const problems: string[] = []
  const root = model.nodes[model.rootId]
  if (!root) return [`No root node ${model.rootId}`]
  if (root.parentId !== null) problems.push('The root has a parent')
  const seen = new Set<string>()
  const stack = [model.rootId]
  while (stack.length > 0) {
    const id = stack.pop() as string
    if (seen.has(id)) {
      problems.push(`${id} is reached twice`)
      continue
    }
    seen.add(id)
    const node = model.nodes[id]
    if (!node) {
      problems.push(`${id} is listed but missing`)
      continue
    }
    if (node.id !== id) problems.push(`${id} calls itself ${node.id}`)
    if (node.rich && node.children.length > 0) problems.push(`${id} has both words and children`)
    for (const child of node.children) {
      const entry = model.nodes[child]
      if (entry && entry.parentId !== id) {
        problems.push(`${child} is under ${id} but names ${entry.parentId} as its parent`)
      }
      stack.push(child)
    }
  }
  for (const id of Object.keys(model.nodes)) {
    if (!seen.has(id)) problems.push(`${id} isn't on the page`)
  }
  return problems
}
