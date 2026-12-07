import {
  ChevronDown,
  ChevronUp,
  Copy,
  CornerLeftUp,
  GripVertical,
  Plus,
  Trash2,
} from 'lucide-react'
import type { Box } from './canvas'
import { useEditor, useEditorStore } from './context'
import { useDrag } from './drag'
import { nameOf } from './names'
import { fragmentOfAst, insertFragment, pathTo, placeOf } from './ops'

const BAR =
  'flex items-center gap-0.5 rounded-lg border border-base-content/15 bg-base-100 p-0.5 shadow-lg'
const BUTTON = 'btn btn-ghost btn-xs btn-square'

/**
 * The tools floating over the selected element: select its parent, move it up or down, duplicate it,
 * delete it. On a section there are also buttons to add a new section above or below it.
 */
export function MiniToolbar({ box, zoom }: { box: Box; zoom: number }) {
  const store = useEditorStore()
  const drag = useDrag()
  const id = useEditor((state) => state.selection.at(-1) ?? null)
  const many = useEditor((state) => state.selection.length > 1)
  const isSection = useEditor((state) => {
    const node = id ? state.model.nodes[id] : null
    return node?.type === 'section' && node.parentId === state.model.rootId
  })
  // Plain numbers, so a selector gives the same value for the same state.
  const index = useEditor((state) => (id ? (placeOf(state.model, id)?.index ?? -1) : -1))
  const count = useEditor((state) => {
    const at = id ? placeOf(state.model, id) : null
    return at ? (state.model.nodes[at.parentId]?.children.length ?? 0) : 0
  })
  const parentId = useEditor((state) => (id ? (pathTo(state.model, id).at(-2) ?? null) : null))
  const rootId = useEditor((state) => state.model.rootId)
  if (!id || index < 0) return null

  const addSection = (offset: 0 | 1) =>
    store.getState().change('Add section', (model) => {
      const at = placeOf(model, id)
      if (!at) return
      insertFragment(
        model,
        fragmentOfAst({ type: 'section', attrs: { width: 'contained' }, content: [] }),
        at.parentId,
        at.index + offset,
      )
    })

  const top = box.top * zoom
  const above = top >= 40
  return (
    <div
      className={`${BAR} absolute z-20`}
      // At the element's far end, so its name tag, at the near end, stays in view.
      style={{
        left: Math.max(200, (box.left + box.width) * zoom),
        top: above ? top - 38 : (box.top + box.height) * zoom + 6,
        transform: 'translateX(-100%)',
      }}
      role="toolbar"
      aria-label="Selected element"
    >
      <button
        type="button"
        className={`${BUTTON} cursor-grab touch-none`}
        title="Drag to move"
        aria-label="Drag to move"
        onPointerDown={(event) =>
          drag(event, { kind: 'move', id, label: nameOf(store.getState().model, id) })
        }
      >
        <GripVertical size={14} aria-hidden="true" />
      </button>
      {parentId && parentId !== rootId ? (
        <button
          type="button"
          className={BUTTON}
          title="Select the parent (Esc)"
          aria-label="Select the parent"
          onClick={() => store.getState().select([parentId])}
        >
          <CornerLeftUp size={14} aria-hidden="true" />
        </button>
      ) : null}
      <button
        type="button"
        className={BUTTON}
        title="Move up (Alt+↑)"
        aria-label="Move up"
        disabled={many || index === 0}
        onClick={() => store.getState().nudge(id, -1)}
      >
        <ChevronUp size={14} aria-hidden="true" />
      </button>
      <button
        type="button"
        className={BUTTON}
        title="Move down (Alt+↓)"
        aria-label="Move down"
        disabled={many || index >= count - 1}
        onClick={() => store.getState().nudge(id, 1)}
      >
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      <button
        type="button"
        className={BUTTON}
        title="Duplicate (Ctrl+D)"
        aria-label="Duplicate"
        onClick={() => store.getState().duplicate(store.getState().selection)}
      >
        <Copy size={14} aria-hidden="true" />
      </button>
      <button
        type="button"
        className={`${BUTTON} text-error`}
        title="Delete (Del)"
        aria-label="Delete"
        onClick={() => store.getState().remove(store.getState().selection)}
      >
        <Trash2 size={14} aria-hidden="true" />
      </button>
      {isSection && !many ? (
        <>
          <span className="mx-0.5 h-4 w-px bg-base-content/15" aria-hidden="true" />
          <button
            type="button"
            className="btn btn-ghost btn-xs gap-1 px-1.5"
            title="Add a section above"
            onClick={() => addSection(0)}
          >
            <Plus size={12} aria-hidden="true" />
            Above
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-xs gap-1 px-1.5"
            title="Add a section below"
            onClick={() => addSection(1)}
          >
            <Plus size={12} aria-hidden="true" />
            Below
          </button>
        </>
      ) : null}
    </div>
  )
}
