import { type CommentStatus, commentStatuses } from '@funa-cms/shared'
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'
import { type FormEvent, useId, useState } from 'react'
import { call, describeError } from '../api'
import { ErrorAlert } from '../components/form'
import { formatDate } from '../components/ui'
import { useAdmin } from '../context'
import { commentCountsQuery, hasCapability, meQuery, type QueuedComment } from '../queries'

const route = getRouteApi('/authed/comments')

const statusLabels: Record<CommentStatus, string> = {
  pending: 'Pending',
  approved: 'Approved',
  spam: 'Spam',
  trash: 'Trash',
}

type Action = { label: string; status: CommentStatus } | { label: string; remove: true }

/** What can happen to a comment from where it is now. */
function actionsFor(status: CommentStatus): Action[] {
  switch (status) {
    case 'pending':
      return [
        { label: 'Approve', status: 'approved' },
        { label: 'Spam', status: 'spam' },
        { label: 'Trash', status: 'trash' },
      ]
    case 'approved':
      return [
        { label: 'Unapprove', status: 'pending' },
        { label: 'Spam', status: 'spam' },
        { label: 'Trash', status: 'trash' },
      ]
    case 'spam':
      return [
        { label: 'Not spam', status: 'pending' },
        { label: 'Delete permanently', remove: true },
      ]
    case 'trash':
      return [
        { label: 'Restore', status: 'pending' },
        { label: 'Delete permanently', remove: true },
      ]
  }
}

const PAGE_SIZE = 25

export function CommentsPage() {
  const { api } = useAdmin()
  const queryClient = useQueryClient()
  const { data: me } = useQuery(meQuery(api))
  const search = route.useSearch()
  const status = search.status ?? 'pending'
  const { data: counts } = useQuery({
    ...commentCountsQuery(api, search.post),
    enabled: !!me && hasCapability(me, 'comment.moderate'),
  })
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const list = useInfiniteQuery({
    queryKey: ['comments', status, search.post ?? null],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      call(
        api.client.api.comments.$get({
          query: {
            status,
            limit: String(PAGE_SIZE),
            ...(search.post ? { post: search.post } : {}),
            ...(pageParam ? { cursor: pageParam } : {}),
          },
        }),
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    enabled: !!me && hasCapability(me, 'comment.moderate'),
  })

  if (!me) return <span className="loading loading-dots" role="progressbar" aria-label="Loading" />
  if (!hasCapability(me, 'comment.moderate')) {
    return (
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">Comments</h1>
        <p>Your role doesn’t include moderating comments.</p>
      </div>
    )
  }

  const items = list.data?.pages.flatMap((page) => page.items) ?? []
  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ['comments'] })
    await queryClient.invalidateQueries({ queryKey: ['comment-counts'] })
  }

  /** Runs one action on several comments, one at a time, and reports any that failed. */
  const apply = async (ids: readonly string[], action: Action) => {
    setBusy(true)
    setError(null)
    const failures: string[] = []
    for (const id of ids) {
      try {
        if ('remove' in action)
          await call(api.client.api.comments[':id'].$delete({ param: { id } }))
        else
          await call(
            api.client.api.comments[':id'].$patch({
              param: { id },
              json: { status: action.status },
            }),
          )
      } catch (failure) {
        failures.push(describeError(failure))
      }
    }
    if (failures.length > 0) {
      setError(
        failures.length === ids.length
          ? (failures[0] ?? 'The action failed')
          : `${failures.length} of ${ids.length} comments couldn’t be changed: ${failures[0]}`,
      )
    }
    setSelected(new Set())
    await refresh()
    setBusy(false)
  }

  const allSelected = items.length > 0 && items.every((item) => selected.has(item.id))
  const toggleAll = () =>
    setSelected(allSelected ? new Set() : new Set(items.map((item) => item.id)))
  const toggle = (id: string) =>
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-2xl font-semibold">Comments</h1>
        {search.post ? (
          <p className="text-sm">
            On one post only.{' '}
            <Link to="/comments" search={{ status }} className="link">
              Show all
            </Link>
          </p>
        ) : null}
      </div>

      <div role="tablist" aria-label="Status" className="tabs tabs-box tabs-sm self-start">
        {commentStatuses.map((value) => (
          <Link
            key={value}
            role="tab"
            aria-selected={status === value}
            className={`tab ${status === value ? 'tab-active' : ''}`}
            to="/comments"
            search={{ status: value, ...(search.post ? { post: search.post } : {}) }}
            onClick={() => setSelected(new Set())}
          >
            {statusLabels[value]}
            {counts ? ` (${counts[value]})` : ''}
          </Link>
        ))}
      </div>

      {error ? <ErrorAlert>{error}</ErrorAlert> : null}

      {items.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          <label className="label cursor-pointer gap-2 text-sm">
            <input
              type="checkbox"
              className="checkbox checkbox-sm"
              checked={allSelected}
              onChange={toggleAll}
            />
            Select all
          </label>
          {actionsFor(status).map((action) => (
            <button
              key={action.label}
              type="button"
              className={`btn btn-sm ${'remove' in action ? 'btn-error btn-outline' : ''}`}
              disabled={busy || selected.size === 0}
              onClick={() => apply([...selected], action)}
            >
              {action.label} selected
            </button>
          ))}
        </div>
      ) : null}

      {list.error ? <ErrorAlert>{describeError(list.error)}</ErrorAlert> : null}
      {list.isLoading ? (
        <span className="loading loading-dots" role="progressbar" aria-label="Loading" />
      ) : items.length === 0 ? (
        <p className="py-8 text-center opacity-70">
          No {statusLabels[status].toLowerCase()} comments.
        </p>
      ) : (
        <ul aria-label="Comments" className="flex flex-col gap-3">
          {items.map((comment) => (
            <CommentCard
              key={comment.id}
              comment={comment}
              selected={selected.has(comment.id)}
              busy={busy}
              onToggle={() => toggle(comment.id)}
              onAction={(action) => apply([comment.id], action)}
              onChanged={refresh}
            />
          ))}
        </ul>
      )}
      {list.hasNextPage ? (
        <button
          type="button"
          className="btn btn-sm self-center"
          disabled={list.isFetchingNextPage}
          onClick={() => void list.fetchNextPage()}
        >
          Load more
        </button>
      ) : null}
    </div>
  )
}

