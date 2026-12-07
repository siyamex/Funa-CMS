import type { AstNode, PageModel } from '@funa-cms/shared'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { useCallback } from 'react'
import { type CanvasBridge, useCanvasBridge } from './bridge'
import { useEditorStore } from './context'
import { type Drop, dropTarget, type Geometry, type Payload, type Rect } from './drop'
import { fragmentOfAst, insertFragment } from './ops'
import type { EditorStore } from './store'

/** A drag begins once the pointer has moved this far, so a plain click still clicks. */
const THRESHOLD = 5
/** How near an edge of the page the pointer must be for the page to scroll, and how fast. */
const EDGE = 56
const SPEED = 18

/** What's being dragged: a new element, with the words to show for it, or one already on the page. */
export type DragSource =
  | { kind: 'new'; node: AstNode; label: string }
  | { kind: 'move'; id: string; label: string }

const payloadOf = (source: DragSource): Payload =>
  source.kind === 'new' ? { kind: 'new', type: source.node.type } : { kind: 'move', id: source.id }

let suppressClick = false
let dragging = false
/** Whether something is being dragged, when the editor's shortcuts must leave the keyboard alone. */
export const isDragging = (): boolean => dragging
/** True once, right after a drag that began on a button, so the button doesn't also count as clicked. */
export function consumeDragClick(): boolean {
  const was = suppressClick
  suppressClick = false
  return was
}

/** The page's layout as the frame has it now, in the frame's own pixels. */
function geometryOf(bridge: CanvasBridge): Geometry | null {
  const doc = bridge.frame?.contentDocument
  if (!doc) return null
  const find = (id: string) =>
    [...doc.querySelectorAll<HTMLElement>('[data-eid]')].find((el) => el.dataset['eid'] === id)
  return {
    rtl: bridge.rtl,
    rectOf: (id) => {
      const el = find(id)
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { top: r.top, left: r.left, width: r.width, height: r.height }
    },
    stackAt: (x, y) =>
      doc
        .elementsFromPoint(x, y)
        .flatMap((el) =>
          (el as HTMLElement).dataset?.['eid']
            ? [(el as HTMLElement).dataset['eid'] as string]
            : [],
        ),
  }
}

/** Draws where the drop would land inside the frame, or clears it. */
function paintDrop(bridge: CanvasBridge, drop: Drop | null): void {
  const doc = bridge.frame?.contentDocument
  const layer = doc?.getElementById('ev-drop')
  if (!doc || !layer) return
  layer.textContent = ''
  if (!drop) return
  const view = doc.defaultView
  const mark = doc.createElement('div')
  mark.className = drop.indicator.shape === 'line' ? 'ev-drop-line' : 'ev-drop-box'
  const rect: Rect = drop.indicator.rect
  mark.style.top = `${rect.top + (view?.scrollY ?? 0)}px`
  mark.style.left = `${rect.left + (view?.scrollX ?? 0)}px`
  mark.style.width = `${rect.width}px`
  mark.style.height = `${rect.height}px`
  layer.appendChild(mark)
}

/** The pointer's place in the frame's own pixels, or null when it isn't over the frame. */
function pointInFrame(bridge: CanvasBridge, clientX: number, clientY: number) {
  const frame = bridge.frame
  if (!frame) return null
  const box = frame.getBoundingClientRect()
  const zoom = bridge.zoom || 1
  const x = (clientX - box.left) / zoom
  const y = (clientY - box.top) / zoom
  const inside = x >= 0 && y >= 0 && x <= box.width / zoom && y <= box.height / zoom
  return inside ? { x, y, height: box.height / zoom } : null
}

/** Carries out a drop: adds the new element, or moves the one dragged, as one undoable step. */
export function applyDrop(store: EditorStore, source: DragSource, drop: Drop): void {
  if (source.kind === 'new') {
    let made: string | null = null
    store.getState().change('Add', (model: PageModel) => {
      made = insertFragment(model, fragmentOfAst(source.node), drop.parentId, drop.index)
    })
    if (made) store.getState().select([made])
  } else {
    store.getState().move(source.id, drop.parentId, drop.index)
    store.getState().select([source.id])
  }
}

