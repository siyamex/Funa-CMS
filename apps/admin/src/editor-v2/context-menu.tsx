import { useEffect, useRef } from 'react'
import { useEditor, useEditorStore } from './context'
import { nameOf } from './names'
import { copyStyles, outermost, pathTo } from './ops'
import { copySelection, pasteClipboard } from './shortcuts'

/** Styles copied from one element, ready to paste on others. Kept for as long as the editor is open. */
let copiedStyles: { value: unknown } | null = null

export interface MenuAt {
  /** Where to show it, in the editor's own window. */
  x: number
  y: number
  id: string
}

/**
 * The menu on a right-click: what's usually wanted of the element under the pointer. Right-clicking an
 * element that isn't selected selects it first; one of several selected acts on all of them.
 */
export function ContextMenu({
  at,
  editable,
  onClose,
}: {
  at: MenuAt
  editable: boolean
  onClose: () => void
}) {
  const store = useEditorStore()
  const device = useEditor((state) => state.device)
  const name = useEditor((state) => nameOf(state.model, at.id))
  const parent = useEditor((state) => {
    const parentId = pathTo(state.model, at.id).at(-2)
    return parentId && parentId !== state.model.rootId ? parentId : null
  })
  const hidden = useEditor((state) => {
    const hide = (state.model.nodes[at.id]?.styles as { hidden?: string[] } | undefined)?.hidden
    return hide?.includes(state.device) ?? false
  })
  const isRoot = useEditor((state) => at.id === state.model.rootId)
  const menu = useRef<HTMLDivElement>(null)

  // Closes on any press outside it, on Escape, and when the window loses its place.
  useEffect(() => {
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent && event.key !== 'Escape') return
      if (event instanceof MouseEvent && menu.current?.contains(event.target as Node)) return
      onClose()
    }
    menu.current?.querySelector<HTMLElement>('button:not(:disabled)')?.focus()
    window.addEventListener('mousedown', close, true)
    window.addEventListener('keydown', close, true)
    window.addEventListener('blur', onClose)
    window.addEventListener('resize', onClose)
    return () => {
      window.removeEventListener('mousedown', close, true)
      window.removeEventListener('keydown', close, true)
      window.removeEventListener('blur', onClose)
      window.removeEventListener('resize', onClose)
    }
  }, [onClose])

  const act = (run: () => void) => () => {
    run()
    onClose()
  }
  const ids = () => store.getState().selection
  const items: {
    label: string
    run: () => void
    disabled?: boolean
    danger?: boolean
    keys?: string
  }[] = [
    { label: 'Copy', keys: 'Ctrl+C', run: () => void copySelection(store) },
    {
      label: 'Cut',
      keys: 'Ctrl+X',
      disabled: !editable,
      run: () => {
        if (copySelection(store)) store.getState().remove(ids())
      },
    },
    { label: 'Paste', keys: 'Ctrl+V', disabled: !editable, run: () => void pasteClipboard(store) },
    {
      label: 'Copy style',
      run: () => {
        const [only] = outermost(store.getState().model, ids())
        if (only) copiedStyles = { value: copyStyles(store.getState().model, only) }
      },
    },
    {
      label: 'Paste style',
      disabled: !editable || copiedStyles === null,
      run: () => {
        if (copiedStyles)
          store.getState().pasteStyles(outermost(store.getState().model, ids()), copiedStyles.value)
      },
    },
    {
      label: 'Duplicate',
      keys: 'Ctrl+D',
      disabled: !editable,
      run: () => void store.getState().duplicate(ids()),
    },
    {
      label: hidden ? `Show on ${device}` : `Hide on ${device}`,
      disabled: !editable,
      run: () => {
        for (const id of outermost(store.getState().model, ids()))
          store.getState().setHidden(id, device, !hidden)
      },
    },
    {
      label: 'Select the parent',
      disabled: !parent,
      run: () => parent && store.getState().select([parent]),
    },
    {
      label: 'Delete',
      keys: 'Del',
      disabled: !editable,
      danger: true,
      run: () => store.getState().remove(ids()),
    },
  ]
  if (isRoot) return null
  return (
    <div
      ref={menu}
      role="menu"
      aria-label={name}
      className="fixed z-[90] flex w-56 flex-col rounded-xl border border-base-content/15 bg-base-100 p-1 text-sm shadow-xl"
      style={{
        left: Math.min(at.x, window.innerWidth - 232),
        top: Math.min(at.y, window.innerHeight - 380),
      }}
    >
      <p className="px-3 py-1 text-xs font-semibold opacity-60">{name}</p>
      {items.map((item) => (
        <button
          key={item.label}
          type="button"
          role="menuitem"
          disabled={item.disabled}
          className={`flex items-center justify-between gap-3 rounded-lg px-3 py-1.5 text-start hover:bg-base-content/8 focus-visible:bg-base-content/8 disabled:opacity-40 ${item.danger ? 'text-error' : ''}`}
          onClick={act(item.run)}
        >
          {item.label}
          {item.keys ? <kbd className="kbd kbd-xs opacity-70">{item.keys}</kbd> : null}
        </button>
      ))}
    </div>
  )
}
