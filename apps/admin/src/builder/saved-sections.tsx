import { useDraggable } from '@dnd-kit/core'
import { renderAst } from '@funa-cms/core-sdk/render'
import {
  type AstDoc,
  type AstNode,
  SAVED_SECTION_NODE,
  SAVED_SECTION_TYPE,
  slugify,
} from '@funa-cms/shared'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { type FormEvent, useId, useLayoutEffect, useRef, useState } from 'react'
import { ApiRequestError, call, describeError } from '../api'
import { ErrorAlert } from '../components/form'
import { Dialog } from '../components/ui'
import { useAdmin } from '../context'
import { useBuilder } from './context'
import { type LibraryEntry, SECTIONS, TEMPLATES, templateDoc } from './library'
import { cloneFresh, idOf, nodeAt, outermostPaths, pathOf, removeAt, replaceRange } from './model'
import { Palette } from './sidebar'

const SAVED_LIST = ['saved-sections'] as const
const savedKey = (id: string) => ['saved-section', id] as const

/** A saved section's own sections, fetched once and shared by every place that shows it. */
function useSavedSection(id: string | null) {
  const { api } = useAdmin()
  return useQuery({
    queryKey: savedKey(id ?? ''),
    enabled: id !== null,
    // Only a picture of it: safe to refresh on coming back, as from editing it in another tab.
    refetchOnWindowFocus: true,
    retry: (count, error) =>
      !(error instanceof ApiRequestError && error.status === 404) && count < 2,
    queryFn: async () => {
      const post = await call(api.client.api.posts[':id'].$get({ param: { id: id ?? '' } }))
      if (post.type !== SAVED_SECTION_TYPE) throw new ApiRequestError(404, 'post_not_found', 'Gone')
      return post
    },
  })
}

const refOf = (node: AstNode) =>
  typeof node.attrs?.['ref'] === 'string' ? (node.attrs['ref'] as string) : null

/** The sections of a saved section, fresh, to place on a page as its own. */
const copiesOf = (doc: AstDoc): AstNode[] =>
  doc.content.filter((node) => node.type !== SAVED_SECTION_NODE).map(cloneFresh)

/** A saved section kept in sync, on the canvas: as it is now, labelled, changed only where it's saved. */
export function SavedSectionBlock({ node }: { node: AstNode }) {
  const { device, site } = useBuilder()
  const saved = useSavedSection(refOf(node))
  if (saved.isLoading) return <p className="builder-placeholder">Loading the saved section…</p>
  if (!saved.data) {
    return (
      <p className="builder-placeholder">
        This saved section has been deleted. Delete it here too, or undo.
      </p>
    )
  }
  const html = renderAst(saved.data.contentAst, { device, ...(site ? { site } : {}) })
  return (
    <div className="builder-saved">
      <p className="builder-saved__label">
        {saved.data.title || 'Saved section'} · kept in sync
        {saved.data.status === 'published' ? null : ' · not published, so the site doesn’t show it'}
      </p>
      {/* biome-ignore lint/security/noDangerouslySetInnerHtml: the renderer's output is sanitised by design. */}
      <div dangerouslySetInnerHTML={{ __html: html }} />
    </div>
  )
}

