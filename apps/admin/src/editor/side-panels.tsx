import { type AstDoc, MAX_PAGE_CSS, pageCssOf, roleSchema, slugSchema } from '@funa-cms/shared'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useEffect, useId, useState } from 'react'
import { call, describeError } from '../api'
import { ErrorAlert } from '../components/form'
import { Dialog, formatDate, Panel } from '../components/ui'
import { useAdmin } from '../context'
import { thumbnailOf } from '../media/media'
import { MediaPicker } from '../media/media-picker'
import { commentCountsQuery, type Post } from '../queries'
import { ContentEditor } from './content-editor'
import type { PostEditorState } from './use-post-editor'

/** Debounces a search box, so typing doesn't send a request per key. */
function useDebounced<T>(value: T, delayMs = 250): T {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delayMs)
    return () => clearTimeout(timer)
  }, [value, delayMs])
  return settled
}

export function AddressPanel({ editor, canEdit }: { editor: PostEditorState; canEdit: boolean }) {
  const id = useId()
  const { draft, setSlug, error } = editor
  const valid = draft.slug === '' || slugSchema.safeParse(draft.slug).success
  const problem =
    error?.field === 'slug' ? error.message : valid ? null : 'Use letters, numbers and hyphens'
  return (
    <Panel title="Address">
      <label className="text-sm" htmlFor={id}>
        Slug
      </label>
      <input
        id={id}
        className={`input input-sm w-full ${problem ? 'input-error' : ''}`}
        value={draft.slug}
        disabled={!canEdit}
        aria-invalid={problem ? true : undefined}
        spellCheck={false}
        onChange={(event) => setSlug(event.target.value.toLowerCase())}
      />
      {problem ? <p className="text-xs text-error">{problem}</p> : null}
    </Panel>
  )
}

export function ExcerptPanel({ editor, canEdit }: { editor: PostEditorState; canEdit: boolean }) {
  const id = useId()
  return (
    <Panel title="Excerpt">
      <label className="sr-only" htmlFor={id}>
        Excerpt
      </label>
      <textarea
        id={id}
        className="textarea textarea-sm w-full"
        rows={3}
        maxLength={5000}
        disabled={!canEdit}
        placeholder="A short summary for lists and search results"
        value={editor.draft.excerpt ?? ''}
        onChange={(event) => editor.update({ excerpt: event.target.value || null })}
      />
    </Panel>
  )
}

export function DiscussionPanel({
  editor,
  canEdit,
}: {
  editor: PostEditorState
  canEdit: boolean
}) {
  return (
    <Panel title="Discussion">
      <label className="label cursor-pointer justify-start gap-2 text-sm">
        <input
          type="checkbox"
          className="checkbox checkbox-sm"
          checked={editor.draft.commentsEnabled}
          disabled={!canEdit}
          onChange={(event) => editor.update({ commentsEnabled: event.target.checked })}
        />
        Allow comments
      </label>
    </Panel>
  )
}

