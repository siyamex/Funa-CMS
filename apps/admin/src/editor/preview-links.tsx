import { PREVIEW_LINK_DEFAULT_DAYS } from '@funa-cms/shared'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useId, useState } from 'react'
import { call, describeError } from '../api'
import { ErrorAlert } from '../components/form'
import { useAdmin } from '../context'

const LENGTHS = [
  { days: 1, label: 'A day' },
  { days: PREVIEW_LINK_DEFAULT_DAYS, label: 'A week' },
  { days: 30, label: 'A month' },
] as const

const until = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

/**
 * Private links to a post that isn't public yet: whoever has one sees the post as last saved, as the
 * site would show it, without signing in. Each lasts a while, and can be stopped at once.
 */
export function PreviewLinksPanel({
  postId,
  noun,
  unsaved,
}: {
  postId: string
  noun: string
  /** Changes not yet saved, which a link won't show until they are. */
  unsaved: boolean
}) {
  const { api } = useAdmin()
  const queryClient = useQueryClient()
  const lengthId = useId()
  const [days, setDays] = useState<number>(PREVIEW_LINK_DEFAULT_DAYS)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState<string | null>(null)
  const queryKey = ['preview-links', postId]
  const links = useQuery({
    queryKey,
    queryFn: async () =>
      (await call(api.client.api.posts[':id']['preview-links'].$get({ param: { id: postId } })))
        .items,
  })

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true)
    setError(null)
    try {
      await work()
      await queryClient.invalidateQueries({ queryKey })
    } catch (failure) {
      setError(describeError(failure))
    } finally {
      setBusy(false)
    }
  }
  const create = () =>
    run(() =>
      call(
        api.client.api.posts[':id']['preview-links'].$post({
          param: { id: postId },
          json: { days },
        }),
      ),
    )
  const stop = (token: string) =>
    run(() =>
      call(
        api.client.api.posts[':id']['preview-links'][':token'].$delete({
          param: { id: postId, token },
        }),
      ),
    )
  const copy = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url)
      setCopied(url)
    } catch {
      setError('Your browser didn’t allow copying. Select the link and copy it yourself.')
    }
  }

  return (
    <section className="card bg-base-100 shadow-sm" aria-label="Share a preview">
      <div className="card-body gap-3 p-4">
        <h2 className="text-sm font-semibold">Share a preview</h2>
        <p className="text-xs opacity-70">
          Anyone with the link sees this {noun} as it was last saved, as the site will show it,
          without signing in. Search engines are told to leave it alone.
        </p>
        {unsaved ? (
          <p className="text-xs text-warning">Save to include your latest changes.</p>
        ) : null}
        <div className="flex items-end gap-2">
          <div className="flex flex-col gap-1">
            <label htmlFor={lengthId} className="text-xs font-medium">
              Lasts
            </label>
            <select
              id={lengthId}
              className="select select-sm"
              value={days}
              onChange={(event) => setDays(Number(event.target.value))}
            >
              {LENGTHS.map((length) => (
                <option key={length.days} value={length.days}>
                  {length.label}
                </option>
              ))}
            </select>
          </div>
          <button type="button" className="btn btn-sm" disabled={busy} onClick={create}>
            Create a link
          </button>
        </div>
        {error ? <ErrorAlert>{error}</ErrorAlert> : null}
        {links.error ? <ErrorAlert>{describeError(links.error)}</ErrorAlert> : null}
        {links.data && links.data.length > 0 ? (
          <ul className="flex flex-col gap-3" aria-label="Preview links">
            {links.data.map((link) => (
              <li key={link.token} className="flex flex-col gap-1">
                <input
                  className="input input-sm w-full font-mono text-xs"
                  readOnly
                  value={link.url}
                  aria-label={`Preview link, until ${until(link.expiresAt)}`}
                  onFocus={(event) => event.currentTarget.select()}
                />
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="opacity-70">Until {until(link.expiresAt)}</span>
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs"
                    onClick={() => void copy(link.url)}
                  >
                    {copied === link.url ? 'Copied' : 'Copy'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs text-error"
                    disabled={busy}
                    onClick={() => stop(link.token)}
                  >
                    Stop sharing
                  </button>
                </div>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </section>
  )
}