/** A synced section's settings: where it's changed, and how to make it this page's own instead. */
export function SavedSectionSettings({ node }: { node: AstNode }) {
  const { change, select, editable } = useBuilder()
  const saved = useSavedSection(refOf(node))
  const id = idOf(node)
  // As it is now, not as it was when the page opened: it may have changed since, elsewhere.
  const detach = async () => {
    const current = (await saved.refetch()).data
    if (!current) return
    const copies = copiesOf(current.contentAst)
    change((doc) => {
      const at = pathOf(doc, id)
      return at ? replaceRange(doc, at, 1, copies) : doc
    })
    const first = copies[0]
    select(first ? idOf(first) : null)
  }
  return (
    <>
      <p className="text-sm font-medium">{saved.data?.title ?? 'Saved section'}</p>
      <p className="text-xs opacity-70">
        Kept in sync: it shows the same everywhere it’s used, and changes there, not here.
      </p>
      {saved.data ? (
        <Link
          to="/content/$type/edit"
          params={{ type: SAVED_SECTION_TYPE }}
          search={{ id: saved.data.id }}
          className="btn btn-sm self-start"
        >
          Edit the saved section
        </Link>
      ) : null}
      <button
        type="button"
        className="btn btn-sm self-start"
        disabled={!editable || !saved.data}
        onClick={() => void detach()}
      >
        Make it this page’s own copy
      </button>
    </>
  )
}

/**
 * Saves the picked sections to use again, under a name. Kept in sync, they're swapped here for the
 * saved section itself, so this page changes with the rest.
 */
export function SaveAsSection() {
  const { api } = useAdmin()
  const queryClient = useQueryClient()
  const { doc, selectedIds, change, select, editable, allowSynced } = useBuilder()
  const nameId = useId()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [synced, setSynced] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const paths = outermostPaths(doc, selectedIds)
  const sections = paths.map((path) => nodeAt(doc, path) as AstNode)
  const usable =
    editable &&
    sections.length > 0 &&
    paths.every((path) => path.length === 1) &&
    sections.every((node) => node.type === 'section')
  if (!usable) return null

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const title = name.trim()
    if (!title) {
      setError('Give it a name, to find it by')
      return
    }
    setSaving(true)
    setError(null)
    try {
      const suffix = crypto.getRandomValues(new Uint32Array(1))[0]?.toString(36) ?? '0'
      const made = await call(
        api.client.api.posts.$post({
          json: {
            type: SAVED_SECTION_TYPE,
            slug: `${slugify(title) || 'section'}-${suffix}`,
            title,
            status: 'published',
            publishedAt: new Date().toISOString(),
            contentAst: { type: 'doc', content: sections.map(cloneFresh) },
            meta: { synced: synced && allowSynced },
          },
        }),
      )
      if (synced && allowSynced) {
        const reference: AstNode = { type: SAVED_SECTION_NODE, attrs: { ref: made.id } }
        const ids = sections.map(idOf)
        change((current) => {
          const places = outermostPaths(current, ids)
          let next = current
          for (const place of [...places].reverse().slice(0, -1)) next = removeAt(next, place)
          const first = places[0]
          return first ? replaceRange(next, first, 1, [reference]) : next
        })
        select(idOf(reference))
      }
      await queryClient.invalidateQueries({ queryKey: SAVED_LIST })
      setOpen(false)
      setName('')
      setSynced(false)
    } catch (failure) {
      setError(describeError(failure))
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <button
        type="button"
        className="btn btn-xs"
        title="Keep it to use on other pages"
        onClick={() => setOpen(true)}
      >
        Save as a section…
      </button>
      <Dialog
        open={open}
        title={
          sections.length === 1 ? 'Save this section' : `Save these ${sections.length} sections`
        }
        onClose={() => setOpen(false)}
        actions={
          <>
            <button type="button" className="btn" onClick={() => setOpen(false)}>
              Cancel
            </button>
            <button
              type="submit"
              form={`${nameId}-form`}
              className="btn btn-primary"
              disabled={saving}
            >
              {saving ? 'Saving…' : 'Save'}
            </button>
          </>
        }
      >
        <form id={`${nameId}-form`} onSubmit={submit} className="flex flex-col gap-3">
          <label htmlFor={nameId} className="text-sm font-medium">
            Name
          </label>
          <input
            id={nameId}
            className="input w-full"
            maxLength={200}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          {allowSynced ? (
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="checkbox checkbox-sm mt-0.5"
                checked={synced}
                onChange={(event) => setSynced(event.target.checked)}
              />
              <span>
                Keep it in sync: change it once, and every page using it changes too. Otherwise each
                page gets a copy of its own.
              </span>
            </label>
          ) : null}
          {error ? <ErrorAlert>{error}</ErrorAlert> : null}
        </form>
      </Dialog>
    </>
  )
}

