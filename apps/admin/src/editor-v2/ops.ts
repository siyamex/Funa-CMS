import {
  type Animation,
  type AstNode,
  cloneSubtree,
  type DesignProperty,
  type Device,
  defaultIdMaker,
  type HoverEffect,
  type IdMaker,
  type PageModel,
  type PageNode,
  subtreeIds,
  toPageModel,
  withAnimation,
  withDesignValues,
  withHidden,
  withHover,
  withHoverValues,
} from '@funa-cms/shared'
import { current, isDraft } from 'immer'
import { canContain } from '../builder/model'

/**
 * Every change the visual editor makes to a page, as plain functions on the page model. Each takes a
 * model it may change in place (the store hands it an immer draft, so the page's earlier states are
 * kept for undo without copying it) and says whether it did anything. None of them leaves the model
 * broken: a move that would put a node inside itself, or somewhere it can't go, changes nothing.
 */

/** A piece of a page ready to be placed: its root and the nodes under it, with the root's parent unset. */
export interface Fragment {
  rootId: string
  nodes: Record<string, PageNode>
}

/** A stored element (what the palette and the pre-made sections make) as a fragment. */
export function fragmentOfAst(node: AstNode, makeId: IdMaker = defaultIdMaker): Fragment {
  const model = toPageModel({ type: 'doc', content: [node] }, makeId)
  const root = model.nodes[model.rootId] as PageNode
  const rootId = root.children[0] as string
  const { [model.rootId]: _doc, ...nodes } = model.nodes
  const top = nodes[rootId] as PageNode
  nodes[rootId] = { ...top, parentId: null }
  return { rootId, nodes }
}

/** What the page's own nodes are called, for a node's parent that is the page. */
export const typeOf = (model: PageModel, id: string): string | undefined => model.nodes[id]?.type

/** Whether `child` may be placed under `parentId`, by the page builder's rules of what holds what. */
export function canPlace(model: PageModel, parentId: string, childType: string): boolean {
  const parent = model.nodes[parentId]
  if (!parent || parent.rich) return false
  return canContain(parent.type, childType)
}

/** Whether `id` is `ancestorId` or somewhere under it. */
export function isWithin(model: PageModel, id: string, ancestorId: string): boolean {
  for (let at: string | null | undefined = id; at; at = model.nodes[at]?.parentId) {
    if (at === ancestorId) return true
  }
  return false
}

/** The nodes from the page down to `id`, the page first. */
export function pathTo(model: PageModel, id: string): string[] {
  const path: string[] = []
  for (let at: string | null | undefined = id; at; at = model.nodes[at]?.parentId) path.unshift(at)
  return path
}

/** Where a node sits: its parent and its place among the parent's children. */
export function placeOf(model: PageModel, id: string): { parentId: string; index: number } | null {
  const parentId = model.nodes[id]?.parentId
  if (!parentId) return null
  const index = model.nodes[parentId]?.children.indexOf(id) ?? -1
  return index === -1 ? null : { parentId, index }
}

/** Adds a fragment under `parentId` at `index` (the end by default). Returns its root's id, or null. */
export function insertFragment(
  model: PageModel,
  fragment: Fragment,
  parentId: string,
  index?: number,
): string | null {
  const root = fragment.nodes[fragment.rootId]
  const parent = model.nodes[parentId]
  if (!root || !parent || !canPlace(model, parentId, root.type)) return null
  for (const [id, node] of Object.entries(fragment.nodes)) {
    model.nodes[id] = id === fragment.rootId ? { ...node, parentId } : node
  }
  const at =
    index === undefined
      ? parent.children.length
      : Math.max(0, Math.min(index, parent.children.length))
  parent.children.splice(at, 0, fragment.rootId)
  return fragment.rootId
}

/** Takes a node and everything under it off the page. The page itself can't be removed. */
export function removeNode(model: PageModel, id: string): boolean {
  const node = model.nodes[id]
  const parent = node?.parentId ? model.nodes[node.parentId] : null
  if (!node || !parent) return false
  parent.children = parent.children.filter((child) => child !== id)
  for (const gone of subtreeIds(model, id)) delete model.nodes[gone]
  return true
}

/**
 * Moves a node to `index` under `parentId`, where `index` counts the parent's children as they are
 * before the move. Refuses a node into itself or its own descendants, and anywhere it can't go.
 */