export function FeaturedImagePanel({
  editor,
  canEdit,
  canChoose,
}: {
  editor: PostEditorState
  canEdit: boolean
  /** Whether this user may browse the library to pick one. */
  canChoose: boolean
}) {
  const { api } = useAdmin()
  const queryClient = useQueryClient()
  const [picking, setPicking] = useState(false)
  const imageId = editor.draft.featuredImageId
  const { data, isError } = useQuery({
    queryKey: ['media', imageId],
    queryFn: () => call(api.client.api.media[':id'].$get({ param: { id: imageId ?? '' } })),
    enabled: imageId !== null,
    retry: false,
  })
  const preview = data ? thumbnailOf(data, 640).url : null
  return (
    <Panel title="Featured image">
      {imageId === null ? (
        <p className="text-sm opacity-70">No featured image.</p>
      ) : preview ? (
        <img src={preview} alt={data?.altText ?? ''} className="w-full rounded-box" />
      ) : (
        <p className="text-sm opacity-70">{isError ? 'An image is set.' : 'Loading…'}</p>
      )}
      {canEdit ? (
        <div className="flex flex-wrap gap-2">
          {canChoose ? (
            <button type="button" className="btn btn-sm" onClick={() => setPicking(true)}>
              {imageId === null ? 'Choose image' : 'Replace image'}
            </button>
          ) : null}
          {imageId !== null ? (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => editor.update({ featuredImageId: null })}
            >
              Remove featured image
            </button>
          ) : null}
        </div>
      ) : null}
      {canChoose ? (
        <MediaPicker
          open={picking}
          title="Choose a featured image"
          confirmLabel="Set featured image"
          onClose={() => setPicking(false)}
          onPick={({ item }) => {
            // Shown at once, from what the picker already loaded.
            queryClient.setQueryData(['media', item.id], item)
            editor.update({ featuredImageId: item.id })
            setPicking(false)
          }}
        />
      ) : null}
    </Panel>
  )
}
export function SeoPanel({ editor, canEdit }: { editor: PostEditorState; canEdit: boolean }) {
  const titleId = useId()
  const descriptionId = useId()
  const seo = (editor.draft.meta['seo'] ?? {}) as {
    title?: string
    description?: string
    noIndex?: boolean
  }
  const setSeo = (changes: Partial<typeof seo>) => {
    const next: Record<string, unknown> = { ...seo, ...changes }
    for (const key of Object.keys(next))
      if (next[key] === '' || next[key] === false) delete next[key]
    const meta = { ...editor.draft.meta }
    if (Object.keys(next).length === 0) delete meta['seo']
    else meta['seo'] = next
    editor.update({ meta })
  }
  return (
    <Panel title="Search engines">
      <label className="text-sm" htmlFor={titleId}>
        Title for search results
      </label>
      <input
        id={titleId}
        className="input input-sm w-full"
        maxLength={200}
        disabled={!canEdit}
        value={seo.title ?? ''}
        onChange={(event) => setSeo({ title: event.target.value })}
      />
      <label className="text-sm" htmlFor={descriptionId}>
        Description
      </label>
      <textarea
        id={descriptionId}
        className="textarea textarea-sm w-full"
        rows={2}
        maxLength={500}
        disabled={!canEdit}
        value={seo.description ?? ''}
        onChange={(event) => setSeo({ description: event.target.value })}
      />
      <label className="label cursor-pointer justify-start gap-2 text-sm">
        <input
          type="checkbox"
          className="checkbox checkbox-sm"
          checked={seo.noIndex ?? false}
          disabled={!canEdit}
          onChange={(event) => setSeo({ noIndex: event.target.checked })}
        />
        Ask search engines not to list this
      </label>
    </Panel>
  )
}

/**
 * The page's own CSS, after the site's. Only those who hold `code.manage` may change it; anyone else
 * who can edit the page sees it, so they know why it looks as it does.
 */
export function CssPanel({
  editor,
  canEdit,
  canWriteCode,
}: {
  editor: PostEditorState
  canEdit: boolean
  canWriteCode: boolean
}) {
  const id = useId()
  const css = pageCssOf(editor.draft.meta)
  if (!canWriteCode && css === '') return null
  const tooLong = css.length > MAX_PAGE_CSS
  const setCss = (value: string) => {
    const meta = { ...editor.draft.meta }
    if (value === '') delete meta['css']
    else meta['css'] = value
    editor.update({ meta })
  }
  return (
    <Panel title="Custom CSS">
      <label className="text-sm" htmlFor={id}>
        Styles for this page alone, after the site’s own.
      </label>
      <textarea
        id={id}
        className="textarea textarea-sm w-full font-mono"
        rows={6}
        spellCheck={false}
        readOnly={!canWriteCode}
        disabled={!canEdit}
        aria-invalid={tooLong || undefined}
        aria-describedby={`${id}-note`}
        placeholder={'.of-section {\n  border-radius: 1rem;\n}'}
        value={css}
        onChange={(event) => setCss(event.target.value)}
      />
      <p id={`${id}-note`} className={`text-xs ${tooLong ? 'text-error' : 'opacity-60'}`}>
        {canWriteCode
          ? `${css.length.toLocaleString()} of ${MAX_PAGE_CSS.toLocaleString()} characters`
          : 'Only a super admin can change this.'}
      </p>
    </Panel>
  )
}

export function LanguagePanel({ editor, canEdit }: { editor: PostEditorState; canEdit: boolean }) {
  const localeId = useId()
  const directionId = useId()
  const { draft, update } = editor
  return (
    <Panel title="Language">
      <label className="text-sm" htmlFor={localeId}>
        Language code
      </label>
      <input
        id={localeId}
        className="input input-sm w-full"
        placeholder="The site’s language"
        maxLength={35}
        disabled={!canEdit}
        value={draft.locale ?? ''}
        onChange={(event) => update({ locale: event.target.value.trim() || null })}
      />
      <label className="text-sm" htmlFor={directionId}>
        Text direction
      </label>
      <select
        id={directionId}
        className="select select-sm w-full"
        disabled={!canEdit}
        value={draft.direction ?? ''}
        onChange={(event) =>
          update({
            direction: event.target.value === '' ? null : (event.target.value as 'ltr' | 'rtl'),
          })
        }
      >
        <option value="">The site’s direction</option>
        <option value="ltr">Left to right</option>
        <option value="rtl">Right to left</option>
      </select>
    </Panel>
  )
}

