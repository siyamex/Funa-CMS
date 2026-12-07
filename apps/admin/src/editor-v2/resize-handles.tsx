import { useState } from 'react'
import { useCanvasBridge } from './bridge'
import type { Box } from './canvas'
import { useEditor, useEditorStore } from './context'
import { columnShare, paddingAfterDrag, spacerSizeFor, widthAfterDrag } from './resize-math'

type Kind = 'column' | 'padding-top' | 'padding-bottom' | 'picture' | 'spacer'

const GRIP =
  'absolute z-20 touch-none rounded-full border-2 border-white bg-primary shadow-md hover:scale-110'

/**
 * Handles on the selected element for changing its size by dragging, as design tools do: a column's far
 * edge (its share snaps to a 12-column grid), a section's top and bottom (its padding, for the device
 * being designed for), a picture's corner (its width) and a spacer's bottom (its named height). What's
 * dragged to is shown beside the pointer. Every handle's value can also be typed on the panel.
 */
export function ResizeHandles({ box, zoom, id }: { box: Box; zoom: number; id: string }) {
  const store = useEditorStore()
  const bridge = useCanvasBridge()
  const type = useEditor((state) => state.model.nodes[id]?.type)
  const parentType = useEditor((state) => {
    const parent = state.model.nodes[id]?.parentId
    return parent ? state.model.nodes[parent]?.type : undefined
  })
  const topLevel = useEditor((state) => state.model.nodes[id]?.parentId === state.model.rootId)
  const [tip, setTip] = useState<{ text: string; x: number; y: number } | null>(null)
  const rtl = bridge.current.rtl

  const kinds: Kind[] =
    type === 'column' && parentType === 'columns'
      ? ['column']
      : type === 'section' && topLevel
        ? ['padding-top', 'padding-bottom']
        : type === 'image'
          ? ['picture']
          : type === 'spacer'
            ? ['spacer']
            : []
  if (kinds.length === 0) return null

  const begin = (kind: Kind, event: React.PointerEvent<HTMLElement>) => {
    if (event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    const handle = event.currentTarget
    const frame = bridge.current.frame
    const doc = frame?.contentDocument
    const element =
      doc &&
      [...doc.querySelectorAll<HTMLElement>('[data-eid]')].find(
        (each) => each.dataset['eid'] === id,
      )
    if (!doc || !element) return
    const view = doc.defaultView
    const startX = event.clientX
    const startY = event.clientY
    const rect = element.getBoundingClientRect()
    const row = element.parentElement?.getBoundingClientRect()
    const padding =
      kind === 'padding-top' || kind === 'padding-bottom'
        ? Number.parseFloat(
            view
              ?.getComputedStyle(element)
              .getPropertyValue(kind === 'padding-top' ? 'padding-top' : 'padding-bottom') ?? '0',
          ) || 0
        : 0
    const device = store.getState().device
    handle.setPointerCapture?.(event.pointerId)
    const key = `resize:${id}`

    const move = (next: PointerEvent) => {
      const dx = (next.clientX - startX) / zoom
      const dy = (next.clientY - startY) / zoom
      let text = ''
      if (kind === 'column') {
        const share = columnShare(rect.width, row?.width ?? rect.width, dx, rtl)
        store.getState().change(
          'Resize column',
          (model) => {
            const node = model.nodes[id]
            if (node) node.props['width'] = share
          },
          key,
        )
        text = `${share}%`
      } else if (kind === 'padding-top' || kind === 'padding-bottom') {
        const value = paddingAfterDrag(padding, dy, kind === 'padding-top' ? 'top' : 'bottom')
        const property = kind === 'padding-top' ? 'paddingTop' : 'paddingBottom'
        store.getState().setStyles(id, device, { [property]: value })
        text = value
      } else if (kind === 'picture') {
        const value = widthAfterDrag(rect.width, dx, rtl)
        store.getState().setStyles(id, device, { width: value })
        text = value
      } else {
        const size = spacerSizeFor(rect.height + dy)
        store.getState().change(
          'Resize space',
          (model) => {
            const node = model.nodes[id]
            if (node) node.props['size'] = size
          },
          key,
        )
        text = size
      }
      setTip({ text, x: next.clientX, y: next.clientY })
    }
    const stop = () => {
      handle.removeEventListener('pointermove', move)
      handle.removeEventListener('pointerup', stop)
      handle.removeEventListener('pointercancel', stop)
      handle.releasePointerCapture?.(event.pointerId)
      setTip(null)
    }
    handle.addEventListener('pointermove', move)
    handle.addEventListener('pointerup', stop)
    handle.addEventListener('pointercancel', stop)
  }

  const left = box.left * zoom
  const top = box.top * zoom
  const width = box.width * zoom
  const height = box.height * zoom
  return (
    <>
      {kinds.includes('column') ? (
        <button
          type="button"
          aria-label="Drag to change the column’s width"
          title="Drag to change the column’s width"
          className={`${GRIP} h-10 w-2.5 cursor-ew-resize`}
          style={{
            top: top + height / 2 - 20,
            ...(rtl ? { left: left - 5 } : { left: left + width - 5 }),
          }}
          onPointerDown={(event) => begin('column', event)}
        />
      ) : null}
      {kinds.includes('padding-top') ? (
        <button
          type="button"
          aria-label="Drag to change the space inside, at the top"
          title="Drag to change the space inside, at the top"
          className={`${GRIP} h-2.5 w-10 cursor-ns-resize`}
          style={{ top: top + 3, left: left + width / 2 - 20 }}
          onPointerDown={(event) => begin('padding-top', event)}
        />
      ) : null}
      {kinds.includes('padding-bottom') ? (
        <button
          type="button"
          aria-label="Drag to change the space inside, at the bottom"
          title="Drag to change the space inside, at the bottom"
          className={`${GRIP} h-2.5 w-10 cursor-ns-resize`}
          style={{ top: top + height - 13, left: left + width / 2 - 20 }}
          onPointerDown={(event) => begin('padding-bottom', event)}
        />
      ) : null}
      {kinds.includes('picture') ? (
        <button
          type="button"
          aria-label="Drag to change the picture’s size"
          title="Drag to change the picture’s size"
          className={`${GRIP} size-3.5 ${rtl ? 'cursor-nesw-resize' : 'cursor-nwse-resize'}`}
          style={{
            top: top + height - 7,
            ...(rtl ? { left: left - 7 } : { left: left + width - 7 }),
          }}
          onPointerDown={(event) => begin('picture', event)}
        />
      ) : null}
      {kinds.includes('spacer') ? (
        <button
          type="button"
          aria-label="Drag to change the space’s height"
          title="Drag to change the space’s height"
          className={`${GRIP} h-2.5 w-12 cursor-ns-resize`}
          style={{ top: top + height - 5, left: left + width / 2 - 24 }}
          onPointerDown={(event) => begin('spacer', event)}
        />
      ) : null}
      {tip ? (
        <div
          className="pointer-events-none fixed z-[100] rounded-md bg-neutral px-2 py-1 text-xs font-semibold tabular-nums text-neutral-content shadow-lg"
          style={{ left: tip.x + 14, top: tip.y + 14 }}
        >
          {tip.text}
        </div>
      ) : null}
    </>
  )
}
