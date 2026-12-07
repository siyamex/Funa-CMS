import blocksCss from '@funa-cms/core-sdk/blocks.css?inline'
import type { RenderSite } from '@funa-cms/core-sdk/render'
import type { AstDoc } from '@funa-cms/shared'
import { useQuery } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { canvasLook } from '../builder/theme-look'
import { useAdmin } from '../context'
import type { SaveState } from '../editor/use-post-editor'
import { imageForPost } from '../media/media'
import { MediaPicker, type PickedMedia } from '../media/media-picker'
import type { Post } from '../queries'
import { publicSettingsQuery, themesQuery } from '../queries'
import { browserStore, clearBackup, offerable, readBackup, saveBackup } from './backup'
import { Breadcrumb } from './breadcrumb'
import { type CanvasBridge, CanvasBridgeContext } from './bridge'
import { Canvas } from './canvas'
import { canvasShell, rootCssOf } from './canvas-html'
import { EditorContext, useEditorStore } from './context'
import { ContextMenu, type MenuAt } from './context-menu'
import { HistoryDialog } from './history'
import { LeftPanel } from './left-panel'
import { useDraftWriter, useEditLock, useExistingDraft } from './live'
import { addElement } from './placement'
import { RightPanel } from './right-panel'
import { PanelServicesContext } from './services'
import { useShortcuts } from './shortcuts'
import { ShortcutsHelp } from './shortcuts-help'
import { fetchSiteStyles } from './site-styles'
import { createEditorStore, storedDoc } from './store'
import { Toolbar } from './toolbar'

/** How long after the last change the post editor is told, so a drag or typing isn't saved at every step. */
const SYNC_MS = 150
/** How long after the last change a copy is kept in this browser. */
const BACKUP_MS = 400

export interface VisualEditorProps {
  /** The page as stored. The editor works on its own copy and hands changes back through `onChange`. */
  initialContent: AstDoc
  onChange: (doc: AstDoc) => void
  onSave: () => unknown
  onClose: () => void
  saveState: SaveState
  /** Whether the post editor has changes it hasn't saved. */
  dirty: boolean
  title: string
  editable: boolean
  direction: 'ltr' | 'rtl'
  language: string
  site: RenderSite | null
  /** The saved post's id and version, for the backup and the history; null before the first save. */
  postId: string | null
  version: number
  /** Whether the page is live. A live page's changes are kept as a draft until they're published. */
  live: boolean
  /** Takes the server's post wholesale after going back to an earlier version. */
  onRestored: (post: Post) => void
  /** Whether this person may write HTML code, which runs on the site as written. */
  canWriteCode?: boolean
}

/**
 * The visual editor, full screen inside the admin: the page in the middle, elements and layers on one
 * side, properties on the other. It doesn't save by itself: it keeps the post editor up to date with
 * every change, and saving, publishing, revisions and conflicts stay with the post editor, so the same
 * login, permissions and API apply.
 */
export function VisualEditor(props: VisualEditorProps) {
  const [store] = useState(() => createEditorStore(props.initialContent))
  return (
    <EditorContext.Provider value={store}>
      <Screen {...props} />
    </EditorContext.Provider>
  )
}