/**
 * Starts tracking a drag from a pointer press on `event.currentTarget`. The pointer is captured, so the
 * drag follows it across the frame, which would otherwise swallow the events. Resolves with where it
 * was dropped, or null if it was cancelled or never began.
 */
export function trackDrag(
  event: ReactPointerEvent<HTMLElement>,
  source: DragSource,
  bridge: CanvasBridge,
  store: EditorStore,
): void {
  const element = event.currentTarget
  if (event.button !== 0) return
  const startX = event.clientX
  const startY = event.clientY
  const pointerId = event.pointerId
  let active = false
  let current: Drop | null = null
  let ghost: HTMLElement | null = null
  let frameId = 0
  let scroll = 0
  let last = { x: startX, y: startY }
  // From the press on, so a quick move off the button still reaches it, and across the frame after.
  try {
    element.setPointerCapture?.(pointerId)
  } catch {
    // A pointer that's gone: there's nothing to drag.
  }

  const update = () => {
    const point = pointInFrame(bridge, last.x, last.y)
    const geometry = point ? geometryOf(bridge) : null
    current =
      point && geometry
        ? dropTarget(store.getState().model, geometry, point, payloadOf(source))
        : null
    paintDrop(bridge, current)
    if (ghost) {
      ghost.style.transform = `translate(${last.x + 14}px, ${last.y + 14}px)`
      ghost.dataset['valid'] = current ? 'true' : 'false'
    }
    // Near the top or bottom of the page, it scrolls so there's somewhere to drop.
    const view = bridge.frame?.contentDocument?.defaultView
    scroll =
      !point || !view ? 0 : point.y < EDGE ? -SPEED : point.y > point.height - EDGE ? SPEED : 0
  }
  const loop = () => {
    if (scroll !== 0) {
      bridge.frame?.contentDocument?.defaultView?.scrollBy(0, scroll)
      update()
    }
    frameId = requestAnimationFrame(loop)
  }
  const begin = () => {
    active = true
    dragging = true
    ghost = document.createElement('div')
    ghost.textContent = source.label
    ghost.setAttribute('aria-hidden', 'true')
    ghost.className =
      'pointer-events-none fixed top-0 left-0 z-[100] rounded-md border border-primary bg-base-100 px-2 py-1 text-xs font-medium shadow-lg data-[valid=false]:border-error data-[valid=false]:opacity-60'
    document.body.appendChild(ghost)
    document.body.style.cursor = 'grabbing'
    frameId = requestAnimationFrame(loop)
  }
  const finish = (drop: boolean) => {
    element.removeEventListener('pointermove', onMove)
    element.removeEventListener('pointerup', onUp)
    element.removeEventListener('pointercancel', onCancel)
    window.removeEventListener('keydown', onKey, true)
    try {
      element.releasePointerCapture?.(pointerId)
    } catch {
      // Already released.
    }
    if (!active) return
    dragging = false
    cancelAnimationFrame(frameId)
    ghost?.remove()
    document.body.style.cursor = ''
    paintDrop(bridge, null)
    // The release of a drag that began on a button isn't a click on it.
    suppressClick = true
    setTimeout(() => {
      suppressClick = false
    }, 0)
    if (drop && current) applyDrop(store, source, current)
  }
  function onMove(move: PointerEvent) {
    last = { x: move.clientX, y: move.clientY }
    if (!active && Math.hypot(move.clientX - startX, move.clientY - startY) < THRESHOLD) return
    if (!active) begin()
    update()
  }
  function onUp() {
    finish(true)
  }
  function onCancel() {
    finish(false)
  }
  function onKey(key: KeyboardEvent) {
    if (key.key !== 'Escape') return
    key.preventDefault()
    key.stopPropagation()
    finish(false)
  }
  element.addEventListener('pointermove', onMove)
  element.addEventListener('pointerup', onUp)
  element.addEventListener('pointercancel', onCancel)
  window.addEventListener('keydown', onKey, true)
}

/** For the screen's parts: a function that starts a drag from a pointer press. */
export function useDrag() {
  const store = useEditorStore()
  const bridge = useCanvasBridge()
  return useCallback(
    (event: ReactPointerEvent<HTMLElement>, source: DragSource) =>
      trackDrag(event, source, bridge.current, store),
    [bridge, store],
  )
}
