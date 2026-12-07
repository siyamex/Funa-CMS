import type { AstNode } from '@funa-cms/shared'
import { ChevronRight, Eye, ImagePlus, Layers, LayoutTemplate, Plus, Search } from 'lucide-react'
import { memo, useEffect, useMemo, useState } from 'react'
import { SECTIONS } from '../builder/library'
import { createElement as makeElement } from '../builder/model'
import { ICONS, PALETTE_GROUPS } from '../builder/sidebar'
import { useEditor, useEditorStore } from './context'
import { consumeDragClick, useDrag } from './drag'
import { nameOf } from './names'
import { pathTo } from './ops'
import { addElement } from './placement'
import { READY_MADE } from './presets'

type Tab = 'add' | 'sections' | 'layers' | 'media'

const TABS: { id: Tab; label: string; icon: typeof Plus }[] = [
  { id: 'add', label: 'Add', icon: Plus },
  { id: 'sections', label: 'Sections', icon: LayoutTemplate },
  { id: 'layers', label: 'Layers', icon: Layers },
  { id: 'media', label: 'Media', icon: ImagePlus },
]

/**
 * The editor's left side: elements to add, ready-made sections to start from, and the page's layers.
 * Adding is by clicking, which puts the element where it belongs; dragging onto the page comes with
 * the canvas's drag and drop.
 */
export function LeftPanel({
  editable,
  onChooseImage,
}: {
  editable: boolean
  onChooseImage: () => void
}) {
  const [tab, setTab] = useState<Tab>('add')
  return (
    <aside
      className="flex w-72 shrink-0 flex-col border-e border-base-content/10 bg-base-100"
      aria-label="Elements"
    >
      <div
        role="tablist"
        aria-label="Elements"
        className="grid shrink-0 grid-cols-4 gap-1 border-b border-base-content/10 p-1.5"
      >
        {TABS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`ev-left-${id}`}
            aria-selected={tab === id}
            aria-controls="ev-left-panel"
            tabIndex={tab === id ? 0 : -1}
            onClick={() => setTab(id)}
            className={`flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium ${
              tab === id
                ? 'bg-primary/12 text-primary'
                : 'text-base-content/70 hover:bg-base-content/5'
            }`}
          >
            <Icon size={14} aria-hidden="true" />
            {label}
          </button>
        ))}
      </div>
      <div
        id="ev-left-panel"
        role="tabpanel"
        aria-labelledby={`ev-left-${tab}`}
        className="min-h-0 flex-1 overflow-y-auto"
      >
        {tab === 'add' ? <AddTab editable={editable} /> : null}
        {tab === 'sections' ? <SectionsTab editable={editable} /> : null}
        {tab === 'layers' ? <LayersTab /> : null}
        {tab === 'media' ? <MediaTab editable={editable} onChoose={onChooseImage} /> : null}
      </div>
    </aside>
  )
}

/** Adds an element where it belongs, as one undoable step, and selects it. */
function useAdd() {
  const store = useEditorStore()
  return (node: AstNode) => {
    let made: string | null = null
    store.getState().change('Add', (model) => {
      made = addElement(model, store.getState().selection.at(-1) ?? null, node)
    })
    if (made) store.getState().select([made])
  }
}