/** The width a preview is drawn at before it's shrunk: a desktop's, so sections lay out as there. */
const PREVIEW_WIDTH = 1100

/**
 * The page's look, small, for choosing from: drawn at a desktop's width, then shrunk to whatever width
 * the panel gives it. Hidden from screen readers, since the name beside it says what it is.
 */
function Preview({ nodes }: { nodes: readonly AstNode[] }) {
  const { look } = useBuilder()
  const box = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(0.2)
  useLayoutEffect(() => {
    const element = box.current
    if (!element) return
    const fit = () => {
      if (element.clientWidth > 0) setScale(element.clientWidth / PREVIEW_WIDTH)
    }
    fit()
    if (typeof ResizeObserver !== 'function') return
    const observer = new ResizeObserver(fit)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  const html = renderAst({ type: 'doc', content: [...nodes] }, { device: 'desktop' })
  return (
    <div ref={box} className="builder-preview" aria-hidden="true">
      <div
        className="builder-preview__page"
        style={{ ...look, inlineSize: `${PREVIEW_WIDTH}px`, transform: `scale(${scale})` }}
        // biome-ignore lint/security/noDangerouslySetInnerHtml: the renderer's output is sanitised by design.
        dangerouslySetInnerHTML={{ __html: html }}
      />
    </div>
  )
}

function LibraryItem({ entry, onAdd }: { entry: LibraryEntry; onAdd: (node: AstNode) => void }) {
  const { editable } = useBuilder()
  const [sample] = useState(() => entry.make())
  const draggable = useDraggable({
    id: `lib:${entry.id}`,
    data: { make: entry.make, label: entry.name },
    disabled: !editable,
  })
  return (
    <button
      ref={draggable.setNodeRef}
      type="button"
      className="builder-library-item"
      title={`${entry.description}. Drag onto the page, or click to add after what’s picked.`}
      disabled={!editable}
      {...draggable.attributes}
      {...draggable.listeners}
      onClick={() => onAdd(entry.make())}
    >
      <Preview nodes={[sample]} />
      <span className="font-medium">{entry.name}</span>
      <span className="text-xs opacity-60">{entry.description}</span>
    </button>
  )
}

/** The sections people have saved, to add again: kept in sync, or as copies. */
function SavedList() {
  const { api } = useAdmin()
  const { editable, allowSynced, insert } = useBuilder()
  const [error, setError] = useState<string | null>(null)
  const list = useQuery({
    queryKey: SAVED_LIST,
    queryFn: async () =>
      (
        await call(
          api.client.api.posts.$get({
            query: { type: SAVED_SECTION_TYPE, order: 'updated', limit: '100' },
          }),
        )
      ).items,
  })
  const add = async (item: { id: string; meta: unknown }) => {
    setError(null)
    const synced = (item.meta as { synced?: unknown } | null)?.synced === true
    if (synced && allowSynced) {
      insert([{ type: SAVED_SECTION_NODE, attrs: { ref: item.id } }])
      return
    }
    try {
      const post = await call(api.client.api.posts[':id'].$get({ param: { id: item.id } }))
      insert(copiesOf(post.contentAst))
    } catch (failure) {
      setError(describeError(failure))
    }
  }
  if (list.isLoading) {
    return <span className="loading loading-dots" role="progressbar" aria-label="Loading" />
  }
  return (
    <div className="flex flex-col gap-2">
      {error ? <ErrorAlert>{error}</ErrorAlert> : null}
      {list.error ? <ErrorAlert>{describeError(list.error)}</ErrorAlert> : null}
      {list.data?.length === 0 ? (
        <p className="text-xs opacity-70">
          None yet. Pick a section on the page, then Save as a section, to use it again.
        </p>
      ) : null}
      <ul className="flex flex-col gap-1">
        {list.data?.map((item) => {
          const synced = (item.meta as { synced?: unknown } | null)?.synced === true
          return (
            <li key={item.id}>
              <button
                type="button"
                className="builder-palette-item w-full"
                disabled={!editable}
                onClick={() => void add(item)}
              >
                <span className="font-medium">{item.title || 'Untitled'}</span>
                <span className="text-xs opacity-60">
                  {synced && allowSynced ? 'Kept in sync' : 'Added as a copy'}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

type LibraryTab = 'elements' | 'sections' | 'saved'

/** The builder's left panel: single elements, ready-made sections, and the site's saved sections. */
export function Library({ onAdd }: { onAdd: Parameters<typeof Palette>[0]['onAdd'] }) {
  const { insert } = useBuilder()
  const [tab, setTab] = useState<LibraryTab>('elements')
  const tabs: { id: LibraryTab; label: string }[] = [
    { id: 'elements', label: 'Elements' },
    { id: 'sections', label: 'Sections' },
    { id: 'saved', label: 'Saved' },
  ]
  return (
    <div className="flex flex-col gap-2">
      <div role="tablist" aria-label="Add to the page" className="tabs tabs-box tabs-xs">
        {tabs.map((each) => (
          <button
            key={each.id}
            type="button"
            role="tab"
            aria-selected={tab === each.id}
            className={`tab ${tab === each.id ? 'tab-active' : ''}`}
            onClick={() => setTab(each.id)}
          >
            {each.label}
          </button>
        ))}
      </div>
      {tab === 'elements' ? <Palette onAdd={onAdd} /> : null}
      {tab === 'sections' ? (
        <section aria-label="Ready-made sections" className="flex flex-col gap-2">
          {SECTIONS.map((entry) => (
            <LibraryItem key={entry.id} entry={entry} onAdd={(node) => insert([node])} />
          ))}
        </section>
      ) : null}
      {tab === 'saved' ? (
        <section aria-label="Saved sections" className="flex flex-col gap-2">
          <SavedList />
        </section>
      ) : null}
    </div>
  )
}

/** Starting a page from a template, in place of what's on it. Undo brings it back. */
export function TemplatesButton() {
  const { change, select, editable } = useBuilder()
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        className="btn btn-sm"
        disabled={!editable}
        onClick={() => setOpen(true)}
      >
        Templates
      </button>
      <Dialog
        open={open}
        title="Start from a template"
        wide
        onClose={() => setOpen(false)}
        actions={
          <button type="button" className="btn" onClick={() => setOpen(false)}>
            Cancel
          </button>
        }
      >
        <p className="mb-3 text-sm opacity-80">
          A template takes the place of everything on the page. Undo brings it back.
        </p>
        <ul className="grid gap-3 sm:grid-cols-2">
          {TEMPLATES.map((template) => (
            <li
              key={template.id}
              className="flex flex-col gap-2 rounded-box border border-base-300 p-3"
            >
              <TemplatePreview sections={template.sections} />
              <span className="font-medium">{template.name}</span>
              <span className="text-xs opacity-70">{template.description}</span>
              <button
                type="button"
                className="btn btn-sm btn-primary self-start"
                onClick={() => {
                  change(() => templateDoc(template))
                  select(null)
                  setOpen(false)
                }}
              >
                Use {template.name.toLowerCase()}
              </button>
            </li>
          ))}
        </ul>
      </Dialog>
    </>
  )
}

function TemplatePreview({ sections }: { sections: readonly string[] }) {
  const [nodes] = useState(() =>
    sections
      .map((id) => SECTIONS.find((entry) => entry.id === id)?.make())
      .filter((node): node is AstNode => node !== undefined),
  )
  return <Preview nodes={nodes} />
}
