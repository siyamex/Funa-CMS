import {
  ArrowLeft,
  Check,
  History,
  Keyboard,
  Minus,
  Monitor,
  Plus,
  Redo2,
  Save,
  Smartphone,
  Tablet,
  Undo2,
} from 'lucide-react'
import type { SaveState } from '../editor/use-post-editor'
import { useEditor, useEditorStore } from './context'
import type { DraftState } from './live'

const DEVICES = [
  { id: 'desktop', label: 'Desktop', icon: Monitor, keys: 'Ctrl+1' },
  { id: 'tablet', label: 'Tablet (768)', icon: Tablet, keys: 'Ctrl+2' },
  { id: 'phone', label: 'Phone (375)', icon: Smartphone, keys: 'Ctrl+3' },
] as const

interface ToolbarProps {
  title: string
  editable: boolean
  saveState: SaveState
  /** Whether there are changes not yet saved: the post editor's, or on their way to it. */
  unsaved: boolean
  onSave: () => void
  onClose: () => void
  onHelp: () => void
  onHistory: () => void
  /** A live page: its changes wait as a draft until published. */
  live?: boolean
  draft?: DraftState
}

/** The editor's top bar: back, the page's name, device, zoom, undo and redo, and saving. */
export function Toolbar({
  title,
  editable,
  saveState,
  unsaved,
  onSave,
  onClose,
  onHelp,
  onHistory,
  live = false,
  draft = 'none',
}: ToolbarProps) {
  const store = useEditorStore()
  const device = useEditor((state) => state.device)
  const zoom = useEditor((state) => state.zoom)
  const canUndo = useEditor((state) => state.past.length > 0)
  const canRedo = useEditor((state) => state.future.length > 0)
  return (
    <header className="flex h-14 shrink-0 items-center gap-2 border-b border-base-content/10 bg-base-100 px-2 sm:px-3">
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        onClick={onClose}
        aria-label="Back to the page's settings"
      >
        <ArrowLeft size={16} aria-hidden="true" className="rtl:-scale-x-100" />
        <span className="hidden sm:inline">Back</span>
      </button>
      <h1 className="min-w-0 max-w-[16rem] truncate border-s border-base-content/10 ps-3 text-sm font-semibold">
        {title || 'Untitled'}
      </h1>

      <fieldset className="join mx-auto hidden md:inline-flex">
        <legend className="sr-only">Device</legend>
        {DEVICES.map((each) => {
          const Icon = each.icon
          return (
            <button
              key={each.id}
              type="button"
              className={`btn btn-sm join-item ${device === each.id ? 'btn-active' : 'btn-ghost'}`}
              aria-pressed={device === each.id}
              aria-label={each.label}
              title={`${each.label} (${each.keys})`}
              onClick={() => store.getState().setDevice(each.id)}
            >
              <Icon size={16} aria-hidden="true" />
            </button>
          )
        })}
      </fieldset>

      <div className="hidden items-center gap-0.5 lg:flex" aria-label="Zoom" role="toolbar">
        <button
          type="button"
          className="btn btn-ghost btn-xs btn-square"
          aria-label="Zoom out"
          onClick={() => store.getState().setZoom(zoom - 0.1)}
        >
          <Minus size={14} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-xs w-12 tabular-nums"
          aria-label="Reset zoom"
          onClick={() => store.getState().setZoom(1)}
        >
          {Math.round(zoom * 100)}%
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-xs btn-square"
          aria-label="Zoom in"
          onClick={() => store.getState().setZoom(zoom + 0.1)}
        >
          <Plus size={14} aria-hidden="true" />
        </button>
      </div>

      <div className="ms-auto flex items-center gap-1 md:ms-0">
        <button
          type="button"
          className="btn btn-ghost btn-sm btn-square"
          aria-label="Undo"
          title="Undo (Ctrl+Z)"
          disabled={!editable || !canUndo}
          onClick={() => store.getState().undo()}
        >
          <Undo2 size={16} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-sm btn-square"
          aria-label="Redo"
          title="Redo (Ctrl+Shift+Z)"
          disabled={!editable || !canRedo}
          onClick={() => store.getState().redo()}
        >
          <Redo2 size={16} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-sm btn-square"
          aria-label="Version history"
          title="Version history"
          onClick={onHistory}
        >
          <History size={16} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-sm btn-square"
          aria-label="Keyboard shortcuts"
          title="Keyboard shortcuts (?)"
          onClick={onHelp}
        >
          <Keyboard size={16} aria-hidden="true" />
        </button>
        <span role="status" className="hidden min-w-20 text-end text-sm sm:inline">
          {saveState === 'saving' ? (
            live ? (
              'Publishing…'
            ) : (
              'Saving…'
            )
          ) : saveState === 'error' ? (
            <span className="text-error">{live ? 'Not published' : 'Not saved'}</span>
          ) : live && draft === 'error' ? (
            <span className="text-error">Draft not kept</span>
          ) : live && draft === 'saving' ? (
            'Keeping draft…'
          ) : live && unsaved ? (
            <span className="opacity-70">
              {draft === 'saved' ? 'Draft kept, not published' : 'Unpublished changes'}
            </span>
          ) : unsaved ? (
            <span className="opacity-70">Unsaved changes</span>
          ) : (
            <span className="inline-flex items-center gap-1 text-success">
              <Check size={14} aria-hidden="true" />
              Saved
            </span>
          )}
        </span>
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={!editable || saveState === 'saving' || !unsaved}
          onClick={onSave}
        >
          <Save size={16} aria-hidden="true" />
          {live ? 'Publish' : 'Save'}
        </button>
      </div>
    </header>
  )
}
