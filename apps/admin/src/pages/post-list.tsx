import type { PostStatus } from '@funa-cms/shared'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'
import { ExternalLink, FileText, Newspaper, Plus, Search } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { call, describeError } from '../api'
import { ErrorAlert } from '../components/form'
import { EmptyState, Loading, PageHeader, TableCard, Toolbar } from '../components/page'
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

  if (!me || !types) return <Loading />
  if (!postType) {
    return (
      <PageHeader
        title="Unknown content type"
        description="There’s no content type at this address."
        actions={
          <Link to="/" className="btn btn-sm">
            Back to the dashboard
          </Link>
        }
      />
    )
  }

  const submitSearch = (event: FormEvent) => {
    event.preventDefault()
    void navigate({ search: withFilters(search, { search: text.trim() || undefined }) })
  }
  const items = list.data?.pages.flatMap((page) => page.items) ?? []
  const canCreate = hasCapability(me, 'post.create')
  const plural = postType.labels.plural.toLowerCase()
  const singular = postType.labels.singular.toLowerCase()
  const filtered = Boolean(search.search || search.status || search.mine)
  const newLink = canCreate ? (
    <Link to="/content/$type/edit" params={{ type }} search={{}} className="btn btn-primary btn-sm">
      <Plus size={16} aria-hidden="true" />
      New {singular}
    </Link>
  ) : null

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        module={type === 'page' ? 'pages' : 'posts'}
        title={postType.labels.plural}
        description={
          type === 'post'
            ? 'Articles and news, written, scheduled and published from here.'
            : type === 'page'
              ? 'The pages that stay put, such as About and Contact.'
              : `Every one of the site’s ${plural}.`
        }
        actions={newLink}
      />

      <Toolbar>
        <div
          role="tablist"
          aria-label="Status"
          className="tabs tabs-box tabs-sm max-w-full overflow-x-auto"
        >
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
            <label className="sr-only" htmlFor="post-search">
              Search titles
            </label>
            <span className="input input-sm w-44 sm:w-56">
              <Search size={14} className="shrink-0 opacity-50" aria-hidden="true" />
              <input
                id="post-search"
                type="search"
                placeholder="Search titles"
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

      <TableCard>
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
                  <div className="flex items-center gap-3">
                    <span
                      aria-hidden="true"
                      className="grid size-8 shrink-0 place-items-center rounded-lg bg-base-200 text-base-content/70"
                    >
                      {type === 'page' ? <FileText size={15} /> : <Newspaper size={15} />}
                    </span>
                    <div className="flex min-w-0 flex-col">
                      <Link
                        to="/content/$type/edit"
                        params={{ type }}
                        search={{ id: post.id }}
                        className="link link-hover truncate font-medium"
                      >
                        {post.title || '(no title)'}
                      </Link>
                      {post.status === 'published' && post.path ? (
                        <a
                          href={post.path}
                          target="_blank"
                          rel="noopener"
                          className="link link-hover inline-flex items-center gap-1 self-start text-xs opacity-60"
                          aria-label={`View “${post.title || '(no title)'}” on the site`}
                        >
                          {post.path}
                          <ExternalLink size={11} aria-hidden="true" />
                        </a>
                      ) : null}
                    </div>
                  </div>
                </td>
                <td>
                  <StatusBadge status={post.status} />
                </td>
                <td className="whitespace-nowrap">{post.authorName}</td>
                <td className="whitespace-nowrap text-sm opacity-70">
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
                <td colSpan={4}>
                  <EmptyState
                    icon={type === 'page' ? FileText : Newspaper}
                    title={filtered ? `No ${plural} match.` : `No ${plural} yet.`}
                    action={filtered ? null : newLink}
                  >
                    {filtered
                      ? 'Try another status or search, or clear the filters.'
                      : `Once you write one, your ${plural} are listed here.`}
                  </EmptyState>
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </TableCard>
      {list.isLoading ? <Loading /> : null}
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