function AddTab({ editable }: { editable: boolean }) {
  const add = useAdd()
  const drag = useDrag()
  const [query, setQuery] = useState('')
  const groups = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return PALETTE_GROUPS.map((group) => ({
      ...group,
      items: group.items.filter(
        (item) => !needle || `${item.label} ${item.hint}`.toLowerCase().includes(needle),
      ),
    })).filter((group) => group.items.length > 0)
  }, [query])
  return (
    <div className="flex flex-col gap-4 p-3">
      <label className="input input-sm flex items-center gap-2">
        <Search size={14} aria-hidden="true" className="opacity-60" />
        <input
          type="search"
          placeholder="Search elements"
          aria-label="Search elements"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>
      {groups.length === 0 &&
      !READY_MADE.some((item) => item.name.toLowerCase().includes(query.trim().toLowerCase())) ? (
        <p className="text-sm opacity-60">Nothing matches “{query}”.</p>
      ) : null}
      {READY_MADE.filter(
        (item) =>
          !query.trim() ||
          `${item.name} ${item.hint}`.toLowerCase().includes(query.trim().toLowerCase()),
      ).length > 0 ? (
        <section aria-label="Ready-made">
          <h3 className="mb-1.5 text-xs font-semibold tracking-wide uppercase opacity-60">
            Ready-made
          </h3>
          <ul className="grid grid-cols-2 gap-1.5">
            {READY_MADE.filter(
              (item) =>
                !query.trim() ||
                `${item.name} ${item.hint}`.toLowerCase().includes(query.trim().toLowerCase()),
            ).map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  disabled={!editable}
                  title={item.hint}
                  onPointerDown={(event) => {
                    if (editable) drag(event, { kind: 'new', node: item.make(), label: item.name })
                  }}
                  onClick={() => {
                    if (!consumeDragClick()) add(item.make())
                  }}
                  className="flex w-full flex-col items-center gap-1.5 rounded-lg border border-base-content/10 bg-base-100 px-2 py-2.5 text-xs transition-colors hover:border-primary/50 hover:bg-primary/5 disabled:opacity-50"
                >
                  <LayoutTemplate size={18} aria-hidden="true" className="text-primary" />
                  {item.name}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {groups.map((group) => (
        <section key={group.name} aria-label={group.name}>
          <h3 className="mb-1.5 text-xs font-semibold tracking-wide uppercase opacity-60">
            {group.name}
          </h3>
          <ul className="grid grid-cols-2 gap-1.5">
            {group.items.map((item) => {
              const Icon = ICONS[item.kind]
              return (
                <li key={item.kind}>
                  <button
                    type="button"
                    disabled={!editable}
                    title={item.hint}
                    onPointerDown={(event) => {
                      if (editable) {
                        drag(event, {
                          kind: 'new',
                          node: makeElement(item.kind),
                          label: item.label,
                        })
                      }
                    }}
                    onClick={() => {
                      if (!consumeDragClick()) add(makeElement(item.kind))
                    }}
                    className="flex w-full flex-col items-center gap-1.5 rounded-lg border border-base-content/10 bg-base-100 px-2 py-2.5 text-xs transition-colors hover:border-primary/50 hover:bg-primary/5 disabled:opacity-50"
                  >
                    {Icon ? <Icon size={18} aria-hidden="true" className="text-primary" /> : null}
                    {item.label}
                  </button>
                </li>
              )
            })}
          </ul>
        </section>
      ))}
    </div>
  )
}

function SectionsTab({ editable }: { editable: boolean }) {
  const add = useAdd()
  const drag = useDrag()
  return (
    <ul className="flex flex-col gap-2 p-3" aria-label="Ready-made sections">
      {SECTIONS.map((entry) => (
        <li key={entry.id}>
          <button
            type="button"
            disabled={!editable}
            onPointerDown={(event) => {
              if (editable) drag(event, { kind: 'new', node: entry.make(), label: entry.name })
            }}
            onClick={() => {
              if (!consumeDragClick()) add(entry.make())
            }}
            className="flex w-full flex-col items-start gap-0.5 rounded-lg border border-base-content/10 bg-base-100 p-3 text-start transition-colors hover:border-primary/50 hover:bg-primary/5 disabled:opacity-50"
          >
            <span className="text-sm font-medium">{entry.name}</span>
            <span className="text-xs opacity-60">{entry.description}</span>
          </button>
        </li>
      ))}
    </ul>
  )
}

function LayersTab() {
  const rootId = useEditor((state) => state.model.rootId)
  const selected = useEditor((state) => state.selection.at(-1) ?? null)
  // What's open: each layer with something under it. The way to the selection is always open.
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set())
  const store = useEditorStore()
  const toggle = (id: string) =>
    setClosed((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  // A new selection opens the way to itself; after that, the arrows work as they're pressed.
  useEffect(() => {
    if (!selected) return
    const way = pathTo(store.getState().model, selected)
    setClosed((current) =>
      way.some((id) => current.has(id))
        ? new Set([...current].filter((id) => !way.includes(id)))
        : current,
    )
  }, [selected, store])
  return (
    <div className="p-1.5">
      <ul>
        <Layer id={rootId} depth={0} closed={closed} onToggle={toggle} />
      </ul>
    </div>
  )
}

const Layer = memo(function Layer({
  id,
  depth,
  closed,
  onToggle,
}: {
  id: string
  depth: number
  closed: ReadonlySet<string>
  onToggle: (id: string) => void
}) {
  const store = useEditorStore()
  const children = useEditor((state) => state.model.nodes[id]?.children)
  const name = useEditor((state) => nameOf(state.model, id))
  const isSelected = useEditor((state) => state.selection.includes(id))
  const isHovered = useEditor((state) => state.hovered === id)
  const hidden = useEditor((state) => {
    const hide = (state.model.nodes[id]?.styles as { hidden?: string[] } | undefined)?.hidden
    return hide?.includes(state.device) ?? false
  })
  if (!children) return null
  const open = !closed.has(id)
  const isPage = depth === 0
  return (
    <li>
      <div
        className={`group flex items-center rounded-md text-sm ${
          isSelected
            ? 'bg-primary/12 text-primary'
            : isHovered
              ? 'bg-base-content/6'
              : 'hover:bg-base-content/5'
        }`}
        style={{ paddingInlineStart: `${depth * 0.9}rem` }}
      >
        {children.length > 0 ? (
          <button
            type="button"
            aria-label={open ? `Collapse ${name}` : `Expand ${name}`}
            aria-expanded={open}
            onClick={() => onToggle(id)}
            className="grid size-6 place-items-center opacity-60"
          >
            <ChevronRight
              size={12}
              aria-hidden="true"
              className={`transition-transform rtl:-scale-x-100 ${open ? 'rotate-90 rtl:rotate-90' : ''}`}
            />
          </button>
        ) : (
          <span className="size-6" aria-hidden="true" />
        )}
        <button
          type="button"
          onClick={(event) =>
            store
              .getState()
              .select(isPage ? [] : [id], { add: event.shiftKey || event.ctrlKey || event.metaKey })
          }
          onMouseEnter={() => store.getState().hover(id)}
          onMouseLeave={() => store.getState().hover(null)}
          onFocus={() => store.getState().hover(id)}
          onBlur={() => store.getState().hover(null)}
          aria-current={isSelected ? 'true' : undefined}
          className="min-w-0 flex-1 truncate py-1 text-start"
        >
          {name}
        </button>
        {hidden ? (
          <Eye size={12} aria-label="Hidden on this device" className="me-1.5 opacity-40" />
        ) : null}
      </div>
      {open && children.length > 0 ? (
        <ul>
          {children.map((child) => (
            <Layer key={child} id={child} depth={depth + 1} closed={closed} onToggle={onToggle} />
          ))}
        </ul>
      ) : null}
    </li>
  )
})

function MediaTab({ editable, onChoose }: { editable: boolean; onChoose: () => void }) {
  return (
    <div className="flex flex-col gap-3 p-3">
      <p className="text-sm opacity-70">
        Add a picture from the media library, where new ones can be uploaded. To change a picture
        that’s already on the page, double-click it.
      </p>
      <button
        type="button"
        className="btn btn-primary btn-sm"
        disabled={!editable}
        onClick={onChoose}
      >
        <ImagePlus size={16} aria-hidden="true" />
        Choose from the media library
      </button>
    </div>
  )
}
