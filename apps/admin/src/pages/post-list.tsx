import type { PostStatus } from '@funa-cms/shared'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'
import { type FormEvent, useState } from 'react'
import { call, describeError } from '../api'
import { ErrorAlert } from '../components/form'
import { formatDate, StatusBadge, statusLabels } from '../components/ui'
import { useAdmin } from '../context'
import { hasCapability, meQuery, postTypesQuery } from '../queries'

const route = getRouteApi('/authed/content/$type')

const PAGE_SIZE = 20

type ListSearch = ReturnType<typeof route.useSearch>

/** The router wants absent filters left out, not set to undefined. */
const withFilters = (base: ListSearch, changes: Record<string, unknown>): ListSearch =>
  Object.fromEntries(
    Object.entries({ ...base, ...changes }).filter(([, value]) => value !== undefined),
  ) as ListSearch
const tabs: (PostStatus | undefined)[] = [
  undefined,
  'published',
  'draft',
  'pending',
  'scheduled',
  'archived',
]

export function PostListPage() {
  const { api } = useAdmin()
  const { type } = route.useParams()
  const search = route.useSearch()
  const navigate = route.useNavigate()
  const { data: me } = useQuery(meQuery(api))
  const { data: types } = useQuery(postTypesQuery(api))
  const [text, setText] = useState(search.search ?? '')
  const postType = types?.find((item) => item.slug === type)

  const list = useInfiniteQuery({
    queryKey: ['posts', type, search.status ?? null, search.search ?? null, search.mine ?? false],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      call(
        api.client.api.posts.$get({
          query: {
            type,
            // Lists of drafts are ordered by when they changed. Published ones by their date.
            order:
              search.status === 'published' || search.status === 'scheduled'
                ? 'published'
                : 'updated',
            limit: String(PAGE_SIZE),
            ...(search.status ? { status: search.status } : {}),
            ...(search.search ? { search: search.search } : {}),
            ...(search.mine && me ? { author: me.id } : {}),
            ...(pageParam ? { cursor: pageParam } : {}),
          },
        }),
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    enabled: me !== undefined && postType !== undefined,
  })

  if (!me || !types)
    return <span className="loading loading-dots" role="progressbar" aria-label="Loading" />
  if (!postType) {
    return (
      <div className="flex flex-col gap-4">
        <h1 className="text-2xl font-semibold">Unknown content type</h1>
        <Link to="/" className="link">
          Back to the dashboard
        </Link>
      </div>
    )
  }

  const submitSearch = (event: FormEvent) => {
    event.preventDefault()
    void navigate({ search: withFilters(search, { search: text.trim() || undefined }) })
  }
  const items = list.data?.pages.flatMap((page) => page.items) ?? []
  const canCreate = hasCapability(me, 'post.create')

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold">{postType.labels.plural}</h1>
        {canCreate ? (
          <Link
            to="/content/$type/edit"
            params={{ type }}
            search={{}}
            className="btn btn-primary btn-sm"
          >
            New {postType.labels.singular.toLowerCase()}
          </Link>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="tablist" aria-label="Status" className="tabs tabs-box tabs-sm">
          {tabs.map((status) => (
            <Link
              key={status ?? 'all'}
              role="tab"
              aria-selected={search.status === status}
              className={`tab ${search.status === status ? 'tab-active' : ''}`}
              to="/content/$type"
              params={{ type }}
              search={withFilters(search, { status })}
            >
              {status ? statusLabels[status] : 'All'}
            </Link>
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
            <label className="sr-only" htmlFor="post-search">
              Search titles
            </label>
            <input
              id="post-search"
              type="search"
              className="input input-sm"
              placeholder="Search titles"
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

      <div className="overflow-x-auto rounded-box bg-base-100 shadow-sm">
        <table className="table">
          <thead>
            <tr>
              <th scope="col">Title</th>
              <th scope="col">Status</th>
              <th scope="col">Author</th>
              <th scope="col">Date</th>
            </tr>
          </thead>
          <tbody>
            {items.map((post) => (
              <tr key={post.id}>
                <td>
                  <Link
                    to="/content/$type/edit"
                    params={{ type }}
                    search={{ id: post.id }}
                    className="link link-hover font-medium"
                  >
                    {post.title || '(no title)'}
                  </Link>
                  {post.status === 'published' && post.path ? (
                    <a
                      href={post.path}
                      target="_blank"
                      rel="noopener"
                      className="link link-hover ms-3 text-sm opacity-70"
                      aria-label={`View “${post.title || '(no title)'}” on the site`}
                    >
                      View
                    </a>
                  ) : null}
                </td>
                <td>
                  <StatusBadge status={post.status} />
                </td>
                <td>{post.authorName}</td>
                <td className="text-sm opacity-80">
                  {formatDate(
                    post.status === 'published' || post.status === 'scheduled'
                      ? post.publishedAt
                      : post.updatedAt,
                  )}
                </td>
              </tr>
            ))}
            {!list.isLoading && items.length === 0 ? (
              <tr>
                <td colSpan={4} className="py-8 text-center opacity-70">
                  {search.search || search.status || search.mine
                    ? `No ${postType.labels.plural.toLowerCase()} match.`
                    : `No ${postType.labels.plural.toLowerCase()} yet.`}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      {list.isLoading ? (
        <span className="loading loading-dots" role="progressbar" aria-label="Loading" />
      ) : null}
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
    </div>
  )
}
