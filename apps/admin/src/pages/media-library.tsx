import { type MediaKind, mediaKinds } from '@funa-cms/shared'
import { useQuery } from '@tanstack/react-query'
import { getRouteApi } from '@tanstack/react-router'
import { type FormEvent, useState } from 'react'
import { describeError } from '../api'
import { ErrorAlert } from '../components/form'
import { useAdmin } from '../context'
import { MediaGrid, UploadZone } from '../media/components'
import { canBrowseMedia, kindLabels, type MediaItem, useMediaList } from '../media/media'
import { MediaDetails } from '../media/media-details'
import { hasCapability, meQuery } from '../queries'

const route = getRouteApi('/authed/media')

type LibrarySearch = ReturnType<typeof route.useSearch>

/** The router wants absent filters left out, not set to undefined. */
const withFilters = (base: LibrarySearch, changes: Record<string, unknown>): LibrarySearch =>
  Object.fromEntries(
    Object.entries({ ...base, ...changes }).filter(([, value]) => value !== undefined),
  ) as LibrarySearch

export function MediaLibraryPage() {
  const { api } = useAdmin()
  const { data: me } = useQuery(meQuery(api))
  const search = route.useSearch()
  const navigate = route.useNavigate()
  const [text, setText] = useState(search.search ?? '')
  const [open, setOpen] = useState<MediaItem | null>(null)
  const list = useMediaList(api, me, search)

  if (!me) return <span className="loading loading-dots" role="progressbar" aria-label="Loading" />
  if (!canBrowseMedia(me)) {
    return (
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">Media</h1>
        <p>Your role doesn’t include the media library.</p>
      </div>
    )
  }

  const items = list.data?.pages.flatMap((page) => page.items) ?? []
  const filtered = search.kind || search.search || search.mine
  const submitSearch = (event: FormEvent) => {
    event.preventDefault()
    void navigate({ search: withFilters(search, { search: text.trim() || undefined }) })
  }

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-semibold">Media</h1>
      {hasCapability(me, 'media.upload') ? <UploadZone /> : null}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="tablist" aria-label="Kind" className="tabs tabs-box tabs-sm">
          {[undefined, ...mediaKinds].map((kind: MediaKind | undefined) => (
            <button
              key={kind ?? 'all'}
              type="button"
              role="tab"
              aria-selected={search.kind === kind}
              className={`tab ${search.kind === kind ? 'tab-active' : ''}`}
              onClick={() => void navigate({ search: withFilters(search, { kind }) })}
            >
              {kind ? kindLabels[kind] : 'All'}
            </button>
          ))}
        </div>
        <search>
          <form onSubmit={submitSearch} className="flex items-center gap-2">
            <label className="label cursor-pointer gap-2 text-sm">
              <input
                type="checkbox"
                className="checkbox checkbox-sm"
                checked={search.mine ?? false}
                onChange={(event) =>
                  void navigate({
                    search: withFilters(search, { mine: event.target.checked || undefined }),
                  })
                }
              />
              Mine only
            </label>
            <label className="sr-only" htmlFor="media-search">
              Search media
            </label>
            <input
              id="media-search"
              type="search"
              className="input input-sm"
              placeholder="Name or alt text"
              maxLength={100}
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
            <button type="submit" className="btn btn-sm">
              Search
            </button>
          </form>
        </search>
      </div>

      {list.error ? <ErrorAlert>{describeError(list.error)}</ErrorAlert> : null}
      {list.isLoading ? (
        <span className="loading loading-dots" role="progressbar" aria-label="Loading" />
      ) : items.length === 0 ? (
        <p className="py-8 text-center opacity-70">
          {filtered ? 'Nothing matches.' : 'No media yet.'}
        </p>
      ) : (
        <MediaGrid items={items} onOpen={setOpen} />
      )}
      {list.hasNextPage ? (
        <button
          type="button"
          className="btn btn-sm self-center"
          disabled={list.isFetchingNextPage}
          onClick={() => void list.fetchNextPage()}
        >
          {list.isFetchingNextPage ? 'Loading…' : 'Load more'}
        </button>
      ) : null}
      <MediaDetails item={open} onClose={() => setOpen(null)} />
    </div>
  )
}
