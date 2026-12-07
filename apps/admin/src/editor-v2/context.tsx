import { createContext, useContext } from 'react'
import { useStore } from 'zustand'
import type { EditorActions, EditorState, EditorStore } from './store'

/** The open page's store, for everything on the editor's screen. */
export const EditorContext = createContext<EditorStore | null>(null)

export function useEditorStore(): EditorStore {
  const store = useContext(EditorContext)
  if (!store) throw new Error('The visual editor’s store is missing')
  return store
}

/**
 * Reads part of the editor's state. A component redraws only when what it picked changes, so pick the
 * smallest thing: a node, not the page. A selector must give the same value for the same state.
 */
export function useEditor<T>(selector: (state: EditorState & EditorActions) => T): T {
  return useStore(useEditorStore(), selector)
}