function Screen({
  canWriteCode = false,
  onChange,
  onSave,
  onClose,
  saveState,
  dirty,
  title,
  editable: mayEdit,
  direction,
  language,
  site,
  postId,
  version,
  live: isLive,
  onRestored,
}: VisualEditorProps) {
  const store = useEditorStore()
  const { api } = useAdmin()
  const themes = useQuery(themesQuery(api))
  const settings = useQuery(publicSettingsQuery(api))
  // The live site's own stylesheets and fonts, so the canvas draws the page as visitors see it.
  const siteStyles = useQuery({
    queryKey: ['editor-v2', 'site-styles'],
    queryFn: () => fetchSiteStyles(),
    staleTime: 5 * 60_000,
  })
  const [frame, setFrame] = useState<Document | null>(null)
  const [help, setHelp] = useState(false)
  const [pending, setPending] = useState(false)
  const [menu, setMenu] = useState<MenuAt | null>(null)
  const [history, setHistory] = useState(false)
  // A live page is locked to whoever is editing it, and its changes are kept as a draft, apart from the
  // page visitors see, until published.
  const live = isLive && postId !== null
  const lock = useEditLock(postId, live)
  const editable = mayEdit && !lock.holder
  const existing = useExistingDraft(postId, live)
  const writer = useDraftWriter(postId, live && editable, version)
  // A copy kept in this browser from a visit that ended with changes unsaved, offered once, on opening.
  const [offered, setOffered] = useState(() =>
    offerable(readBackup(browserStore(), postId), storedDoc(store.getState()), version),
  )
  const changed = useRef(false)
  // Choosing a picture, to replace one on the page or to add as a new element.
  const [picking, setPicking] = useState<
    { replace: string; keys?: { src: string; mediaId: string } } | { add: true } | null
  >(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const backupTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const bridge = useRef<CanvasBridge>({ frame: null, zoom: 1, rtl: false })
  const latest = useRef({ onChange, onSave, title, queueDraft: writer.queue })
  latest.current = { onChange, onSave, title, queueDraft: writer.queue }

  const look = useMemo(() => {
    const theme = themes.data?.find((each) => each.slug === settings.data?.theme.slug)
    return canvasLook(theme, settings.data?.theme.style) as Record<string, unknown>
  }, [themes.data, settings.data])

  /** Hands the page to the post editor now, rather than after the pause. */
  const flush = useCallback(() => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    setPending(false)
    latest.current.onChange(storedDoc(store.getState()))
  }, [store])

  useEffect(() => {
    const stop = store.subscribe((state, previous) => {
      if (state.model === previous.model) return
      changed.current = true
      if (backupTimer.current) clearTimeout(backupTimer.current)
      backupTimer.current = setTimeout(
        () => saveBackup(browserStore(), postId, version, storedDoc(store.getState())),
        BACKUP_MS,
      )
      latest.current.queueDraft(() => storedDoc(store.getState()), latest.current.title)
      if (timer.current) clearTimeout(timer.current)
      setPending(true)
      timer.current = setTimeout(flush, SYNC_MS)
    })
    return () => {
      stop()
      // Leaving with a change not yet handed over: hand it over, so nothing is lost.
      if (timer.current) {
        clearTimeout(timer.current)
        latest.current.onChange(storedDoc(store.getState()))
      }
    }
  }, [store, flush, postId, version])

  // Once what was changed here is saved, the copy in this browser has done its job.
  useEffect(() => {
    if (changed.current && saveState === 'saved' && !dirty && !pending) {
      if (backupTimer.current) clearTimeout(backupTimer.current)
      clearBackup(browserStore(), postId)
    }
  }, [saveState, dirty, pending, postId])

  const pageIn = useCallback(
    (html: string) =>
      canvasShell({
        blocksCss,
        rootCss: rootCssOf(look),
        direction,
        language,
        site: siteStyles.data ?? null,
      }).replace('<main id="ev-page"></main>', () => `<main>${html}</main>`),
    [look, direction, language, siteStyles.data],
  )

  const save = useCallback(async () => {
    flush()
    // Publishing: the page is saved as it is now, and the draft has nothing left to hold.
    writer.cancel()
    const saved = await latest.current.onSave()
    if (live && saved) await writer.discard()
  }, [flush, writer, live])

  const pickImage = ({ item, altText }: PickedMedia) => {
    const image = imageForPost(item)
    const attrs = {
      src: image.url,
      alt: altText,
      ...(image.width ? { width: image.width } : {}),
      ...(image.height ? { height: image.height } : {}),
      mediaId: item.id,
    }
    if (picking && 'replace' in picking) {
      const id = picking.replace
      // A picture for a setting of its own, such as a section's background, takes only its address.
      const { keys } = picking
      const changes = keys ? { [keys.src]: image.url, [keys.mediaId]: item.id } : attrs
      store.getState().change('Replace image', (model) => {
        const node = model.nodes[id]
        if (node) node.props = { ...node.props, ...changes }
      })
    } else if (picking) {
      store.getState().change('Add image', (model) => {
        const made = addElement(model, store.getState().selection.at(-1) ?? null, {
          type: 'image',
          attrs,
        })
        if (made) queueMicrotask(() => store.getState().select([made]))
      })
    }
    setPicking(null)
  }

  const services = useMemo(
    () => ({
      canWriteCode,
      choosePicture: (id: string, keys: { src: string; mediaId: string }) =>
        setPicking({ replace: id, keys }),
    }),
    [canWriteCode],
  )

  const documents = useCallback(() => (frame ? [frame] : []), [frame])
  useShortcuts(store, documents, { onSave: save, onClose, showHelp: () => setHelp(true) }, editable)

  return (
    <CanvasBridgeContext.Provider value={bridge}>
      <PanelServicesContext.Provider value={services}>
        <div
          className="fixed inset-0 z-[60] flex flex-col bg-base-200"
          role="application"
          aria-label="Visual editor"
        >
          <Toolbar
            title={title}
            editable={editable}
            saveState={saveState}
            unsaved={dirty || pending}
            onSave={save}
            onClose={onClose}
            onHelp={() => setHelp(true)}
            onHistory={() => setHistory(true)}
            live={live}
            draft={writer.state}
          />
          {lock.holder ? (
            <div
              role="alert"
              className="flex flex-wrap items-center gap-3 border-b border-error/40 bg-error/10 px-4 py-2 text-sm"
            >
              <span>
                {lock.holder.name} is editing this page. You can look, but not change it, until they
                leave.
              </span>
              {mayEdit ? (
                <button type="button" className="btn btn-xs" onClick={() => void lock.take()}>
                  Take over
                </button>
              ) : null}
            </div>
          ) : null}
          {existing.draft && editable ? (
            <div
              role="alert"
              className="flex flex-wrap items-center gap-3 border-b border-warning/40 bg-warning/10 px-4 py-2 text-sm"
            >
              <span>
                Unpublished changes
                {existing.draft.updatedBy ? ` by ${existing.draft.updatedBy.name}` : ''} from{' '}
                {new Date(existing.draft.updatedAt).toLocaleString()} are kept for this page
                {existing.draft.baseVersion < version
                  ? ', made before the page was last changed'
                  : ''}
                .
              </span>
              <button
                type="button"
                className="btn btn-xs btn-primary"
                onClick={() => {
                  store.getState().load(existing.draft?.contentAst as AstDoc)
                  changed.current = true
                  flush()
                  existing.clear()
                }}
              >
                Continue with them
              </button>
              <button
                type="button"
                className="btn btn-xs"
                onClick={() => {
                  void writer.discard()
                  existing.clear()
                }}
              >
                Discard them
              </button>
            </div>
          ) : null}
          {offered && !existing.draft ? (
            <div
              role="alert"
              className="flex flex-wrap items-center gap-3 border-b border-warning/40 bg-warning/10 px-4 py-2 text-sm"
            >
              <span>
                Changes from {new Date(offered.at).toLocaleString()} were kept in this browser but
                never saved.
              </span>
              <button
                type="button"
                className="btn btn-xs btn-primary"
                disabled={!editable}
                onClick={() => {
                  store.getState().load(offered.doc)
                  changed.current = true
                  flush()
                  setOffered(null)
                }}
              >
                Bring them back
              </button>
              <button
                type="button"
                className="btn btn-xs"
                onClick={() => {
                  clearBackup(browserStore(), postId)
                  setOffered(null)
                }}
              >
                Discard them
              </button>
            </div>
          ) : null}
          <div className="flex min-h-0 flex-1">
            <LeftPanel editable={editable} onChooseImage={() => setPicking({ add: true })} />
            <main aria-label="The page" className="flex min-w-0 flex-1 flex-col">
              {siteStyles.isPending ? (
                <div className="grid flex-1 place-items-center text-sm opacity-70">
                  Loading the page…
                </div>
              ) : (
                <Canvas
                  look={look}
                  direction={direction}
                  language={language}
                  site={site}
                  siteStyles={siteStyles.data ?? null}
                  editable={editable}
                  onDocument={setFrame}
                  onPickImage={(id) => setPicking({ replace: id })}
                  onContextMenu={setMenu}
                />
              )}
              <Breadcrumb />
            </main>
            <RightPanel editable={editable} />
          </div>
          <HistoryDialog
            open={history}
            onClose={() => setHistory(false)}
            postId={postId}
            version={version}
            canEdit={editable}
            hasUnsaved={dirty || pending}
            pageIn={pageIn}
            onRestored={(post) => {
              store.getState().load(post.contentAst as AstDoc)
              changed.current = false
              clearBackup(browserStore(), postId)
              onRestored(post)
            }}
          />
          <ShortcutsHelp open={help} onClose={() => setHelp(false)} />
          {menu ? (
            <ContextMenu at={menu} editable={editable} onClose={() => setMenu(null)} />
          ) : null}
          <MediaPicker
            open={picking !== null}
            title="Choose an image"
            confirmLabel="Use image"
            askAltText
            onClose={() => setPicking(null)}
            onPick={pickImage}
          />
        </div>
      </PanelServicesContext.Provider>
    </CanvasBridgeContext.Provider>
  )
}
