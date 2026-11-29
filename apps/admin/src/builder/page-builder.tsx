import {
  type Active,
  type CollisionDetection,
  closestCenter,
  DndContext,
  type DragEndEvent,
  type DragMoveEvent,
  DragOverlay,
  type DragStartEvent,
  KeyboardSensor,
  PointerSensor,
  pointerWithin,
  useSensor,
  useSensors,
} from '@dnd-kit/core'
import { sortableKeyboardCoordinates } from '@dnd-kit/sortable'
import '@funa-cms/core-sdk/blocks.css'
import type { RenderSite } from '@funa-cms/core-sdk/render'
import { type AstDoc, type AstNode, type Device, designOf } from '@funa-cms/shared'
import { useQuery } from '@tanstack/react-query'
import { type KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAdmin } from '../context'
import { imageForPost } from '../media/media'
import { MediaPicker, type PickedMedia } from '../media/media-picker'
import { publicSettingsQuery, themesQuery } from '../queries'
import { Canvas } from './canvas'
import { CLIPBOARD_KEY, readClipboard, writeClipboard } from './clipboard'
import { BuilderContext, type BuilderState, labelOf, type TemplateSample } from './context'
import { Inspector } from './inspector'
import {
  addElement,
  applyDrop,
  createElement,
  duplicateMany,
  type ElementKind,
  type History,
  idOf,
  LISTING_TYPES,
  nodeAt,
  nodesOf,
  nudge,
  POST_TYPES,
  pasteNodes,
  pathOf,
  record,
  redo,
  removeMany,
  SITE_TYPES,
  setAttrs,
  startHistory,
  toDesigned,
  undo,
  withoutTypes,
} from './model'
import { Library, TemplatesButton } from './saved-sections'
import { CODE_PALETTE, LIST_PALETTE, Outline, PALETTE, POST_PALETTE, SITE_PALETTE } from './sidebar'
import { designFor } from './style-panel'
import { canvasLook, paletteOf } from './theme-look'

export interface PageBuilderProps {
  initialContent: AstDoc
  onChange: (document: AstDoc) => void
  editable: boolean
  /** The post's direction, or the site's when the post has none. */
  direction: 'ltr' | 'rtl'
  /** Offers choosing images from the library, for people who may browse it. */
  canInsertImages: boolean
  /**
   * The site's details, when building its header or footer: offers its title, menus and copyright
   * line, and shows them as they'll be. Without it, those can't be added, or pasted in.
   */
  site?: RenderSite | null | undefined
  /** Whether saved sections can be kept in sync here. Not in a saved section itself. */
  allowSynced?: boolean | undefined
  /** The blog template being built, which offers its own elements. */
  template?: 'single' | 'archive' | null | undefined
  /** A post or list of the site's own, for a template's elements to show while it's built. */
  sample?: TemplateSample | undefined
  /** Offers HTML elements, and changing their code, for those who hold `code.manage`. */
  canWriteCode?: boolean | undefined
}

const NO_SAMPLE: TemplateSample = {}

/**
 * Widths to preview at: phones and tablets in portrait, at their real widths, and the whole space for
 * desktops, where columns always sit side by side, as on any desktop screen wide enough for them. The
 * page isn't scaled to fit: the drag library measures positions wrongly inside a zoomed page.
 */
const DEVICES: readonly { id: Device; label: string; width: number | undefined }[] = [
  { id: 'desktop', label: 'Desktop', width: undefined },
  { id: 'tablet', label: 'Tablet', width: 820 },
  { id: 'phone', label: 'Phone', width: 390 },
]

interface Selection {
  /** The one the settings are for: picked last. */
  primary: string | null
  ids: string[]
}
const NONE: Selection = { primary: null, ids: [] }

/** Every id in a node's subtree, which a node can't be dropped into. */
function subtreeIds(node: AstNode | AstDoc | undefined, into: Set<string>): Set<string> {
  if (!node) return into
  if (node.type !== 'doc') into.add(idOf(node))
  for (const child of node.content ?? []) subtreeIds(child, into)
  return into
}

const dropIdOf = (id: string) => (id.startsWith('in:') ? id.slice(3) : id)