export function moveNode(model: PageModel, id: string, parentId: string, index: number): boolean {
  const node = model.nodes[id]
  const from = placeOf(model, id)
  if (!node || !from || !model.nodes[parentId]) return false
  if (isWithin(model, parentId, id)) return false
  if (!canPlace(model, parentId, node.type)) return false
  const oldParent = model.nodes[from.parentId] as PageNode
  oldParent.children.splice(from.index, 1)
  const target = model.nodes[parentId] as PageNode
  // Removing it from earlier in the same list moves everything after it up by one.
  const shifted = from.parentId === parentId && index > from.index ? index - 1 : index
  const at = Math.max(0, Math.min(shifted, target.children.length))
  target.children.splice(at, 0, id)
  node.parentId = parentId
  return true
}

/** Moves a node one place up or down among its siblings. False at the end of the line. */
export function nudgeNode(model: PageModel, id: string, by: -1 | 1): boolean {
  const from = placeOf(model, id)
  if (!from) return false
  const count = model.nodes[from.parentId]?.children.length ?? 0
  if (by === -1 ? from.index === 0 : from.index >= count - 1) return false
  return moveNode(model, id, from.parentId, by === -1 ? from.index - 1 : from.index + 2)
}

/** A copy of a node right after it, with new ids. Returns the copy's id, or null. */
export function duplicateNode(model: PageModel, id: string, makeId?: IdMaker): string | null {
  const from = placeOf(model, id)
  if (!from) return null
  // structuredClone can't copy an immer draft, so the copy is made from a plain snapshot of it.
  const copy = cloneSubtree(isDraft(model) ? current(model) : model, id, makeId)
  return insertFragment(model, copy, from.parentId, from.index + 1)
}

/** Changes a node's settings: a value of `undefined` takes that setting away. */
export function setProps(model: PageModel, id: string, changes: Record<string, unknown>): boolean {
  const node = model.nodes[id]
  if (!node) return false
  for (const [key, value] of Object.entries(changes)) {
    if (value === undefined) delete node.props[key]
    else node.props[key] = value
  }
  return true
}

/**
 * Changes one device's styles: `undefined` takes a style away so the device goes back to what it
 * inherits. Values the site wouldn't draw are refused one at a time.
 */
export function setStyles(
  model: PageModel,
  id: string,
  device: Device,
  changes: Partial<Record<DesignProperty, string | undefined>>,
): boolean {
  const node = model.nodes[id]
  if (!node) return false
  const next = withDesignValues(node.styles, device, changes)
  if (next === undefined) delete node.styles
  else node.styles = next
  return true
}

/** The outermost of some nodes: those with none of the others above them, in page order. */
export function outermost(model: PageModel, ids: readonly string[]): string[] {
  const wanted = new Set(ids.filter((id) => model.nodes[id] && id !== model.rootId))
  const kept = [...wanted].filter((id) => {
    for (let at = model.nodes[id]?.parentId; at; at = model.nodes[at]?.parentId) {
      if (wanted.has(at)) return false
    }
    return true
  })
  const order = subtreeIds(model, model.rootId)
  return kept.sort((a, b) => order.indexOf(a) - order.indexOf(b))
}

/** Shows or hides a node on one device. Hidden elements are still on the page, and still editable. */
export function setHidden(model: PageModel, id: string, device: Device, hidden: boolean): boolean {
  const node = model.nodes[id]
  if (!node) return false
  const next = withHidden(node.styles, device, hidden)
  if (next === undefined) delete node.styles
  else node.styles = next
  return true
}

/** Replaces a text block's words, as read back from the canvas. Nothing left takes the words away. */
export function setRich(model: PageModel, id: string, rich: AstNode[]): boolean {
  const node = model.nodes[id]
  if (!node || node.children.length > 0) return false
  if (rich.length === 0) delete node.rich
  else node.rich = rich
  return true
}

/** The words of a paragraph or heading, or of a list's items run together with line breaks. */
function flatWords(node: PageNode): AstNode[] {
  const words: AstNode[] = []
  const take = (blocks: readonly AstNode[]) => {
    for (const block of blocks) {
      if (block.type === 'text' || block.type === 'hardBreak') words.push(block)
      else if (block.type === 'paragraph') {
        if (words.length > 0) words.push({ type: 'hardBreak' })
        words.push(...(block.content ?? []))
      } else take(block.content ?? [])
    }
  }
  if (node.type === 'paragraph' || node.type === 'heading') return [...(node.rich ?? [])]
  take(node.rich ?? [])
  return words
}

/**
 * Makes a paragraph or heading a bulleted or numbered list, or a list a paragraph, keeping its words. A
 * list's items run together as one paragraph with a line break between them.
 */
