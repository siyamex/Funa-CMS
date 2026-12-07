import { type AstMark, type AstNode, isSafeUrl } from '@funa-cms/shared'

/**
 * Reads text typed on the canvas back into the editor's own form. While someone types, the browser
 * changes the live page: it adds `<b>`, `<span style>`, `<div>`, `&nbsp;` and whatever else it likes.
 * Only bold, italic, underline, links, line breaks, paragraphs and list items are kept; everything else
 * is dropped and its words stay. A link whose address isn't safe loses the link, never its words.
 */

/** The blocks whose words are edited on the canvas, with what each is made of. */
export const INLINE_TYPES: ReadonlySet<string> = new Set(['heading', 'paragraph'])
export const BLOCK_TYPES: ReadonlySet<string> = new Set(['blockquote', 'bulletList', 'orderedList'])
export const isTextEditable = (type: string): boolean =>
  INLINE_TYPES.has(type) || BLOCK_TYPES.has(type)

const MARK_BY_TAG: Record<string, string> = {
  B: 'bold',
  STRONG: 'bold',
  I: 'italic',
  EM: 'italic',
  U: 'underline',
}
/** Marks are written in this order, so the same words always make the same marks. */
const ORDER = ['bold', 'italic', 'underline', 'link']

const sameMarks = (a: readonly AstMark[] | undefined, b: readonly AstMark[] | undefined) =>
  JSON.stringify(a ?? []) === JSON.stringify(b ?? [])

/** Adds a run of text, joining it to the one before when they look alike. */
function push(out: AstNode[], text: string, marks: AstMark[]): void {
  if (text === '') return
  const last = out.at(-1)
  if (last?.type === 'text' && sameMarks(last.marks, marks)) {
    last.text = `${last.text ?? ''}${text}`
    return
  }
  out.push({ type: 'text', text, ...(marks.length > 0 ? { marks: [...marks] } : {}) })
}

function linkMark(element: Element): AstMark | null {
  const href = (element.getAttribute('href') ?? '').trim()
  if (href === '' || !isSafeUrl(href)) return null
  const newTab = element.getAttribute('target') === '_blank'
  return { type: 'link', attrs: { href, ...(newTab ? { target: '_blank' } : {}) } }
}

function inlineInto(node: Node, marks: AstMark[], out: AstNode[]): void {
  for (const child of Array.from(node.childNodes)) {
    if (child.nodeType === 3) {
      // A no-break space is how the browser holds a space at the end of a line; it's an ordinary one.
      push(out, (child.textContent ?? '').replace(/ /g, ' ').replace(/​/g, ''), marks)
    } else if (child.nodeType === 1) {
      const element = child as Element
      const tag = element.tagName
      // Code and styles aren't words.
      if (tag === 'SCRIPT' || tag === 'STYLE') continue
      if (tag === 'BR') {
        out.push({ type: 'hardBreak' })
        continue
      }
      let next = marks
      const mark = MARK_BY_TAG[tag]
      if (mark && !marks.some((each) => each.type === mark)) next = [...marks, { type: mark }]
      if (tag === 'A') {
        const link = linkMark(element)
        if (link) next = [...marks.filter((each) => each.type !== 'link'), link]
      }
      next = [...next].sort((a, b) => ORDER.indexOf(a.type) - ORDER.indexOf(b.type))
      inlineInto(element, next, out)
    }
  }
}

/** The words and line breaks inside an element, as a block's inline content. */
export function inlineFromElement(root: Node): AstNode[] {
  const out: AstNode[] = []
  inlineInto(root, [], out)
  // A browser keeps one line break at the end of a line it's editing, so the caret has somewhere to be.
  while (out.at(-1)?.type === 'hardBreak') out.pop()
  return out
}

const paragraphOf = (root: Node): AstNode => {
  const content = inlineFromElement(root)
  return content.length > 0 ? { type: 'paragraph', content } : { type: 'paragraph' }
}

/** The paragraphs inside a quote or a list item: its `<p>`s, or, if the browser made none, its text. */
function paragraphsFrom(root: Element): AstNode[] {
  const paragraphs = Array.from(root.children).filter((child) => child.tagName === 'P')
  if (paragraphs.length > 0) return paragraphs.map(paragraphOf)
  // Text and breaks directly inside, perhaps with divs where the browser split lines.
  const lines: Node[] = []
  let loose: Node[] = []
  const flush = () => {
    if (loose.length === 0) return
    const holder = root.ownerDocument.createElement('p')
    for (const part of loose) holder.appendChild(part.cloneNode(true))
    lines.push(holder)
    loose = []
  }
  for (const child of Array.from(root.childNodes)) {
    if (child.nodeType === 1 && ['UL', 'OL'].includes((child as Element).tagName)) continue
    if (child.nodeType === 1 && (child as Element).tagName === 'DIV') {
      flush()
      lines.push(child)
    } else loose.push(child)
  }
  flush()
  const made = lines.map(paragraphOf).filter((paragraph) => paragraph.content !== undefined)
  return made.length > 0 ? made : [{ type: 'paragraph' }]
}

function itemFrom(item: Element): AstNode {
  const content = paragraphsFrom(item)
  // A list inside an item, as the browser makes with the Tab key, stays inside it.
  for (const child of Array.from(item.children)) {
    if (child.tagName === 'UL' || child.tagName === 'OL') content.push(listFrom(child))
  }
  return { type: 'listItem', content }
}

function listFrom(list: Element): AstNode {
  const items = Array.from(list.children)
    .filter((child) => child.tagName === 'LI')
    .map(itemFrom)
  return {
    type: list.tagName === 'OL' ? 'orderedList' : 'bulletList',
    content: items.length > 0 ? items : [{ type: 'listItem', content: [{ type: 'paragraph' }] }],
  }
}

/**
 * What an edited block holds, ready to store as its `rich` content: the inline content of a heading or
 * paragraph, the paragraphs of a quote, the items of a list. Null for a block that isn't edited here.
 */
export function richFromElement(type: string, element: Element): AstNode[] | null {
  if (INLINE_TYPES.has(type)) return inlineFromElement(element)
  if (type === 'blockquote')
    return paragraphsFrom(element.tagName === 'BLOCKQUOTE' ? element : element)
  if (type === 'bulletList' || type === 'orderedList') {
    return listFrom(element).content ?? []
  }
  return null
}

/** Whether a link address is one the editor will keep. */
export const isKeptLink = (href: string): boolean => href.trim() !== '' && isSafeUrl(href.trim())
