import { type Actor, canDeletePost, canPublishPost, type PostStatus } from '@funa-cms/shared'
import { useState } from 'react'
import { ErrorAlert } from '../components/form'
import { Dialog, formatDate, Panel, StatusBadge } from '../components/ui'
import type { PostEditorState, SaveIntent } from './use-post-editor'

/** `datetime-local` wants local time without a zone, such as 2026-11-08T14:30. */
const toLocalInput = (date: Date) => {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
  return local.toISOString().slice(0, 16)
}

interface PublishPanelProps {
  editor: PostEditorState
  actor: Actor
  canEdit: boolean
  /** The post type's name in lower case, such as "post" or "page". */
  noun: string
  onDelete: () => Promise<void>
}

export function PublishPanel({ editor, actor, canEdit, noun, onDelete }: PublishPanelProps) {
  const { saved, saveState, dirty, error, save } = editor
  const status: PostStatus = saved?.status ?? 'draft'
  const target = saved ?? { authorId: actor.id, status: 'draft' as const }
  const canPublish = canEdit && canPublishPost(actor, target)
  const canDelete = saved !== null && canDeletePost(actor, saved)

  const [scheduling, setScheduling] = useState(false)
  const [when, setWhen] = useState(() => toLocalInput(new Date(Date.now() + 60 * 60_000)))
  const [problem, setProblem] = useState<string | null>(null)
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const busy = saveState === 'saving' || deleting

  const run = async (intent: SaveIntent) => {
    setProblem(null)
    await save(intent)
  }

  /** Republishing keeps the original date, as readers and feeds already know it. */
  const publishNow = () => {
    const previous = saved?.publishedAt ? new Date(saved.publishedAt) : null
    const publishedAt =
      previous && previous.getTime() <= Date.now()
        ? previous.toISOString()
        : new Date().toISOString()
    return run({ status: 'published', publishedAt })
  }

  const schedule = () => {
    const date = new Date(when)
    if (Number.isNaN(date.getTime()) || date.getTime() <= Date.now()) {
      setProblem('Choose a time in the future')
      return
    }
    return run({ status: 'scheduled', publishedAt: date.toISOString() })
  }

  const saveLabel =
    saveState === 'saving'
      ? 'Saving…'
      : dirty
        ? 'Unsaved changes'
        : saved
          ? 'All changes saved'
          : 'Not saved yet'

  return (
    <Panel title="Publish">
      <div className="flex items-center justify-between gap-2 text-sm">
        <StatusBadge status={status} />
        <span aria-live="polite" className="opacity-70">
          {saveLabel}
        </span>
      </div>
      {saved?.publishedAt && (status === 'published' || status === 'scheduled') ? (
        <p className="text-xs opacity-70">
          {status === 'scheduled' ? 'Goes live' : 'Published'} {formatDate(saved.publishedAt)}
        </p>
      ) : null}
      {saved?.path ? (
        status === 'published' ? (
          <a href={saved.path} target="_blank" rel="noopener" className="link text-sm">
            View {noun} on the site
          </a>
        ) : (
          <p className="text-xs opacity-70">
            Will be at <span className="font-mono break-all">{saved.path}</span>
          </p>
        )
      ) : null}
      {error ? <ErrorAlert>{error.message}</ErrorAlert> : null}
      {problem ? <ErrorAlert>{problem}</ErrorAlert> : null}

      {!canEdit ? (
        <p className="text-sm opacity-70">You can read this post but not change it.</p>
      ) : (
        <div className="flex flex-col gap-2">
          {status === 'published' || status === 'scheduled' ? (
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || !dirty}
              onClick={() => run({})}
            >
              Update
            </button>
          ) : (
            <button
              type="button"
              className="btn"
              disabled={busy || (!dirty && saved !== null)}
              onClick={() => run({})}
            >
              {status === 'pending' ? 'Save' : 'Save draft'}
            </button>
          )}

          {canPublish && status !== 'published' ? (
            <>
              <label className="label cursor-pointer justify-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="checkbox checkbox-sm"
                  checked={scheduling}
                  onChange={(event) => setScheduling(event.target.checked)}
                />
                Publish later
              </label>
              {scheduling ? (
                <>
                  <label className="text-sm" htmlFor="publish-at">
                    Publish at (your time zone)
                  </label>
                  <input
                    id="publish-at"
                    type="datetime-local"
                    className="input input-sm w-full"
                    value={when}
                    onChange={(event) => setWhen(event.target.value)}
                  />
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={busy}
                    onClick={schedule}
                  >
                    {status === 'scheduled' ? 'Reschedule' : 'Schedule'}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busy}
                  onClick={publishNow}
                >
                  {status === 'scheduled' ? 'Publish now' : 'Publish'}
                </button>
              )}
            </>
          ) : null}

          {!canPublish && status === 'draft' ? (
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() => run({ status: 'pending' })}
            >
              Submit for review
            </button>
          ) : null}

          {status === 'pending' || status === 'scheduled' || status === 'published' ? (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={busy}
              onClick={() => run({ status: 'draft' })}
            >
              {status === 'published'
                ? 'Switch to draft'
                : status === 'scheduled'
                  ? 'Unschedule'
                  : 'Move back to draft'}
            </button>
          ) : null}
          {canPublish && status === 'published' ? (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={busy}
              onClick={() => run({ status: 'archived' })}
            >
              Archive
            </button>
          ) : null}
        </div>
      )}

      {canDelete ? (
        <button
          type="button"
          className="btn btn-ghost btn-sm text-error"
          disabled={busy}
          onClick={() => setConfirmingDelete(true)}
        >
          Delete permanently
        </button>
      ) : null}

      <Dialog
        open={confirmingDelete}
        title="Delete this post?"
        onClose={() => setConfirmingDelete(false)}
        actions={
          <>
            <button type="button" className="btn" onClick={() => setConfirmingDelete(false)}>
              Keep it
            </button>
            <button
              type="button"
              className="btn btn-error"
              disabled={deleting}
              onClick={async () => {
                setDeleting(true)
                try {
                  await onDelete()
                } finally {
                  setDeleting(false)
                  setConfirmingDelete(false)
                }
              }}
            >
              Delete permanently
            </button>
          </>
        }
      >
        <p>The post and its whole history are removed. This can’t be undone.</p>
      </Dialog>
    </Panel>
  )
}
