import { renderAst } from '@funa-cms/core-sdk/render'
import { type AstDoc, astDocSchema } from '@funa-cms/shared'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { call, describeError } from '../api'
import { ErrorAlert } from '../components/form'
import { Dialog, formatDate } from '../components/ui'
import { useAdmin } from '../context'
import type { Post } from '../queries'

/**
 * Every saved version of the page, newest first, with a look at each as the site draws it and a way
 * to go back to one. Going back saves the old content as a new version on top, so nothing is lost and
 * going back can itself be undone from here.
 */
export function HistoryDialog({
  open,
  onClose,
  postId,
  version,
  canEdit,
  hasUnsaved,
  pageIn,
  onRestored,
}: {
  open: boolean
  onClose: () => void
  /** The saved post, or null for a page that hasn't been saved yet, which has no history. */
  postId: string | null
  version: number
  canEdit: boolean
  hasUnsaved: boolean
  /** Wraps a page's HTML in the canvas's document, so a version looks as it does when editing. */
  pageIn: (html: string) => string
  onRestored: (post: Post) => void
}) {
  const { api } = useAdmin()
  const [viewing, setViewing] = useState<number | null>(null)
  const [restoring, setRestoring] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const list = useQuery({
    queryKey: ['revisions', postId, version],
    queryFn: () =>
      call(
        api.client.api.posts[':id'].revisions.$get({
          param: { id: postId ?? '' },
          query: { limit: '30' },
        }),
      ),
    enabled: open && postId !== null,
  })
  const one = useQuery({
    queryKey: ['revision', postId, viewing],
    queryFn: () =>
      call(
        api.client.api.posts[':id'].revisions[':version'].$get({
          param: { id: postId ?? '', version: String(viewing) },
        }),
      ),
    enabled: open && postId !== null && viewing !== null,
  })

  const parsed = one.data ? astDocSchema.safeParse(one.data.contentAst) : null
  const preview = parsed?.success ? pageIn(renderAst(parsed.data as AstDoc)) : null

  const restore = async () => {
    if (viewing === null || postId === null) return
    setRestoring(true)
    setError(null)
    try {
      const restored = await call(
        api.client.api.posts[':id'].revisions[':version'].restore.$post({
          param: { id: postId, version: String(viewing) },
          json: { version },
        }),
      )
      onRestored(restored)
      setViewing(null)
      onClose()
    } catch (failure) {
      setError(describeError(failure))
    } finally {
      setRestoring(false)
    }
  }

  return (
    <Dialog
      open={open}
      wide
      title="Version history"
      onClose={() => {
        setViewing(null)
        setError(null)
        onClose()
      }}
      actions={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Close
          </button>
          {canEdit && viewing !== null ? (
            <button
              type="button"
              className="btn btn-primary"
              disabled={restoring || !preview}
              onClick={restore}
            >
              Go back to version {viewing}
            </button>
          ) : null}
        </>
      }
    >
      {error ? <ErrorAlert>{error}</ErrorAlert> : null}
      {postId === null ? (
        <p className="text-sm opacity-70">
          Save the page once and its versions will be listed here.
        </p>
      ) : (
        <div className="grid gap-4 md:grid-cols-[14rem_1fr]">
          <ol
            className="flex max-h-[60vh] flex-col gap-1 overflow-y-auto text-sm"
            aria-label="Versions"
          >
            {(list.data?.items ?? []).map((item) => (
              <li key={item.version}>
                <button
                  type="button"
                  aria-current={viewing === item.version ? 'true' : undefined}
                  disabled={item.version === version}
                  onClick={() => setViewing(item.version)}
                  className={`flex w-full flex-col rounded-lg border p-2 text-start disabled:opacity-100 ${
                    viewing === item.version
                      ? 'border-primary bg-primary/5'
                      : 'border-base-content/10 hover:bg-base-content/5'
                  }`}
                >
                  <span>
                    Version {item.version}
                    {item.version === version ? (
                      <span className="badge badge-sm ms-2">Now</span>
                    ) : null}
                  </span>
                  <span className="text-xs opacity-70">
                    {formatDate(item.createdAt)}
                    {item.message ? ` · ${item.message}` : ''}
                  </span>
                </button>
              </li>
            ))}
            {list.isPending ? (
              <span className="loading loading-dots" role="progressbar" aria-label="Loading" />
            ) : null}
          </ol>
          <div className="min-h-64 rounded-lg border border-base-content/10">
            {viewing === null ? (
              <p className="p-4 text-sm opacity-70">Choose a version to see how it looked.</p>
            ) : one.isPending ? (
              <span className="loading loading-dots m-4" role="progressbar" aria-label="Loading" />
            ) : preview ? (
              <iframe
                title={`Version ${viewing}`}
                // No scripts can run in it, so reading the site's stylesheets and fonts is all it gains.
                sandbox="allow-same-origin"
                srcDoc={preview}
                className="h-[60vh] w-full rounded-lg bg-white"
              />
            ) : (
              <p className="p-4 text-sm text-error">That version can’t be shown.</p>
            )}
          </div>
        </div>
      )}
      {hasUnsaved && canEdit && viewing !== null ? (
        <p className="mt-3 text-sm text-warning">
          Going back replaces the changes you haven’t saved.
        </p>
      ) : null}
    </Dialog>
  )
}
