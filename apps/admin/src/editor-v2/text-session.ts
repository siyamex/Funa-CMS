import type { AstNode } from '@funa-cms/shared'
import { inlineFromElement, richFromElement } from './inline-text'
import type { Caret, EditorStore } from './store'

/** How long after the last key the words are handed to the editor, so typing makes one undo step. */
const COMMIT_MS = 200

/**
 * Typing in a text block right on the canvas. The block's own element is made editable, so it keeps
 * every style the page gives it, and what's typed is read back into the editor's form as it goes. The
 * page isn't redrawn while it's being typed in, which would lose the caret; it is, once the typing ends.
 *
 * Enter splits a heading or paragraph at the caret; in a quote or list the browser's own Enter makes the
 * next paragraph or item. Pasting is always plain text, so nothing from Word or a web page comes with it.
 * Returns a function that ends the session.
 */
export function beginTextSession(options: {
  document: Document
  element: HTMLElement
  id: string
  type: string
  caret: Caret
  store: EditorStore
}): () => void {
  const { document: doc, element, id, type, store } = options
  const splits = type === 'heading' || type === 'paragraph'
  let timer: ReturnType<typeof setTimeout> | null = null
  let ended = false

  const read = (): AstNode[] | null => richFromElement(type, element)
  const commit = () => {
    if (timer) clearTimeout(timer)
    timer = null
    // If the block has become another kind since, such as a list, what's here no longer fits it.
    if (store.getState().model.nodes[id]?.type !== type) return
    const rich = read()
    if (rich) store.getState().setRich(id, rich)
  }
  const later = () => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(commit, COMMIT_MS)
  }

  element.contentEditable = 'true'
  element.spellcheck = true
  element.setAttribute('data-ev-editing', '')
  element.focus({ preventScroll: true })
  placeCaret(doc, element, options.caret)

  const onInput = () => later()
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      store.getState().stopEditing()
      return
    }
    if (event.key !== 'Enter' || event.shiftKey || !splits || event.isComposing) return
    // Enter splits the block at the caret. Shift+Enter is a line break, which the browser makes.
    event.preventDefault()
    const selection = doc.getSelection()
    if (!selection || selection.rangeCount === 0) return
    const range = selection.getRangeAt(0)
    range.deleteContents()
    const tail = doc.createRange()
    tail.setStart(range.endContainer, range.endOffset)
    tail.setEnd(element, element.childNodes.length)
    const holder = doc.createElement('div')
    holder.appendChild(tail.extractContents())
    const after = inlineFromElement(holder)
    const before = inlineFromElement(element)
    if (timer) clearTimeout(timer)
    timer = null
    store.getState().split(id, before, after)
  }
  const onPaste = (event: ClipboardEvent) => {
    event.preventDefault()
    const text = event.clipboardData?.getData('text/plain') ?? ''
    if (text === '') return
    const lines = text.replace(/\r\n?/g, '\n').split('\n')
    lines.forEach((line, index) => {
      if (index > 0) doc.execCommand(splits ? 'insertLineBreak' : 'insertParagraph')
      if (line !== '') doc.execCommand('insertText', false, line)
    })
  }
  // A drag of text or an image dropped into the block would bring markup the page doesn't keep.
  const onDrop = (event: DragEvent) => event.preventDefault()

  element.addEventListener('input', onInput)
  element.addEventListener('keydown', onKeyDown)
  element.addEventListener('paste', onPaste)
  element.addEventListener('drop', onDrop)

  return () => {
    if (ended) return
    ended = true
    // Only typing not yet handed over is: after a split or a change of kind, the page has moved on.
    if (timer) commit()
    element.removeEventListener('input', onInput)
    element.removeEventListener('keydown', onKeyDown)
    element.removeEventListener('paste', onPaste)
    element.removeEventListener('drop', onDrop)
    element.removeAttribute('contenteditable')
    element.removeAttribute('data-ev-editing')
  }
}

/** Puts the caret at the start or end of the block, or where the pointer was, if the browser can say. */
function placeCaret(doc: Document, element: HTMLElement, caret: Caret): void {
  const selection = doc.getSelection()
  if (!selection) return
  const range = doc.createRange()
  if (typeof caret === 'object') {
    const at = (
      doc as Document & {
        caretRangeFromPoint?: (x: number, y: number) => Range | null
      }
    ).caretRangeFromPoint?.(caret.x, caret.y)
    if (at && element.contains(at.startContainer)) {
      selection.removeAllRanges()
      selection.addRange(at)
      return
    }
  }
  range.selectNodeContents(element)
  range.collapse(caret === 'start')
  selection.removeAllRanges()
  selection.addRange(range)
}
