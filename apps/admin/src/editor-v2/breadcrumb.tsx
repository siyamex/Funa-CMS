import { ChevronRight } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { useEditor, useEditorStore } from './context'
import { nameOf } from './names'
import { pathTo } from './ops'

/** Where the selected element sits: Page, Section, Columns, Column, Text. Each step selects that level. */
export function Breadcrumb() {
  const store = useEditorStore()
  const trail = useEditor(
    useShallow((state) => {
      const id = state.selection.at(-1)
      return id ? pathTo(state.model, id) : [state.model.rootId]
    }),
  )
  const names = useEditor(useShallow((state) => trail.map((id) => nameOf(state.model, id))))
  const rootId = useEditor((state) => state.model.rootId)
  return (
    <nav
      aria-label="Where you are"
      className="flex h-8 shrink-0 items-center gap-0.5 overflow-x-auto border-t border-base-content/10 bg-base-100 px-3 text-xs"
    >
      {trail.map((id, index) => (
        <span key={id} className="flex shrink-0 items-center gap-0.5">
          {index > 0 ? (
            <ChevronRight size={12} aria-hidden="true" className="opacity-40 rtl:-scale-x-100" />
          ) : null}
          <button
            type="button"
            className={`rounded px-1.5 py-0.5 hover:bg-base-content/8 ${index === trail.length - 1 ? 'font-semibold text-primary' : 'opacity-70'}`}
            aria-current={index === trail.length - 1 ? 'true' : undefined}
            onClick={() => store.getState().select(id === rootId ? [] : [id])}
          >
            {names[index]}
          </button>
        </span>
      ))}
    </nav>
  )
}
