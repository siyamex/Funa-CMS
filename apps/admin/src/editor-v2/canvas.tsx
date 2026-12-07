import blocksCss from '@funa-cms/core-sdk/blocks.css?inline'
import type { RenderSite } from '@funa-cms/core-sdk/render'
import type { Device, PageModel } from '@funa-cms/shared'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useCanvasBridge } from './bridge'
import {
  canvasShell,
  changedSections,
  DEVICE_WIDTHS,
  drawPage,
  drawSections,
  rootCssOf,
} from './canvas-html'
import { useEditor, useEditorStore } from './context'
import { isTextEditable } from './inline-text'
import { MiniToolbar } from './mini-toolbar'
import { nameOf } from './names'
import { ResizeHandles } from './resize-handles'
import type { SiteStyles } from './site-styles'
import { beginTextSession } from './text-session'
import { TextToolbar } from './text-toolbar'

/** Where an element is on the canvas, in the frame's own pixels, for the toolbar floated over it. */
export interface Box {
  top: number
  left: number
  width: number
  height: number
}

interface CanvasProps {
  look: Record<string, unknown>
  direction: 'ltr' | 'rtl'
  language: string
  site: RenderSite | null
  /** The live site's own stylesheets, when they could be read; otherwise a plainer look is used. */
  siteStyles: SiteStyles | null
  editable: boolean
  /** Told when the frame's document is ready, and when it's gone, for shortcuts to listen in it. */
  onDocument: (document: Document | null) => void
  /** Double-clicking an image: the editor offers the media library. */
  onPickImage: (id: string) => void
  /** Right-clicking: where, in the editor's window, and on what. */
  onContextMenu: (at: { x: number; y: number; id: string }) => void
}

const closestMarked = (target: EventTarget | null): HTMLElement | null =>
  target && typeof (target as Element).closest === 'function'
    ? ((target as Element).closest('[data-eid]') as HTMLElement | null)
    : null

/**
 * The page, drawn by the website's renderer into a frame of its own, at the width of the device being
 * designed for and the zoom chosen. Pointing at an element outlines it and names it; clicking selects
 * it; shift-click adds to the selection. Links, buttons and forms do nothing here: clicking picks.
 */
