import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Sparkles, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { type AdminApi, describeError, errorFrom } from '../api'
import { useAdmin } from '../context'
import { ErrorAlert } from './form'
import { Dialog } from './ui'

interface SampleStatus {
  added: boolean
  posts: number
  pages: number
  addedAt: string | null
}

const sampleQuery = (api: AdminApi) => ({
  queryKey: ['sample-content'] as const,
  queryFn: async (): Promise<SampleStatus> => {
    const response = await api.request('/api/sample-content')
    if (!response.ok) throw await errorFrom(response)
    return (await response.json()) as SampleStatus
  },
})

/** Adding and removing the sample, and what each did, for both of the places it's offered. */
function useSampleContent() {
  const { api } = useAdmin()
  const queryClient = useQueryClient()
  const status = useQuery(sampleQuery(api))
  const [busy, setBusy] = useState<'adding' | 'removing' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)

  const run = async (method: 'POST' | 'DELETE') => {
    setBusy(method === 'POST' ? 'adding' : 'removing')
    setError(null)
    setDone(null)
    try {
      const response = await api.request('/api/sample-content', { method })
      if (!response.ok) throw await errorFrom(response)
      const result = (await response.json()) as { posts: number; pages: number; menus: string[] }
      const menus =
        result.menus.length === 0
          ? ''
          : ` The ${result.menus.map((menu) => (menu === 'primary' ? 'main' : menu)).join(' and ')} menu${result.menus.length > 1 ? 's were' : ' was'} ${method === 'POST' ? 'filled' : 'emptied'} too.`
      setDone(
        method === 'POST'
          ? `Added ${result.posts} articles and ${result.pages} pages.${menus}`
          : `Removed ${result.posts} articles and ${result.pages} pages.${menus}`,
      )
      // Lists, menus and counts all over the admin have changed.
      await queryClient.invalidateQueries()
    } catch (failure) {
      setError(describeError(failure))
    } finally {
      setBusy(null)
    }
  }
  return { status, busy, error, done, add: () => run('POST'), remove: () => run('DELETE') }
}

function RemoveDialog({
  open,
  onClose,
  onRemove,
}: {
  open: boolean
  onClose: () => void
  onRemove: () => void
}) {
  return (
    <Dialog
      open={open}
      title="Remove the sample content?"
      onClose={onClose}
      actions={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Keep it
          </button>
          <button type="button" className="btn btn-error" onClick={onRemove}>
            Remove it
          </button>
        </>
      }
    >
      <p>
        Its articles, pages, and the categories and tags made for it are deleted, along with any
        comments on them. Your own posts, pages and categories stay, and so does any menu you’ve
        changed since.
      </p>
    </Dialog>
  )
}

/** A card on the Import page: what the sample is, and the button to add or remove it. */
export function SampleContentCard() {
  const { status, busy, error, done, add, remove } = useSampleContent()
  const [confirming, setConfirming] = useState(false)
  const added = status.data?.added ?? false
  return (
    <section
      aria-labelledby="sample-heading"
      className="card flex flex-col gap-4 bg-base-100 p-5 sm:p-6"
    >
      <div className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary"
        >
          <Sparkles size={18} />
        </span>
        <div>
          <h2 id="sample-heading" className="text-base font-semibold">
            Sample content
          </h2>
          <p className="mt-0.5 text-sm opacity-70">
            A demo site to try themes with: 12 articles in 5 categories, with tags; About, Our team,
            Services and Contact pages; and menus, where the site has none yet. Everything it adds
            is removed again in one click.
          </p>
        </div>
      </div>
      {status.isError ? <ErrorAlert>{describeError(status.error)}</ErrorAlert> : null}
      {error ? <ErrorAlert>{error}</ErrorAlert> : null}
      {done ? (
        <p role="status" className="alert alert-success alert-soft text-sm">
          {done}
        </p>
      ) : null}
      {added && status.data ? (
        <p className="text-sm">
          On the site now: {status.data.posts} articles and {status.data.pages} pages.
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {added ? (
          <button
            type="button"
            className="btn btn-sm"
            disabled={busy !== null}
            onClick={() => setConfirming(true)}
          >
            <Trash2 size={14} aria-hidden="true" />
            {busy === 'removing' ? 'Removing…' : 'Remove the sample content'}
          </button>
        ) : (
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={busy !== null || status.isPending}
            onClick={() => void add()}
          >
            <Sparkles size={14} aria-hidden="true" />
            {busy === 'adding' ? 'Adding…' : 'Add sample content'}
          </button>
        )}
      </div>
      <RemoveDialog
        open={confirming}
        onClose={() => setConfirming(false)}
        onRemove={() => {
          setConfirming(false)
          void remove()
        }}
      />
    </section>
  )
}

/** A line on the themes page offering the sample, while the site has none of it. */
export function SampleContentHint() {
  const { status, busy, error, done, add } = useSampleContent()
  if (status.isPending || status.isError) return null
  if (status.data.added && !done) return null
  return (
    <div className="flex flex-col gap-2 rounded-box border border-primary/20 bg-primary/5 p-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-start gap-3">
        <Sparkles size={18} aria-hidden="true" className="mt-0.5 shrink-0 text-primary" />
        <p className="text-sm">
          {done ? (
            <span role="status">
              {done} Remove it any time under{' '}
              <Link to="/import" className="link">
                Import and export
              </Link>
              .
            </span>
          ) : (
            <>
              <span className="font-semibold">See the themes with content in them.</span> Add a demo
              site of articles, pages and menus, and remove it again in one click.
            </>
          )}
        </p>
      </div>
      {done ? null : (
        <button
          type="button"
          className="btn btn-primary btn-sm shrink-0"
          disabled={busy !== null}
          onClick={() => void add()}
        >
          {busy === 'adding' ? 'Adding…' : 'Add sample content'}
        </button>
      )}
      {error ? <ErrorAlert>{error}</ErrorAlert> : null}
    </div>
  )
}