function CommentCard({
  comment,
  selected,
  busy,
  onToggle,
  onAction,
  onChanged,
}: {
  comment: QueuedComment
  selected: boolean
  busy: boolean
  onToggle: () => void
  onAction: (action: Action) => void
  onChanged: () => Promise<void>
}) {
  const { api } = useAdmin()
  const editId = useId()
  const replyId = useId()
  const [mode, setMode] = useState<'view' | 'edit' | 'reply'>('view')
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [replied, setReplied] = useState(false)

  const open = (next: 'edit' | 'reply') => {
    setMode(next)
    setText(next === 'edit' ? comment.content : '')
    setError(null)
    setReplied(false)
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const content = text.trim()
    if (!content) return
    setSaving(true)
    setError(null)
    try {
      if (mode === 'edit') {
        await call(
          api.client.api.comments[':id'].$patch({ param: { id: comment.id }, json: { content } }),
        )
      } else {
        // A moderator's own reply is approved straight away.
        await call(
          api.client.api.comments.$post({
            json: { postId: comment.postId, parentId: comment.id, content },
          }),
        )
        setReplied(true)
      }
      setMode('view')
      await onChanged()
    } catch (failure) {
      setError(describeError(failure))
    } finally {
      setSaving(false)
    }
  }

  return (
    <li className="card bg-base-100 shadow-sm">
      <article className="card-body gap-2 p-4" aria-label={`Comment by ${comment.authorName}`}>
        <div className="flex flex-wrap items-start gap-3">
          <input
            type="checkbox"
            className="checkbox checkbox-sm mt-1"
            aria-label={`Select the comment by ${comment.authorName}`}
            checked={selected}
            onChange={onToggle}
          />
          <div className="min-w-0 flex-1">
            <p className="font-medium">
              {comment.authorName}
              {comment.authorEmail ? (
                <span className="ms-2 text-sm font-normal opacity-70">{comment.authorEmail}</span>
              ) : null}
            </p>
            <p className="text-xs opacity-70">
              {formatDate(comment.createdAt)}
              {comment.ipAddress ? ` · ${comment.ipAddress}` : ''}
              {comment.authorUrl ? (
                <>
                  {' · '}
                  <a
                    href={comment.authorUrl}
                    className="link"
                    rel="nofollow noopener noreferrer"
                    target="_blank"
                  >
                    {comment.authorUrl}
                  </a>
                </>
              ) : null}
            </p>
            <p className="text-xs">
              On{' '}
              <Link
                to="/content/$type/edit"
                params={{ type: comment.postType }}
                search={{ id: comment.postId }}
                className="link"
              >
                {comment.postTitle || '(no title)'}
              </Link>
            </p>
          </div>
        </div>

        {mode === 'view' ? (
          <p className="whitespace-pre-wrap break-words">{comment.content}</p>
        ) : (
          <form onSubmit={submit} className="flex flex-col gap-2">
            <label className="text-sm font-medium" htmlFor={mode === 'edit' ? editId : replyId}>
              {mode === 'edit' ? 'Edit comment' : `Reply to ${comment.authorName}`}
            </label>
            <textarea
              id={mode === 'edit' ? editId : replyId}
              className="textarea w-full"
              rows={3}
              maxLength={10_000}
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
            <div className="flex gap-2">
              <button
                type="submit"
                className="btn btn-primary btn-sm"
                disabled={saving || !text.trim()}
              >
                {mode === 'edit' ? 'Save' : 'Post reply'}
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setMode('view')}
              >
                Cancel
              </button>
            </div>
          </form>
        )}
        {error ? <ErrorAlert>{error}</ErrorAlert> : null}
        {replied ? (
          <p role="status" className="text-sm text-success">
            Reply posted.
          </p>
        ) : null}

        {mode === 'view' ? (
          <div className="flex flex-wrap gap-1">
            {actionsFor(comment.status).map((action) => (
              <button
                key={action.label}
                type="button"
                className={`btn btn-ghost btn-xs ${'remove' in action ? 'text-error' : ''}`}
                disabled={busy}
                onClick={() => onAction(action)}
              >
                {action.label}
              </button>
            ))}
            {comment.status !== 'trash' ? (
              <button type="button" className="btn btn-ghost btn-xs" onClick={() => open('edit')}>
                Edit
              </button>
            ) : null}
            {/* Replies hang off visible comments only, as the server requires. */}
            {comment.status === 'approved' ? (
              <button type="button" className="btn btn-ghost btn-xs" onClick={() => open('reply')}>
                Reply
              </button>
            ) : null}
          </div>
        ) : null}
      </article>
    </li>
  )
}
