import {
  type AstDoc,
  type AstNode,
  type Device,
  editorVersionOf,
  type PageModel,
  type PageNode,
  toAstDoc,
  toPageModel,
  withEditorVersion,
} from '@funa-cms/shared'
import { applyPatches, enablePatches, type Patch, produceWithPatches } from 'immer'
import { createStore, type StoreApi } from 'zustand/vanilla'
import {
  convertText,
  duplicateNode,
  type Fragment,
  insertFragment,
  moveNode,
  nudgeNode,
  outermost,
  pasteStyles,
  removeNode,
  setColumnCount,
  setEffect,
  setHidden,
  setHoverStyles,
  setProps,
  setRich,
  setStyles,
  splitAfter,
} from './ops'

enablePatches()

/** How many steps undo remembers. */
export const MAX_STEPS = 100
/** Changes with the same key this close together, such as typing or dragging a slider, are one step. */
export const GROUP_MS = 1000

/** One step in the history: the patches that make it, and the ones that take it back. */
interface Step {
  label: string
  /** Changes sharing a key, within `GROUP_MS` of each other, join into one step. */
  key: string | null
  at: number
  patches: Patch[]
  inverse: Patch[]
  /** What was selected before, so undo puts the selection back too. */
  selection: string[]
}

export interface EditorState {
  model: PageModel
  /** Whether the page has changed since it was loaded or last marked saved. */
  version: number
  savedVersion: number
  selection: string[]
  hovered: string | null
  device: Device
  zoom: number
  past: Step[]
  future: Step[]
  /** The text block being typed in on the canvas, and where the caret goes when it starts. */
  editing: { id: string; caret: Caret } | null
}

export type Caret = 'start' | 'end' | { x: number; y: number }

export interface EditorActions {
  select: (ids: readonly string[], options?: { add?: boolean }) => void
  hover: (id: string | null) => void
  setDevice: (device: Device) => void
  setZoom: (zoom: number) => void
  /** Makes a change to the model as one undoable step. Returns whether anything changed. */
  change: (label: string, recipe: (model: PageModel) => void, key?: string) => boolean
  insert: (fragment: Fragment, parentId: string, index?: number) => string | null
  remove: (ids: readonly string[]) => void
  duplicate: (ids: readonly string[]) => string[]
  move: (id: string, parentId: string, index: number) => boolean
  /** One place up or down among its siblings. */
  nudge: (id: string, by: -1 | 1) => boolean
  setProps: (id: string, changes: Record<string, unknown>) => void
  setStyles: (id: string, device: Device, changes: Parameters<typeof setStyles>[3]) => void
  /** Shows or hides an element on one device. */
  setHidden: (id: string, device: Device, hidden: boolean) => void
  undo: () => void
  redo: () => void
  /** How many columns a row has. */
  setColumns: (id: string, count: number) => void
  /** The styles an element has under the pointer. */
  setHover: (id: string, changes: Parameters<typeof setHoverStyles>[2]) => void
  /** How an element comes into view, and what it does under the pointer. */
  setEffect: (id: string, effect: Parameters<typeof setEffect>[2]) => void
  /** Puts copied styles on elements, as one step. */
  pasteStyles: (ids: readonly string[], styles: unknown) => void
  /** Starts or ends typing in a text block on the canvas. */
  startEditing: (id: string, caret?: Caret) => void
  stopEditing: () => void
  /** Replaces a text block's words, as typed. Typing in one block is one step to undo. */
  setRich: (id: string, rich: AstNode[]) => void
  /** Splits a text block at the caret: the words after it become a new paragraph, which is typed in. */
  split: (id: string, before: AstNode[], after: AstNode[]) => void
  /** Turns a paragraph into a list, or a list into a paragraph. */
  convertText: (id: string, to: 'paragraph' | 'bulletList' | 'orderedList') => void
  /** Marks what's there now as saved, so `isDirty` is false until the next change. */
  markSaved: () => void
  /** Puts a whole page in place, such as after loading another version: history starts over. */
  load: (doc: AstDoc) => void
}

export type EditorStore = StoreApi<EditorState & EditorActions>

/**
 * The visual editor's state, one store for each open page. The page is a flat model of nodes, changed
 * only through `change`, which records immer patches so every action can be undone and redone. The
 * model's nodes are replaced only where they changed, so a component that reads one node redraws only
 * when that node does.
 */
