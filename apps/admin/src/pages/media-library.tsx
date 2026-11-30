import { type MediaKind, mediaKinds } from '@funa-cms/shared'
import { useQuery } from '@tanstack/react-query'
import { getRouteApi } from '@tanstack/react-router'
import { Image, Search } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { describeError } from '../api'
import { ErrorAlert } from '../components/form'
import { EmptyState, Loading, NoAccess, PageHeader, Toolbar } from '../components/page'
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

  if (!me) return <Loading />
  if (!canBrowseMedia(me)) {
    return (
      <NoAccess module="media" title="Media">
        Your role doesn’t include the media library.
      </NoAccess>
    )
  }

  const items = list.data?.pages.flatMap((page) => page.items) ?? []
  const filtered = search.kind || search.search || search.mine
  const submitSearch = (event: FormEvent) => {
    event.preventDefault()
    void navigate({ search: withFilters(search, { search: text.trim() || undefined }) })
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        module="media"
        title="Media"
        description="Images, video, audio and documents, ready to use anywhere on the site."
      />
      {hasCapability(me, 'media.upload') ? <UploadZone /> : null}

      <Toolbar>
        <div
          role="tablist"
          aria-label="Kind"
          className="tabs tabs-box tabs-sm max-w-full overflow-x-auto"
        >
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
          <form onSubmit={submitSearch} className="flex flex-wrap items-center gap-2">
            <label className="label cursor-pointer gap-2 px-1 text-sm">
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
            <span className="input input-sm w-44 sm:w-56">
              <Search size={14} className="shrink-0 opacity-50" aria-hidden="true" />
              <input
                id="media-search"
                type="search"
                placeholder="Name or alt text"
                maxLength={100}
                value={text}
                onChange={(event) => setText(event.target.value)}
              />
            </span>
            <button type="submit" className="btn btn-sm">
              Search
            </button>
          </form>
        </search>
      </Toolbar>

      {list.error ? <ErrorAlert>{describeError(list.error)}</ErrorAlert> : null}
      {list.isLoading ? (
        <Loading />
      ) : items.length === 0 ? (
        <div className="card bg-base-100">
          <EmptyState icon={Image} title={filtered ? 'Nothing matches.' : 'No media yet.'}>
            {filtered
              ? 'Try another kind or search, or clear the filters.'
              : 'Files you upload are kept here, ready to add to posts and pages.'}
          </EmptyState>
        </div>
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