export function convertText(
  model: PageModel,
  id: string,
  to: 'paragraph' | 'bulletList' | 'orderedList',
): boolean {
  const node = model.nodes[id]
  if (!node || node.type === to) return false
  if (!['paragraph', 'heading', 'bulletList', 'orderedList'].includes(node.type)) return false
  if (node.type === 'bulletList' && to === 'orderedList') {
    node.type = to
    return true
  }
  if (node.type === 'orderedList' && to === 'bulletList') {
    node.type = to
    return true
  }
  const words = flatWords(node)
  node.type = to
  // A heading's level and a list's start don't carry over.
  const { level: _level, start: _start, ...props } = node.props
  node.props = props
  if (to === 'paragraph') {
    if (words.length > 0) node.rich = words
    else delete node.rich
  } else {
    node.rich = [
      {
        type: 'listItem',
        content: [words.length > 0 ? { type: 'paragraph', content: words } : { type: 'paragraph' }],
      },
    ]
  }
  return true
}

/** A new paragraph right after a text block, holding the words that were after the caret. */
export function splitAfter(
  model: PageModel,
  id: string,
  tail: AstNode[],
  makeId?: IdMaker,
): string | null {
  const from = placeOf(model, id)
  if (!from) return null
  const paragraph: AstNode =
    tail.length > 0 ? { type: 'paragraph', content: tail } : { type: 'paragraph' }
  return insertFragment(model, fragmentOfAst(paragraph, makeId), from.parentId, from.index + 1)
}

/** A node's styles, copied so they can be put on others. Nothing is shared with the node. */
export function copyStyles(model: PageModel, id: string): unknown | null {
  const styles = model.nodes[id]?.styles
  return styles === undefined ? null : structuredClone(isDraft(styles) ? current(styles) : styles)
}

/** Puts copied styles on nodes, replacing theirs. Nodes that can't be styled, like text, aren't asked. */
export function pasteStyles(
  model: PageModel,
  ids: readonly string[],
  styles: unknown | null,
): number {
  let count = 0
  for (const id of ids) {
    const node = model.nodes[id]
    if (!node || id === model.rootId) continue
    if (styles === null) delete node.styles
    else node.styles = structuredClone(styles)
    count += 1
  }
  return count
}

/**
 * Makes a row hold `count` columns. More adds empty ones; fewer folds what the removed columns held into
 * the last one kept, so no content is lost. Columns' own widths start over, since the shares no longer add up.
 */
export function setColumnCount(
  model: PageModel,
  id: string,
  count: number,
  makeId?: IdMaker,
): boolean {
  const row = model.nodes[id]
  if (row?.type !== 'columns' || count < 1 || count > 6) return false
  if (row.children.length === count) return false
  for (const child of row.children) {
    const column = model.nodes[child]
    if (column) delete column.props['width']
  }
  while (row.children.length < count) {
    const added = insertFragment(model, fragmentOfAst({ type: 'column', content: [] }, makeId), id)
    if (!added) return false
  }
  if (row.children.length > count) {
    const keep = row.children[count - 1] as string
    const kept = model.nodes[keep] as PageNode
    for (const removed of row.children.slice(count)) {
      const column = model.nodes[removed]
      for (const child of [...(column?.children ?? [])]) {
        const moved = model.nodes[child]
        if (moved) {
          moved.parentId = keep
          kept.children.push(child)
        }
      }
      if (column) column.children = []
      removeNode(model, removed)
    }
  }
  return true
}

/** Changes the styles an element has while the pointer is over it. `undefined` takes one away. */
export function setHoverStyles(
  model: PageModel,
  id: string,
  changes: Partial<Record<DesignProperty, string | undefined>>,
): boolean {
  const node = model.nodes[id]
  if (!node) return false
  const next = withHoverValues(node.styles, changes)
  if (next === undefined) delete node.styles
  else node.styles = next
  return true
}

/** Sets or takes away how an element comes into view, or what it does under the pointer. */
export function setEffect(
  model: PageModel,
  id: string,
  effect: { animation?: Animation | undefined; hover?: HoverEffect | undefined },
): boolean {
  const node = model.nodes[id]
  if (!node) return false
  let next: unknown = node.styles
  if ('animation' in effect) next = withAnimation(next, effect.animation)
  if ('hover' in effect) next = withHover(next, effect.hover)
  if (next === undefined) delete node.styles
  else node.styles = next
  return true
}