export function Canvas({
  look,
  direction,
  language,
  site,
  siteStyles,
  editable,
  onDocument,
  onPickImage,
  onContextMenu,
}: CanvasProps) {
  const store = useEditorStore()
  const bridge = useCanvasBridge()
  const frame = useRef<HTMLIFrameElement>(null)
  const area = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [device, setDevice] = useState<Device>(store.getState().device)
  const [zoom, setZoom] = useState(store.getState().zoom)
  const [box, setBox] = useState<Box | null>(null)
  const editingId = useEditor((state) => state.editing?.id ?? null)
  const oneSelected = useEditor((state) =>
    state.selection.length === 1 ? (state.selection[0] ?? null) : null,
  )
  const session = useRef<{ id: string; end: () => void } | null>(null)
  // What the frame was last drawn from, to draw only what has changed since.
  const drawn = useRef<{
    page: HTMLElement
    model: PageModel
    device: Device
    site: RenderSite | null
  } | null>(null)
  // The latest of these, for listeners set up once per document.
  const latest = useRef({ editable, onPickImage, onContextMenu, zoom })
  latest.current = { editable, onPickImage, onContextMenu, zoom }

  const shell = useMemo(
    () =>
      canvasShell({ blocksCss, rootCss: rootCssOf(look), direction, language, site: siteStyles }),
    [look, direction, language, siteStyles],
  )

  const documentOf = useCallback(() => frame.current?.contentDocument ?? null, [])

  // Dragging reads where the frame is, how far it's zoomed and which way the page reads.
  bridge.current = { frame: frame.current, zoom, rtl: direction === 'rtl' }

  /** Draws the outlines for what's hovered and selected, and reports where the selection is. */
  const paintOverlay = useCallback(() => {
    const doc = documentOf()
    const overlay = doc?.getElementById('ev-overlay')
    if (!doc || !overlay) return
    const { selection, hovered, model } = store.getState()
    overlay.textContent = ''
    const scrollX = doc.defaultView?.scrollX ?? 0
    const scrollY = doc.defaultView?.scrollY ?? 0
    const place = (id: string, className: string, label: boolean) => {
      const element = doc.querySelector<HTMLElement>(`[data-eid="${id}"]`)
      if (!element) return null
      const rect = element.getBoundingClientRect()
      const mark = doc.createElement('div')
      mark.className = `ev-box ${className}`
      mark.style.top = `${rect.top + scrollY}px`
      mark.style.left = `${rect.left + scrollX}px`
      mark.style.width = `${rect.width}px`
      mark.style.height = `${rect.height}px`
      if (label) {
        const tag = doc.createElement('span')
        tag.className = 'ev-label'
        tag.textContent = nameOf(model, id)
        mark.appendChild(tag)
      }
      overlay.appendChild(mark)
      return { top: rect.top, left: rect.left, width: rect.width, height: rect.height }
    }
    if (hovered && !selection.includes(hovered)) place(hovered, 'ev-hover', true)
    let primary: Box | null = null
    for (const id of selection) {
      const found = place(id, 'ev-selected', id === selection.at(-1))
      if (id === selection.at(-1)) primary = found
    }
    setBox(primary)
  }, [documentOf, store])

  /** Draws the page into the frame. The scroll position stays where it was. */
  const draw = useCallback(() => {
    const doc = documentOf()
    const page = doc?.getElementById('ev-page')
    if (!doc || !page) return
    const { model, device: shown } = store.getState()
    const extra = site ? { site } : {}
    const was = drawn.current
    // Only the sections that changed are drawn again, when that can be told and the page still has the
    // sections it was drawn with; otherwise the whole page, as the first time.
    if (was && was.page === page && was.device === shown && was.site === site) {
      const changed = changedSections(was.model, model)
      if (changed && patchSections(doc, page, model, shown, extra, changed)) {
        drawn.current = { page, model, device: shown, site }
        paintOverlay()
        return
      }
    }
    page.innerHTML = drawPage(model, shown, extra).html
    drawn.current = { page, model, device: shown, site }
    paintOverlay()
  }, [documentOf, paintOverlay, site, store])

  /** Ends any typing, then starts typing in the block the store names, once it's drawn. */
  const syncEditing = useCallback(() => {
    session.current?.end()
    session.current = null
    const doc = documentOf()
    const { editing, model } = store.getState()
    if (!doc || !editing) return
    const element = [...doc.querySelectorAll<HTMLElement>('[data-eid]')].find(
      (each) => each.dataset['eid'] === editing.id,
    )
    const node = model.nodes[editing.id]
    if (!element || !node || !isTextEditable(node.type) || !latest.current.editable) {
      store.getState().stopEditing()
      return
    }
    session.current = {
      id: editing.id,
      end: beginTextSession({
        document: doc,
        element,
        id: editing.id,
        type: node.type,
        caret: editing.caret,
        store,
      }),
    }
  }, [documentOf, store])

  // Whenever the page, the device, the selection or the typing changes, redraw only what that needs.
  // While a block is typed in, the page isn't redrawn: that would take the caret away.
  useEffect(() => {
    return store.subscribe((state, previous) => {
      if (state.device !== previous.device) setDevice(state.device)
      if (state.zoom !== previous.zoom) setZoom(state.zoom)
      if (state.editing !== previous.editing) {
        // Typing ended, moved on or began: draw what the page now says, then type where it says.
        session.current?.end()
        session.current = null
        draw()
        syncEditing()
      } else if (state.model !== previous.model || state.device !== previous.device) {
        if (state.editing) paintOverlay()
        else draw()
      } else if (state.selection !== previous.selection || state.hovered !== previous.hovered) {
        paintOverlay()
        // Choosing something else ends the typing.
        if (state.editing && !state.selection.includes(state.editing.id)) state.stopEditing()
      }
    })
  }, [store, draw, paintOverlay, syncEditing])

  // The area's size decides how wide a desktop page is laid out.
  useLayoutEffect(() => {
    const element = area.current
    if (!element) return
    const measure = () => setSize({ width: element.clientWidth, height: element.clientHeight })
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  /** Listens inside the frame once its document is there. */
  const onLoad = () => {
    const doc = documentOf()
    const view = doc?.defaultView
    if (!doc || !view) return
    draw()
    onDocument(doc)
    doc.addEventListener('mousemove', (event) => {
      store.getState().hover(closestMarked(event.target)?.dataset['eid'] ?? null)
    })
    doc.addEventListener('mouseleave', () => store.getState().hover(null))
    // Before the page's own handlers: clicking picks an element, and never follows a link.
    doc.addEventListener(
      'click',
      (event) => {
        const id = closestMarked(event.target)?.dataset['eid']
        const editing = store.getState().editing
        // Clicking inside the block being typed in places the caret, as usual.
        if (editing && id === editing.id) return
        event.preventDefault()
        event.stopPropagation()
        if (editing) store.getState().stopEditing()
        const add = event.shiftKey || event.ctrlKey || event.metaKey
        if (id) store.getState().select([id], { add })
        else if (!add) store.getState().select([])
      },
      true,
    )
    // Double-clicking words types in them; double-clicking a picture offers another.
    doc.addEventListener('dblclick', (event) => {
      if (!latest.current.editable) return
      const id = closestMarked(event.target)?.dataset['eid']
      const type = id ? store.getState().model.nodes[id]?.type : undefined
      if (!id || !type || store.getState().editing) return
      if (isTextEditable(type)) {
        event.preventDefault()
        store.getState().startEditing(id, { x: event.clientX, y: event.clientY })
      } else if (type === 'image') {
        event.preventDefault()
        latest.current.onPickImage(id)
      }
    })
    doc.addEventListener('contextmenu', (event) => {
      const id = closestMarked(event.target)?.dataset['eid']
      if (!id) return
      event.preventDefault()
      const state = store.getState()
      if (state.editing) state.stopEditing()
      if (!state.selection.includes(id)) state.select([id])
      const at = frame.current?.getBoundingClientRect()
      if (!at) return
      latest.current.onContextMenu({
        x: at.left + event.clientX * latest.current.zoom,
        y: at.top + event.clientY * latest.current.zoom,
        id,
      })
    })
    doc.addEventListener('submit', (event) => event.preventDefault(), true)
    view.addEventListener('scroll', paintOverlay, { passive: true })
    view.addEventListener('resize', paintOverlay)
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(paintOverlay).observe(doc.body)
  }

  useEffect(() => () => onDocument(null), [onDocument])

  const wide = DEVICE_WIDTHS[device]
  const frameWidth = wide ?? Math.max(320, size.width / zoom)
  const frameHeight = Math.max(200, size.height / zoom)

  return (
    <div ref={area} className="relative h-full min-h-0 flex-1 overflow-auto bg-base-300/60">
      <div
        className="relative mx-auto bg-white shadow-[var(--of-shadow-lift)]"
        style={{ width: frameWidth * zoom, height: frameHeight * zoom }}
      >
        <iframe
          ref={frame}
          title="The page being edited"
          srcDoc={shell}
          onLoad={onLoad}
          className="block border-0 bg-white"
          style={{
            width: frameWidth,
            height: frameHeight,
            transform: `scale(${zoom})`,
            transformOrigin: '0 0',
          }}
        />
        {box && editable && editingId ? <TextToolbar box={box} zoom={zoom} id={editingId} /> : null}
        {box && editable && !editingId ? <MiniToolbar box={box} zoom={zoom} /> : null}
        {box && editable && !editingId && oneSelected ? (
          <ResizeHandles box={box} zoom={zoom} id={oneSelected} />
        ) : null}
      </div>
    </div>
  )
}

/** Draws again only the given sections. False, with the page untouched, when it can't be done safely. */
function patchSections(
  doc: Document,
  page: HTMLElement,
  model: PageModel,
  device: Device,
  extra: Parameters<typeof drawSections>[2],
  changed: string[],
): boolean {
  const sections = drawSections(model, device, extra, new Set(changed))
  if (!sections || page.children.length !== sections.length) return false
  const fresh = new Map<string, Element>()
  for (const { id, html } of sections) {
    const element = page.children[sections.findIndex((each) => each.id === id)]
    if (!element || (element as HTMLElement).dataset['eid'] !== id) return false
    if (!changed.includes(id)) continue
    const holder = doc.createElement('template')
    holder.innerHTML = html
    const next = holder.content.firstElementChild
    if (
      !next ||
      holder.content.childElementCount !== 1 ||
      (next as HTMLElement).dataset['eid'] !== id
    ) {
      return false
    }
    fresh.set(id, next)
  }
  for (const [id, next] of fresh) {
    const index = sections.findIndex((each) => each.id === id)
    page.children[index]?.replaceWith(next)
  }
  return true
}