/** Pages nest under other pages. Searches by title, so sites with hundreds of pages still work. */
export function ParentPanel({
  editor,
  postType,
  canEdit,
}: {
  editor: PostEditorState
  postType: string
  canEdit: boolean
}) {
  const { api } = useAdmin()
  const inputId = useId()
  const [search, setSearch] = useState('')
  const term = useDebounced(search.trim())
  const parentId = editor.draft.parentId
  const selfId = editor.saved?.id

  const { data: parent } = useQuery({
    queryKey: ['post-title', parentId],
    queryFn: () => call(api.client.api.posts[':id'].$get({ param: { id: parentId ?? '' } })),
    enabled: parentId !== null,
    retry: false,
  })
  const { data: results = [] } = useQuery({
    queryKey: ['parent-search', postType, term],
    queryFn: async () =>
      (
        await call(
          api.client.api.posts.$get({
            query: {
              type: postType,
              order: 'updated',
              limit: '20',
              ...(term ? { search: term } : {}),
            },
          }),
        )
      ).items,
    enabled: canEdit,
  })

  return (
    <Panel title="Parent page">
      <p className="text-sm">
        {parentId === null ? 'None, this is a top-level page.' : parent?.title || 'Untitled page'}
      </p>
      {canEdit ? (
        <>
          {parentId !== null ? (
            <button
              type="button"
              className="btn btn-ghost btn-sm self-start"
              onClick={() => editor.update({ parentId: null })}
            >
              Make top-level
            </button>
          ) : null}
          <label className="text-sm" htmlFor={inputId}>
            Find a parent page
          </label>
          <input
            id={inputId}
            type="search"
            className="input input-sm w-full"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          <ul className="menu menu-sm max-h-48 w-full overflow-y-auto p-0">
            {results
              .filter((item) => item.id !== selfId && item.id !== parentId)
              .map((item) => (
                <li key={item.id}>
                  <button type="button" onClick={() => editor.update({ parentId: item.id })}>
                    {item.title || 'Untitled page'}
                  </button>
                </li>
              ))}
          </ul>
        </>
      ) : null}
    </Panel>
  )
}