/** The node a pointer would drop into: the smallest under it, as the most specific. */
function makeCollision(docRef: { current: AstDoc }): CollisionDetection {
  return (args) => {
    const active: Active = args.active
    const activeId = String(active.id)
    const doc = docRef.current
    const path = activeId.startsWith('new:') ? null : pathOf(doc, activeId)
    const excluded = path ? subtreeIds(nodeAt(doc, path), new Set()) : new Set<string>()
    const droppableContainers = args.droppableContainers.filter(
      (container) => !excluded.has(dropIdOf(String(container.id))),
    )
    const hits = pointerWithin({ ...args, droppableContainers })
    if (hits.length > 0) {
      const area = (id: string | number) => {
        const rect = args.droppableRects.get(id)
        return rect ? rect.width * rect.height : Number.POSITIVE_INFINITY
      }
      return [...hits].sort((a, b) => area(a.id) - area(b.id))
    }
    return closestCenter({ ...args, droppableContainers })
  }
}

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))

/**
 * The page builder: elements to drag onto the page on one side, the page as it will look in the middle,
 * and the selected element's settings on the other. Every change goes to `onChange`, so the post
 * editor saves, autosaves and keeps revisions just as it does for text.
 */
export function PageBuilder({
  initialContent,
  onChange,
  editable,
  direction,
  canInsertImages,
  site = null,
  allowSynced = true,
  template = null,
  sample = NO_SAMPLE,
  canWriteCode = false,
}: PageBuilderProps) {
  // What can't be drawn here is left out of anything pasted in: a page has no site, post or list to
  // show; a header or footer no post or list of its own.
  const notHere = useMemo(
    () =>
      new Set([
        ...(site ? [] : SITE_TYPES),
        ...(template === 'single' ? [] : POST_TYPES),
        ...(template === 'archive' ? [] : [...LISTING_TYPES].filter((type) => type !== 'postList')),
        ...(site ? [] : ['postList']),
        ...(allowSynced ? [] : ['savedSection']),
      ]),
    [site, template, allowSynced],
  )
  const { api } = useAdmin()
  const themes = useQuery(themesQuery(api))
  const settings = useQuery(publicSettingsQuery(api))
  const [history, setHistory] = useState<History>(() => startHistory(toDesigned(initialContent)))
  const [selection, setSelection] = useState<Selection>(NONE)
  const selectedId = selection.primary
  const [editing, setEditing] = useState<{ id: string; count: number } | null>(null)
  const [revision, setRevision] = useState(0)
  const [device, setDeviceState] = useState<Device>('desktop')
  const [clipboard, setClipboard] = useState<AstNode[] | null>(() => readClipboard())
  const [picking, setPicking] = useState<((attrs: Record<string, unknown>) => void) | null>(null)
  const [dragLabel, setDragLabel] = useState<string | null>(null)
  const [dropHint, setDropHint] = useState<{ id: string; after: boolean } | null>(null)
  const doc = history.present
  const docRef = useRef(doc)
  docRef.current = doc
  const first = useRef(doc)

  useEffect(() => {
    // The page as it opened isn't a change.
    if (doc !== first.current) onChange(doc)
  }, [doc, onChange])

  const change = useCallback((make: (current: AstDoc) => AstDoc, key?: string) => {
    setHistory((current) => record(current, make(current.present), key ?? null))
  }, [])

  const select = useCallback((id: string | null, options?: { add?: boolean }) => {
    setSelection((current) => {
      if (id === null) return NONE
      if (!options?.add) return { primary: id, ids: [id] }
      // Shift or Ctrl on one already picked takes it out again.
      if (current.ids.includes(id)) {
        const ids = current.ids.filter((each) => each !== id)
        return { primary: ids.at(-1) ?? null, ids }
      }
      return { primary: id, ids: [...current.ids, id] }
    })
    setEditing(null)
  }, [])

  /** Picks the elements just made, the last as the one the settings show. */
  const selectAll = useCallback((nodes: readonly AstNode[]) => {
    const ids = nodes.map(idOf)
    setSelection(ids.length > 0 ? { primary: ids.at(-1) ?? null, ids } : NONE)
    setEditing(null)
  }, [])

  const setDevice = useCallback((next: Device) => {
    setDeviceState(next)
    // A text block being typed in starts afresh for the device, holding just its own block again.
    setEditing(null)
  }, [])

  // Copied in another tab: ready to paste here too.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === CLIPBOARD_KEY) setClipboard(readClipboard())
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  const chooseImage = useCallback(
    (onChosen: (attrs: Record<string, unknown>) => void) => {
      if (canInsertImages) setPicking(() => onChosen)
    },
    [canInsertImages],
  )

  const selectedIds = selection.ids
  const commands = useMemo(
    () => ({
      copy: () => {
        const nodes = nodesOf(docRef.current, selectedIds)
        if (nodes.length === 0) return
        writeClipboard(nodes)
        setClipboard(readClipboard() ?? nodes)
      },
      paste: () => {
        const copied = clipboard ?? readClipboard()
        const nodes = copied ? withoutTypes(copied, notHere) : copied
        if (!nodes || nodes.length === 0 || !editable) return
        const at = selectedId ? pathOf(docRef.current, selectedId) : null
        const done = pasteNodes(docRef.current, at, nodes)
        change(() => done.doc)
        selectAll(done.pasted)
      },
      pasteStyle: () => {
        const source = (clipboard ?? readClipboard())?.[0]
        const design = source ? designOf(source.attrs) : null
        if (!design || !editable) return
        change((current) =>
          selectedIds.reduce((next, id) => {
            const at = pathOf(next, id)
            if (!at) return next
            const target = nodeAt(next, at) as AstNode
            // Only styles this kind of element can show, so none are left that can't be changed.
            return setAttrs(next, at, { design: designFor(target.type, design) })
          }, current),
        )
      },
      duplicate: () => {
        if (!editable) return
        const done = duplicateMany(docRef.current, selectedIds)
        if (done.copies.length === 0) return
        change(() => done.doc)
        selectAll(done.copies)
      },
      remove: () => {
        if (!editable || selectedIds.length === 0) return
        change((current) => removeMany(current, selectedIds))
        select(null)
      },
    }),
    [selectedIds, selectedId, clipboard, editable, change, select, selectAll, notHere],
  )

  /** Puts ready-made or saved sections after what's picked, and picks them. */
  const insert = useCallback(
    (nodes: readonly AstNode[]) => {
      if (!editable || nodes.length === 0) return
      const allowed = withoutTypes(nodes, notHere)
      const at = selectedId ? pathOf(docRef.current, selectedId) : null
      const done = pasteNodes(docRef.current, at, allowed)
      change(() => done.doc)
      selectAll(done.pasted)
    },
    [editable, notHere, selectedId, change, selectAll],
  )

  const activeTheme = themes.data?.find((theme) => theme.slug === settings.data?.theme.slug)
  const look = useMemo(
    () => canvasLook(activeTheme, settings.data?.theme.style),
    [activeTheme, settings.data?.theme.style],
  )
  const palette = useMemo(() => paletteOf(look), [look])

  const state: BuilderState = useMemo(
    () => ({
      doc,
      selectedId,
      selectedIds,
      select,
      device,
      setDevice,
      clipboard,
      commands,
      palette,
      change,
      editable,
      editing,
      setEditingCount: (id: string, count: number) =>
        setEditing((current) =>
          current?.id === id && current.count === count ? current : { id, count },
        ),
      revision,
      dropHint,
      chooseImage,
      site,
      allowSynced,
      insert,
      look,
      template,
      sample,
      canWriteCode,
    }),
    [
      doc,
      selectedId,
      selectedIds,
      select,
      device,
      setDevice,
      clipboard,
      commands,
      palette,
      change,
      editable,
      editing,
      revision,
      dropHint,
      chooseImage,
      site,
      allowSynced,
      insert,
      look,
      template,
      sample,
      canWriteCode,
    ],
  )

  const stepHistory = (step: (current: History) => History) => {
    setHistory(step)
    setEditing(null)
    setRevision((value) => value + 1)
  }

  const add = (kind: ElementKind) => {
    if (!editable) return
    const node = createElement(kind)
    change((current) => {
      const at = selectedId ? pathOf(current, selectedId) : null
      return addElement(current, at, node).doc
    })
    select(idOf(node))
    if (kind === 'image') pickInto(idOf(node))
  }

  /** Opens the library for a new image, filling it in when one is chosen. */
  const pickInto = (id: string) =>
    chooseImage((attrs) =>
      change((current) => {
        const at = pathOf(current, id)
        return at ? setAttrs(current, at, attrs) : current
      }),
    )

  const collision = useMemo(() => makeCollision(docRef), [])
  const sensors = useSensors(
    // A few pixels of movement before a drag starts, so a click still selects.
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  const onDragStart = ({ active }: DragStartEvent) => {
    const id = String(active.id)
    if (id.startsWith('new:')) {
      setDragLabel(
        [...PALETTE, ...CODE_PALETTE, ...SITE_PALETTE, ...POST_PALETTE, ...LIST_PALETTE].find(
          (item) => `new:${item.kind}` === id,
        )?.label ?? 'Element',
      )
    } else {
      const path = pathOf(docRef.current, id)
      const node = path ? nodeAt(docRef.current, path) : undefined
      // A ready-made section or a plugin's block, made on the drop, names itself.
      const named = (active.data.current as { label?: unknown } | undefined)?.label
      setDragLabel(node ? labelOf(node) : typeof named === 'string' ? named : null)
      setEditing(null)
    }
  }

  /**
   * Whether a drag is past the middle of what it's over: below it, or for blocks in a row, such as
   * columns and buttons, past it along the row, which in right-to-left pages is to its left.
   */
  const isAfter = ({ active, over }: Pick<DragEndEvent, 'active' | 'over'>) => {
    const dragged = active.rect.current.translated
    if (!over || !dragged) return false
    const path = pathOf(docRef.current, String(over.id))
    const parent = path && path.length > 0 ? nodeAt(docRef.current, path.slice(0, -1)) : undefined
    if (parent && ['columns', 'buttons', 'gallery'].includes(parent.type)) {
      const pastMiddle = dragged.left + dragged.width / 2 > over.rect.left + over.rect.width / 2
      return direction === 'rtl' ? !pastMiddle : pastMiddle
    }
    return dragged.top + dragged.height / 2 > over.rect.top + over.rect.height / 2
  }

  const onDragMove = ({ active, over }: DragMoveEvent) => {
    const id = over ? String(over.id) : null
    if (!id || id.startsWith('in:')) {
      setDropHint(null)
      return
    }
    const after = isAfter({ active, over })
    setDropHint((current) =>
      current?.id === id && current.after === after ? current : { id, after },
    )
  }

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    setDragLabel(null)
    setDropHint(null)
    if (!over || !editable) return
    const activeId = String(active.id)
    const overId = String(over.id)
    // Let go past the middle of something: after it, rather than before.
    const after = isAfter({ active, over })
    // A ready-made section, made afresh for the drop.
    const make = (active.data.current as { make?: unknown } | undefined)?.make
    if (typeof make === 'function') {
      const node = make() as AstNode
      const placed = applyDrop(docRef.current, { node }, overId, after)
      if (!placed) return
      change((current) => applyDrop(current, { node }, overId, after)?.doc ?? current)
      select(idOf(node))
      return
    }
    if (activeId.startsWith('new:')) {
      const kind = activeId.slice(4) as ElementKind
      const node = createElement(kind)
      const placed = applyDrop(docRef.current, { node }, overId, after)
      if (!placed) return
      change((current) => applyDrop(current, { node }, overId, after)?.doc ?? current)
      select(idOf(node))
      if (kind === 'image') pickInto(idOf(node))
      return
    }
    if (activeId === overId) return
    change((current) => applyDrop(current, { id: activeId }, overId, after)?.doc ?? current)
    select(activeId)
  }

  /** Shortcuts, away from text being typed: undo, redo, duplicate, delete, and moving up or down. */
  const onKeyDown = (event: KeyboardEvent) => {
    const mod = event.ctrlKey || event.metaKey
    const key = event.key.toLowerCase()
    if (mod && key === 'z' && !isTyping(event.target)) {
      event.preventDefault()
      stepHistory(event.shiftKey ? redo : undo)
      return
    }
    if (mod && key === 'y' && !isTyping(event.target)) {
      event.preventDefault()
      stepHistory(redo)
      return
    }
    if (isTyping(event.target)) {
      if (event.key === 'Escape') select(null)
      return
    }
    // Pasting needs nothing picked: it goes at the end of the page then.
    if (mod && key === 'v' && editable) {
      event.preventDefault()
      if (event.altKey) commands.pasteStyle()
      else commands.paste()
      return
    }
    if (!selectedId || !editable) {
      if (event.key === 'Escape') select(null)
      if (mod && key === 'c' && selectedId) {
        event.preventDefault()
        commands.copy()
      }
      return
    }
    const at = pathOf(doc, selectedId)
    if (!at) return
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault()
      commands.remove()
    } else if (mod && key === 'd') {
      event.preventDefault()
      commands.duplicate()
    } else if (mod && key === 'c') {
      event.preventDefault()
      commands.copy()
    } else if (
      event.altKey &&
      selectedIds.length === 1 &&
      (event.key === 'ArrowUp' || event.key === 'ArrowDown')
    ) {
      event.preventDefault()
      const moved = nudge(doc, at, event.key === 'ArrowUp' ? -1 : 1)
      if (moved) change(() => moved)
    } else if (event.key === 'Escape') {
      select(null)
    }
  }

  const width = DEVICES.find((each) => each.id === device)?.width

  const pick = ({ item, altText }: PickedMedia) => {
    const image = imageForPost(item)
    picking?.({
      src: image.url,
      alt: altText,
      ...(image.width ? { width: image.width } : {}),
      ...(image.height ? { height: image.height } : {}),
      mediaId: item.id,
    })
    setPicking(null)
  }

  return (
    <BuilderContext.Provider value={state}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: shortcuts for the whole builder, each also a button. */}
      <div className="builder" onKeyDown={onKeyDown}>
        <div className="builder-toolbar" role="toolbar" aria-label="Page builder">
          <div className="join">
            <button
              type="button"
              className="btn btn-sm join-item"
              disabled={history.past.length === 0}
              onClick={() => stepHistory(undo)}
              title="Undo (Ctrl+Z)"
            >
              Undo
            </button>
            <button
              type="button"
              className="btn btn-sm join-item"
              disabled={history.future.length === 0}
              onClick={() => stepHistory(redo)}
              title="Redo (Ctrl+Shift+Z)"
            >
              Redo
            </button>
          </div>
          <TemplatesButton />
          <fieldset className="join">
            <legend className="sr-only">Preview width</legend>
            {DEVICES.map((each) => (
              <button
                key={each.id}
                type="button"
                className={`btn btn-sm join-item ${device === each.id ? 'btn-active' : ''}`}
                aria-pressed={device === each.id}
                onClick={() => setDevice(each.id)}
              >
                {each.label}
              </button>
            ))}
          </fieldset>
        </div>
        <DndContext
          sensors={sensors}
          collisionDetection={collision}
          onDragStart={onDragStart}
          onDragMove={onDragMove}
          onDragEnd={onDragEnd}
          onDragCancel={() => {
            setDragLabel(null)
            setDropHint(null)
          }}
        >
          <div className="builder-body">
            <aside className="builder-side" aria-label="Elements and outline">
              <Library onAdd={add} />
              <Outline doc={doc} />
            </aside>
            {/* biome-ignore lint/a11y: clicking empty space clears the selection; Escape does the same by keyboard. */}
            <div className="builder-stage" onClick={() => select(null)}>
              <div
                className="builder-frame"
                style={width ? { maxWidth: `${width}px` } : undefined}
                data-device={device}
              >
                <div
                  className="builder-canvas"
                  style={look}
                  dir={direction}
                  // Links on the page are for visitors. Here, clicking one selects it.
                  onClickCapture={(event) => {
                    if ((event.target as HTMLElement).closest('a')) event.preventDefault()
                  }}
                >
                  <Canvas doc={doc} />
                </div>
              </div>
            </div>
            <aside className="builder-side" aria-label="Settings">
              <Inspector doc={doc} />
            </aside>
          </div>
          <DragOverlay dropAnimation={null}>
            {dragLabel ? <div className="builder-drag">{dragLabel}</div> : null}
          </DragOverlay>
        </DndContext>
      </div>
      <MediaPicker
        open={picking !== null}
        title="Choose an image"
        confirmLabel="Use image"
        askAltText
        onClose={() => setPicking(null)}
        onPick={pick}
      />
    </BuilderContext.Provider>
  )
}
