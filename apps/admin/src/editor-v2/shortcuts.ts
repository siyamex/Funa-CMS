import { astNodeOf, type Device } from '@funa-cms/shared'
import { useEffect } from 'react'
import { readClipboard, writeClipboard } from '../builder/clipboard'
import { isDragging } from './drag'
import { outermost, pathTo } from './ops'
import { addElement } from './placement'
import type { EditorStore } from './store'

/** Whether a key press is for a field, where the editor's shortcuts must keep out of the way. */
export const isTyping = (target: EventTarget | null): boolean => {
  const element = target as HTMLElement | null
  if (!element || typeof element.closest !== 'function') return false
  return (
    element.isContentEditable === true ||
    element.closest(
      'input:not([type=checkbox]):not([type=radio]), textarea, select, [contenteditable=true]',
    ) !== null
  )
}

export const DEVICE_KEYS: Record<string, Device> = { '1': 'desktop', '2': 'tablet', '3': 'phone' }

/** Copies the selected elements for pasting here or on any other page. Returns whether any were. */
export function copySelection(store: EditorStore): boolean {
  const { model, selection } = store.getState()
  const ids = outermost(model, selection)
  if (ids.length === 0) return false
  writeClipboard(ids.map((id) => astNodeOf(model, id)))
  return true
}

/** Puts what was copied after the selection, or where it fits. New ids are made, so nothing is shared. */
export function pasteClipboard(store: EditorStore): boolean {
  const nodes = readClipboard()
  if (!nodes) return false
  const made: string[] = []
  const changed = store.getState().change('Paste', (model) => {
    let after = store.getState().selection.at(-1) ?? null
    for (const node of nodes) {
      const id = addElement(model, after, node)
      if (id) {
        made.push(id)
        after = id
      }
    }
  })
  if (changed) store.getState().select(made)
  return changed
}

export interface ShortcutHandlers {
  onSave?: () => void
  onClose?: () => void
  showHelp?: () => void
}

/**
 * Keyboard shortcuts for the editor, on the editor's own page and inside the canvas's frame, which is a
 * document of its own. They keep out of the way while someone is typing in a field.
 */
export function useShortcuts(
  store: EditorStore,
  documents: () => Document[],
  handlers: ShortcutHandlers,
  editable: boolean,
): void {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (isTyping(event.target) || isDragging()) return
      const state = store.getState()
      const mod = event.ctrlKey || event.metaKey
      const key = event.key.toLowerCase()
      const stop = () => {
        event.preventDefault()
        event.stopPropagation()
      }
      if (mod && key === 's') {
        stop()
        if (editable) handlers.onSave?.()
      } else if (mod && key === 'z') {
        stop()
        if (editable) (event.shiftKey ? state.redo : state.undo)()
      } else if (mod && key === 'y') {
        stop()
        if (editable) state.redo()
      } else if (mod && key === 'c') {
        if (copySelection(store)) stop()
      } else if (mod && key === 'x') {
        if (editable && copySelection(store)) {
          stop()
          state.remove(state.selection)
        }
      } else if (mod && key === 'v') {
        if (editable && pasteClipboard(store)) stop()
      } else if (mod && key === 'd') {
        stop()
        if (editable) state.duplicate(state.selection)
      } else if (mod && DEVICE_KEYS[key]) {
        stop()
        state.setDevice(DEVICE_KEYS[key] as Device)
      } else if (mod && (key === '=' || key === '+')) {
        stop()
        state.setZoom(state.zoom + 0.1)
      } else if (mod && key === '-') {
        stop()
        state.setZoom(state.zoom - 0.1)
      } else if (!mod && (event.key === 'Delete' || event.key === 'Backspace')) {
        if (editable && state.selection.length > 0) {
          stop()
          state.remove(state.selection)
        }
      } else if (event.key === 'Escape') {
        // Out of the selection, one level up at a time: the element, then its parent, then nothing.
        const [only] = state.selection
        if (state.selection.length === 1 && only) {
          const parent = pathTo(state.model, only).at(-2)
          state.select(parent && parent !== state.model.rootId ? [parent] : [])
        } else if (state.selection.length > 0) state.select([])
        else handlers.onClose?.()
      } else if (!mod && event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
        const [only] = state.selection
        if (editable && only) {
          stop()
          state.nudge(only, event.key === 'ArrowUp' ? -1 : 1)
        }
      } else if (!mod && !event.altKey && event.key === '?') {
        stop()
        handlers.showHelp?.()
      }
    }
    const targets: (Document | Window)[] = [window, ...documents()]
    const seen = new Set<EventTarget>()
    for (const target of targets) {
      if (seen.has(target)) continue
      seen.add(target)
      target.addEventListener('keydown', onKey as EventListener, true)
    }
    return () => {
      for (const target of seen) target.removeEventListener('keydown', onKey as EventListener, true)
    }
  })
}