/** Editors can hand a post to someone else. Only people who can write appear. */
export function AuthorPanel({ post, onChanged }: { post: Post; onChanged: (post: Post) => void }) {
  const { api } = useAdmin()
  const inputId = useId()
  const [search, setSearch] = useState('')
  const [error, setError] = useState<string | null>(null)
  const term = useDebounced(search.trim())

  const { data: author } = useQuery({
    queryKey: ['user', post.authorId],
    queryFn: () => call(api.client.api.users[':id'].$get({ param: { id: post.authorId } })),
    retry: false,
  })
  const { data: people = [] } = useQuery({
    queryKey: ['author-search', term],
    queryFn: async () =>
      (
        await call(
          api.client.api.users.$get({ query: { limit: '20', ...(term ? { search: term } : {}) } }),
        )
      ).items,
  })
  const writers = people.filter((person) => {
    const role = roleSchema.safeParse(person.role)
    return (
      role.success && role.data !== 'subscriber' && !person.banned && person.id !== post.authorId
    )
  })

  const choose = async (id: string) => {
    setError(null)
    try {
      onChanged(
        await call(
          api.client.api.posts[':id'].author.$put({
            param: { id: post.id },
            json: { authorId: id },
          }),
        ),
      )
      setSearch('')
    } catch (failure) {
      setError(describeError(failure))
    }
  }

  return (
    <Panel title="Author">
      <p className="text-sm">{author ? `${author.name} (${author.email})` : 'Loading…'}</p>
      {error ? <ErrorAlert>{error}</ErrorAlert> : null}
      <label className="text-sm" htmlFor={inputId}>
        Give this post to
      </label>
      <input
        id={inputId}
        type="search"
        className="input input-sm w-full"
        placeholder="Search by name or email"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
      {term ? (
        <ul className="menu menu-sm max-h-48 w-full overflow-y-auto p-0">
          {writers.map((person) => (
            <li key={person.id}>
              <button type="button" onClick={() => choose(person.id)}>
                {person.name} <span className="opacity-60">{person.email}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </Panel>
  )
}

/** Every saved version, newest first. Restoring saves the old content as a new version. */
export function RevisionsPanel({
  editor,
  canEdit,
  direction,
  postType,
}: {
  editor: PostEditorState
  canEdit: boolean
  direction: 'ltr' | 'rtl'
  postType: string
}) {
  const { api } = useAdmin()
  const queryClient = useQueryClient()
  const post = editor.saved
  const [viewing, setViewing] = useState<number | null>(null)
  const [restoring, setRestoring] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const { data } = useQuery({
    queryKey: ['revisions', post?.id, post?.version],
    queryFn: () =>
      call(
        api.client.api.posts[':id'].revisions.$get({
          param: { id: post?.id ?? '' },
          query: { limit: '20' },
        }),
      ),
    enabled: post !== null,
  })
  const { data: revision, isLoading } = useQuery({
    queryKey: ['revision', post?.id, viewing],
    queryFn: () =>
      call(
        api.client.api.posts[':id'].revisions[':version'].$get({
          param: { id: post?.id ?? '', version: String(viewing) },
        }),
      ),
    enabled: post !== null && viewing !== null,
  })

  if (!post) return null

  const restore = async () => {
    if (viewing === null) return
    setRestoring(true)
    setError(null)
    try {
      const restored = await call(
        api.client.api.posts[':id'].revisions[':version'].restore.$post({
          param: { id: post.id, version: String(viewing) },
          json: { version: post.version },
        }),
      )
      editor.replaceFromServer(restored)
      await queryClient.invalidateQueries({ queryKey: ['revisions', post.id] })
      setViewing(null)
    } catch (failure) {
      setError(describeError(failure))
    } finally {
      setRestoring(false)
    }
  }

  return (
    <Panel title="History">
      <ol className="flex flex-col gap-1 text-sm">
        {(data?.items ?? []).map((item) => (
          <li key={item.version} className="flex items-center justify-between gap-2">
            <span>
              Version {item.version}
              <span className="block text-xs opacity-70">
                {formatDate(item.createdAt)}
                {item.message ? ` · ${item.message}` : ''}
              </span>
            </span>
            {item.version !== post.version ? (
              <button
                type="button"
                className="btn btn-ghost btn-xs"
                onClick={() => setViewing(item.version)}
              >
                View
              </button>
            ) : (
              <span className="badge badge-sm">Current</span>
            )}
          </li>
        ))}
      </ol>
      <Dialog
        open={viewing !== null}
        wide
        title={`Version ${viewing ?? ''}`}
        onClose={() => setViewing(null)}
        actions={
          <>
            <button type="button" className="btn" onClick={() => setViewing(null)}>
              Close
            </button>
            {canEdit ? (
              <button
                type="button"
                className="btn btn-primary"
                disabled={restoring || !revision}
                onClick={restore}
              >
                Restore this version
              </button>
            ) : null}
          </>
        }
      >
        {error ? <ErrorAlert>{error}</ErrorAlert> : null}
        {editor.dirty && canEdit ? (
          <p className="mb-2 text-sm text-warning">
            Restoring replaces the changes you haven’t saved.
          </p>
        ) : null}
        {isLoading || !revision ? (
          <span className="loading loading-dots" role="progressbar" aria-label="Loading" />
        ) : (
          <>
            <h3 className="mb-2 text-xl font-semibold">{revision.title || 'Untitled'}</h3>
            <ContentEditor
              key={`revision-${viewing}`}
              initialContent={revision.contentAst as AstDoc}
              onChange={() => {}}
              direction={direction}
              editable={false}
              postId={post.id}
              postType={postType}
            />
          </>
        )}
      </Dialog>
    </Panel>
  )
}

/** For moderators: this post's discussion at a glance, and a way into it. */
export function CommentsPanel({ postId }: { postId: string }) {
  const { api } = useAdmin()
  const { data: counts } = useQuery(commentCountsQuery(api, postId))
  return (
    <Panel title="Comments">
      {counts ? (
        <p className="text-sm">
          {counts.approved} approved, {counts.pending} waiting
          {counts.spam ? `, ${counts.spam} spam` : ''}
        </p>
      ) : (
        <span className="loading loading-dots loading-sm" role="progressbar" aria-label="Loading" />
      )}
      <Link
        to="/comments"
        search={{
          post: postId,
          ...(counts?.pending ? { status: 'pending' as const } : { status: 'approved' as const }),
        }}
        className="link text-sm"
      >
        Moderate this post’s comments
      </Link>
    </Panel>
  )
}