export function createEditorStore(doc: AstDoc): EditorStore {
  const start = (document: AstDoc) => toPageModel(document)
  return createStore<EditorState & EditorActions>((set, get) => ({
    model: start(doc),
    version: 0,
    savedVersion: 0,
    selection: [],
    hovered: null,
    device: 'desktop',
    zoom: 1,
    past: [],
    future: [],
    editing: null,

    select: (ids, options) =>
      set((state) => {
        const known = ids.filter((id) => state.model.nodes[id])
        if (!options?.add) return { selection: known }
        const next = new Set(state.selection)
        for (const id of known) {
          if (next.has(id)) next.delete(id)
          else next.add(id)
        }
        return { selection: [...next] }
      }),
    hover: (id) => {
      if (get().hovered !== id) set({ hovered: id })
    },
    setDevice: (device) => set({ device }),
    setZoom: (zoom) => set({ zoom: Math.min(2, Math.max(0.25, zoom)) }),

    change: (label, recipe, key) => {
      const state = get()
      const [model, patches, inverse] = produceWithPatches(state.model, recipe)
      if (patches.length === 0) return false
      const now = Date.now()
      const last = state.past.at(-1)
      const joins = key !== undefined && last?.key === key && now - last.at < GROUP_MS
      const past = joins
        ? [
            ...state.past.slice(0, -1),
            {
              ...last,
              at: now,
              patches: [...last.patches, ...patches],
              // Undoing runs the newest changes' inverses first.
              inverse: [...inverse, ...last.inverse],
            },
          ]
        : [
            ...state.past,
            { label, key: key ?? null, at: now, patches, inverse, selection: state.selection },
          ].slice(-MAX_STEPS)
      // What's selected or hovered may be gone now.
      const selection = state.selection.filter((id) => model.nodes[id])
      set({
        model,
        past,
        future: [],
        selection,
        hovered: state.hovered && model.nodes[state.hovered] ? state.hovered : null,
        version: state.version + 1,
      })
      return true
    },

    insert: (fragment, parentId, index) => {
      let made: string | null = null
      const changed = get().change('Add', (model) => {
        made = insertFragment(model, fragment, parentId, index)
      })
      if (changed && made) set({ selection: [made] })
      return changed ? made : null
    },
    remove: (ids) => {
      const targets = outermost(get().model, ids)
      if (targets.length === 0) return
      get().change(targets.length > 1 ? 'Delete elements' : 'Delete', (model) => {
        for (const id of targets) removeNode(model, id)
      })
    },
    duplicate: (ids) => {
      const targets = outermost(get().model, ids)
      const made: string[] = []
      if (targets.length === 0) return made
      get().change('Duplicate', (model) => {
        for (const id of targets) {
          const copy = duplicateNode(model, id)
          if (copy) made.push(copy)
        }
      })
      if (made.length > 0) set({ selection: made })
      return made
    },
    move: (id, parentId, index) =>
      get().change('Move', (model) => {
        moveNode(model, id, parentId, index)
      }),
    nudge: (id, by) =>
      get().change(by === -1 ? 'Move up' : 'Move down', (model) => {
        nudgeNode(model, id, by)
      }),
    setProps: (id, changes) => {
      get().change(
        'Change settings',
        (model) => void setProps(model, id, changes),
        `props:${id}:${Object.keys(changes).join()}`,
      )
    },
    setStyles: (id, device, changes) => {
      get().change(
        'Change style',
        (model) => void setStyles(model, id, device, changes),
        `style:${id}:${device}:${Object.keys(changes).join()}`,
      )
    },

    setHidden: (id, device, hidden) => {
      get().change('Change visibility', (model) => void setHidden(model, id, device, hidden))
    },

    setColumns: (id, count) => {
      get().change('Change columns', (model) => void setColumnCount(model, id, count))
    },
    setHover: (id, changes) => {
      get().change(
        'Change hover style',
        (model) => void setHoverStyles(model, id, changes),
        `hover:${id}:${Object.keys(changes).join()}`,
      )
    },
    setEffect: (id, effect) => {
      get().change('Change effect', (model) => void setEffect(model, id, effect))
    },
    pasteStyles: (ids, styles) => {
      get().change('Paste style', (model) => void pasteStyles(model, ids, styles))
    },
    startEditing: (id, caret = 'end') => {
      const node = get().model.nodes[id]
      if (node) set({ editing: { id, caret }, selection: [id] })
    },
    stopEditing: () => {
      if (get().editing) set({ editing: null })
    },
    setRich: (id, rich) => {
      get().change('Edit text', (model) => void setRich(model, id, rich), `text:${id}`)
    },
    split: (id, before, after) => {
      let made: string | null = null
      get().change('Split text', (model) => {
        setRich(model, id, before)
        made = splitAfter(model, id, after)
      })
      if (made) set({ editing: { id: made, caret: 'start' }, selection: [made] })
    },
    convertText: (id, to) => {
      const changed = get().change('Change text type', (model) => void convertText(model, id, to))
      // The same block, now a list or a paragraph, is typed in again from where it was.
      if (changed && get().editing?.id === id) set({ editing: { id, caret: 'end' } })
    },

    undo: () => {
      const state = get()
      const step = state.past.at(-1)
      if (!step) return
      const model = applyPatches(state.model, step.inverse)
      set({
        model,
        past: state.past.slice(0, -1),
        future: [step, ...state.future],
        selection: step.selection.filter((id) => model.nodes[id]),
        editing: null,
        version: state.version + 1,
      })
    },
    redo: () => {
      const state = get()
      const step = state.future[0]
      if (!step) return
      const model = applyPatches(state.model, step.patches)
      set({
        model,
        past: [...state.past, step],
        future: state.future.slice(1),
        editing: null,
        version: state.version + 1,
      })
    },

    markSaved: () => set((state) => ({ savedVersion: state.version })),
    load: (next) =>
      set({
        model: start(next),
        past: [],
        future: [],
        selection: [],
        hovered: null,
        editing: null,
        version: 0,
        savedVersion: 0,
      }),
  }))
}

export const isDirty = (state: EditorState) => state.version !== state.savedVersion

/**
 * The page as stored, marked as saved by the visual editor. Called when the page is saved or handed
 * to the post editor; a page nobody changed keeps the mark it had.
 */
export function storedDoc(state: EditorState, named?: Map<AstNode, string>): AstDoc {
  const doc = toAstDoc(state.model, named)
  return state.version === 0 && editorVersionOf(doc) === 1 ? doc : withEditorVersion(doc, 2)
}

export type { PageNode }
