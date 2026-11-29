import { Slot } from '@funa-cms/core-sdk/react'
import { type MediaKind, mediaKinds, type PostStatus } from '@funa-cms/shared'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { ArrowRight, ExternalLink, FileText, Newspaper, Plus } from 'lucide-react'
import type { ReactNode } from 'react'
import { call } from '../api'
import { ModuleIcon, type ModuleName } from '../components/module-icon'
import { useAdmin } from '../context'
import { ActivityChart, type Series } from '../dashboard/activity-chart'
import {
  commentActivityQuery,
  contentQuery,
  countByWeek,
  countLabel,
  lastWeeks,
  messageActivityQuery,
  peopleQuery,
  storageQuery,
} from '../dashboard/data'
import { canBrowseMedia, formatBytes, kindLabels } from '../media/media'
import {
  commentCountsQuery,
  hasCapability,
  type Me,
  meQuery,
  publicSettingsQuery,
  roleLabels,
} from '../queries'

/** "1 draft", "3 drafts". */
const plural = (count: number, one: string) =>
  `${count.toLocaleString()} ${count === 1 ? one : `${one}s`}`

const relative = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })

/** "3 hours ago", "yesterday": how long since, in the reader's language. */
export function timeAgo(value: string | Date, now = Date.now()): string {
  const seconds = Math.round((new Date(value).getTime() - now) / 1000)
  const steps: [Intl.RelativeTimeFormatUnit, number][] = [
    ['year', 31_536_000],
    ['month', 2_592_000],
    ['week', 604_800],
    ['day', 86_400],
    ['hour', 3600],
    ['minute', 60],
  ]
  for (const [unit, size] of steps) {
    if (Math.abs(seconds) >= size) return relative.format(Math.round(seconds / size), unit)
  }
  return relative.format(0, 'second')
}

function greeting(hour: number) {
  if (hour < 5) return 'Good evening'
  if (hour < 12) return 'Good morning'
  if (hour < 18) return 'Good afternoon'
  return 'Good evening'
}

const statusRows: { status: PostStatus; label: string }[] = [
  { status: 'published', label: 'Published' },
  { status: 'draft', label: 'Drafts' },
  { status: 'pending', label: 'Waiting for review' },
  { status: 'scheduled', label: 'Scheduled' },
  { status: 'archived', label: 'Archived' },
]

/**
 * The first page after signing in: a greeting, how much there is of everything, what's been happening
 * over the last twelve weeks, and what's waiting. Every number is counted from the site's own lists,
 * and each part shows only to those whose role can open what it counts.
 */
export function Dashboard() {
  const { api } = useAdmin()
  const { data: me } = useQuery(meQuery(api))
  if (!me) return null
  return <DashboardFor me={me} />
}

function DashboardFor({ me }: { me: Me }) {
  const { api } = useAdmin()
  const can = (capability: Parameters<typeof hasCapability>[1]) => hasCapability(me, capability)
  const writes = can('post.create')
  const moderates = can('comment.moderate')
  const handlesForms = can('form.manage')
  const browsesMedia = canBrowseMedia(me)
  const readsPeople = can('user.read')

  const weeks = lastWeeks(new Date())
  const since = weeks[0] ?? new Date()
  const { data: settings } = useQuery(publicSettingsQuery(api))
  const posts = useQuery({ ...contentQuery(api, 'post', me.id), enabled: writes })
  const pages = useQuery({ ...contentQuery(api, 'page', me.id), enabled: writes })
  const counts = useQuery({ ...commentCountsQuery(api), enabled: moderates })
  const comments = useQuery({ ...commentActivityQuery(api, since), enabled: moderates })
  const inbox = useQuery({
    queryKey: ['forms'],
    queryFn: () => call(api.client.api.forms.$get()),
    enabled: handlesForms,
  })
  const messages = useQuery({ ...messageActivityQuery(api, since), enabled: handlesForms })
  const storage = useQuery({ ...storageQuery(api), enabled: browsesMedia })
  const people = useQuery({ ...peopleQuery(api), enabled: readsPeople })

  const firstName = (me.name || me.email).split(/[\s@]/)[0] ?? ''
  const unread = (inbox.data?.items ?? []).reduce((sum, form) => sum + form.unread, 0)
  const received = (inbox.data?.items ?? []).reduce((sum, form) => sum + form.total, 0)

  const series: Series[] = []
  if (writes && posts.data) {
    series.push({
      key: 'posts',
      label: 'Posts published',
      slot: 1,
      values: countByWeek(posts.data.published, weeks),
    })
  }
  if (moderates && comments.data) {
    series.push({
      key: 'comments',
      label: 'Comments',
      slot: 2,
      values: countByWeek(comments.data.dates, weeks),
    })
  }
  if (handlesForms && messages.data) {
    series.push({
      key: 'messages',
      label: 'Form messages',
      slot: 3,
      values: countByWeek(messages.data.dates, weeks),
    })
  }
  const chartLoading =
    (writes && posts.isPending) ||
    (moderates && comments.isPending) ||
    (handlesForms && messages.isPending)
  const partial = [posts.data, comments.data, messages.data].some(
    (each) => each !== undefined && !each.complete,
  )

  const statuses = statusRows.map((row) => ({
    ...row,
    count: (posts.data?.byStatus[row.status] ?? 0) + (pages.data?.byStatus[row.status] ?? 0),
  }))
  const drafts = [
    ...(posts.data?.drafts ?? []).map((draft) => ({ ...draft, type: 'post' })),
    ...(pages.data?.drafts ?? []).map((draft) => ({ ...draft, type: 'page' })),
  ]
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, 5)

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm opacity-60">
            {new Intl.DateTimeFormat(undefined, { dateStyle: 'full' }).format(new Date())}
          </p>
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Dashboard</h1>
          <p className="mt-1 opacity-70">
            {greeting(new Date().getHours())}
            {firstName ? `, ${firstName}` : ''}. Signed in as {me.name || me.email},{' '}
            {roleLabels[me.role]}.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {writes ? (
            <>
              <Link
                to="/content/$type/edit"
                params={{ type: 'post' }}
                search={{}}
                className="btn btn-primary btn-sm"
              >
                <Plus size={16} aria-hidden="true" />
                Write a post
              </Link>
              <Link
                to="/content/$type/edit"
                params={{ type: 'page' }}
                search={{}}
                className="btn btn-sm"
              >
                <FileText size={16} aria-hidden="true" />
                New page
              </Link>
            </>
          ) : null}
          {settings?.site.url ? (
            <a
              href={settings.site.url}
              target="_blank"
              rel="noopener"
              className="btn btn-ghost btn-sm"
            >
              <ExternalLink size={16} aria-hidden="true" />
              Visit site
            </a>
          ) : null}
        </div>
      </header>

      <section
        aria-label="At a glance"
        className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6"
      >
        {writes ? (
          <>
            <Tile
              module="posts"
              label="Posts"
              value={
                posts.data ? countLabel(posts.data.byStatus.published, posts.data.complete) : null
              }
              detail={posts.data ? plural(posts.data.byStatus.draft, 'draft') : ''}
              link={{ to: '/content/$type', params: { type: 'post' }, search: {} }}
            />
            <Tile
              module="pages"
              label="Pages"
              value={
                pages.data ? countLabel(pages.data.byStatus.published, pages.data.complete) : null
              }
              detail={pages.data ? plural(pages.data.byStatus.draft, 'draft') : ''}
              link={{ to: '/content/$type', params: { type: 'page' }, search: {} }}
            />
          </>
        ) : null}
        {moderates ? (
          <Tile
            module="comments"
            label="Comments waiting"
            value={counts.data ? counts.data.pending.toLocaleString() : null}
            detail={counts.data ? `${counts.data.approved.toLocaleString()} approved` : ''}
            link={{ to: '/comments', search: { status: 'pending' } }}
            highlight={(counts.data?.pending ?? 0) > 0}
          />
        ) : null}
        {handlesForms ? (
          <Tile
            module="forms"
            label="New messages"
            value={inbox.data ? unread.toLocaleString() : null}
            detail={inbox.data ? `${received.toLocaleString()} received` : ''}
            link={{ to: '/forms', search: {} }}
            highlight={unread > 0}
          />
        ) : null}
        {browsesMedia ? (
          <Tile
            module="media"
            label="Media files"
            value={storage.data ? countLabel(storage.data.files, storage.data.complete) : null}
            detail={storage.data ? `${formatBytes(storage.data.bytes)} used` : ''}
            link={{ to: '/media', search: {} }}
          />
        ) : null}
        {readsPeople ? (
          <Tile
            module="users"
            label="People"
            value={people.data ? countLabel(people.data.total, people.data.complete) : null}
            detail={people.data ? `${people.data.recent} joined this month` : ''}
            link={{ to: '/users' }}
          />
        ) : null}
      </section>

      {writes || moderates || handlesForms ? (
        <div className="grid gap-4 xl:grid-cols-3">
          <div className="xl:col-span-2">
            {chartLoading ? (
              <LoadingCard title="Last 12 weeks" tall />
            ) : (
              <ActivityChart
                title="Last 12 weeks"
                weeks={weeks}
                series={series}
                note={
                  partial
                    ? 'Counted from the newest 500 of each kind; older ones aren’t included.'
                    : undefined
                }
              />
            )}
          </div>
          {writes ? (
            <Card
              title="Posts and pages"
              link={{ to: '/content/$type', params: { type: 'post' }, search: {} }}
            >
              {posts.isPending || pages.isPending ? (
                <Loading rows={5} />
              ) : (
                <ShareList
                  label="Posts and pages by state"
                  rows={statuses.map((row) => ({
                    key: row.status,
                    label: row.label,
                    value: row.count,
                    shown: row.count.toLocaleString(),
                  }))}
                />
              )}
            </Card>
          ) : null}
        </div>
      ) : null}

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {writes ? (
          <Card title="Your drafts">
            {posts.isPending || pages.isPending ? (
              <Loading rows={3} />
            ) : drafts.length === 0 ? (
              <Empty>
                Nothing in progress.{' '}
                <Link
                  to="/content/$type/edit"
                  params={{ type: 'post' }}
                  search={{}}
                  className="link link-primary"
                >
                  Start a post
                </Link>
              </Empty>
            ) : (
              <ul className="-mx-2 flex flex-col">
                {drafts.map((draft) => (
                  <li key={draft.id}>
                    <Link
                      to="/content/$type/edit"
                      params={{ type: draft.type }}
                      search={{ id: draft.id }}
                      className="flex items-center gap-3 rounded-lg px-2 py-2 transition-colors hover:bg-base-content/5"
                    >
                      {draft.type === 'page' ? (
                        <FileText size={16} className="shrink-0 opacity-60" aria-hidden="true" />
                      ) : (
                        <Newspaper size={16} className="shrink-0 opacity-60" aria-hidden="true" />
                      )}
                      <span className="flex-1 truncate font-medium">
                        {draft.title || 'Untitled'}
                      </span>
                      <span className="shrink-0 text-xs opacity-55">
                        {timeAgo(draft.updatedAt)}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        ) : null}

        {moderates ? (
          <Card
            title="Comments to approve"
            link={{ to: '/comments', search: { status: 'pending' } }}
          >
            {comments.isPending ? (
              <Loading rows={3} />
            ) : (comments.data?.waiting.length ?? 0) === 0 ? (
              <Empty>No comments are waiting.</Empty>
            ) : (
              <ul className="flex flex-col gap-3">
                {comments.data?.waiting.map((comment) => (
                  <li key={comment.id} className="flex flex-col gap-0.5">
                    <p className="text-sm">
                      <span className="font-semibold">{comment.authorName || 'Someone'}</span>
                      <span className="opacity-60"> on </span>
                      <span className="font-medium">{comment.postTitle || 'Untitled'}</span>
                    </p>
                    <p className="line-clamp-2 text-sm opacity-75">{comment.content}</p>
                    <p className="text-xs opacity-55">{timeAgo(String(comment.createdAt))}</p>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        ) : null}

        {handlesForms ? (
          <Card title="Latest messages" link={{ to: '/forms', search: {} }}>
            {messages.isPending ? (
              <Loading rows={3} />
            ) : (messages.data?.latest.length ?? 0) === 0 ? (
              <Empty>
                No messages yet. They arrive here when someone sends a form on the site.
              </Empty>
            ) : (
              <ul className="-mx-2 flex flex-col">
                {messages.data?.latest.map((message) => (
                  <li key={message.id}>
                    <Link
                      to="/forms"
                      search={{ form: message.formId, submission: message.id }}
                      className="flex items-center gap-3 rounded-lg px-2 py-2 transition-colors hover:bg-base-content/5"
                    >
                      <span
                        aria-hidden="true"
                        className={`size-2 shrink-0 rounded-full ${message.status === 'new' ? 'bg-info' : 'bg-base-content/20'}`}
                      />
                      <span className="flex-1 truncate">
                        <span className="font-medium">{message.formName}</span>
                        {message.status === 'new' ? <span className="sr-only"> (new)</span> : null}
                      </span>
                      <span className="shrink-0 text-xs opacity-55">
                        {timeAgo(String(message.createdAt))}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        ) : null}

        {browsesMedia ? (
          <Card title="Storage" link={{ to: '/media', search: {} }}>
            {storage.isPending || !storage.data ? (
              <Loading rows={4} />
            ) : storage.data.files === 0 ? (
              <Empty>No files uploaded yet.</Empty>
            ) : (
              <ShareList
                label="Space used by each kind of file"
                rows={mediaKinds.map((kind: MediaKind) => ({
                  key: kind,
                  label: kindLabels[kind],
                  value: storage.data.byKind[kind].bytes,
                  shown: `${formatBytes(storage.data.byKind[kind].bytes)} · ${storage.data.byKind[kind].files} ${
                    storage.data.byKind[kind].files === 1 ? 'file' : 'files'
                  }`,
                }))}
              />
            )}
          </Card>
        ) : null}
      </div>

      <Slot name="dashboard:widgets">
        {(fills) =>
          fills.length === 0 ? null : (
            <section aria-label="Widgets" className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {fills.map((fill) => (
                <article key={fill.key} className="card bg-base-100">
                  <div className="card-body">
                    <h2 className="card-title text-base">{fill.meta.title}</h2>
                    {fill.element}
                  </div>
                </article>
              ))}
            </section>
          )
        }
      </Slot>
    </div>
  )
}

type LinkTarget = { to: string; params?: Record<string, string>; search?: Record<string, string> }

function Tile({
  module,
  label,
  value,
  detail,
  link,
  highlight = false,
}: {
  module: ModuleName
  label: string
  /** Null while it's still being counted. */
  value: string | null
  detail: string
  link: LinkTarget
  highlight?: boolean
}) {
  return (
    <Link
      to={link.to as never}
      params={link.params as never}
      search={link.search as never}
      className="card group bg-base-100 transition-[transform,box-shadow] duration-200 hover:-translate-y-0.5 hover:shadow-[var(--of-shadow-lift)]"
    >
      <div className="card-body gap-3 p-4">
        <div className="flex items-center justify-between">
          <ModuleIcon module={module} size="sm" glow={highlight} />
          <ArrowRight
            size={16}
            aria-hidden="true"
            className="opacity-0 transition-opacity group-hover:opacity-50 group-focus-visible:opacity-50"
          />
        </div>
        <div>
          <p className="text-sm opacity-65">{label}</p>
          {value === null ? (
            <span className="skeleton-line mt-1 block h-8 w-16">
              <span className="sr-only">Counting…</span>
            </span>
          ) : (
            <p className="text-3xl font-semibold tracking-tight tabular-nums">{value}</p>
          )}
          <p className="min-h-4 text-xs opacity-55">{detail}</p>
        </div>
      </div>
    </Link>
  )
}

function Card({
  title,
  link,
  children,
}: {
  title: string
  link?: LinkTarget
  children: ReactNode
}) {
  return (
    <section className="card bg-base-100" aria-label={title}>
      <div className="card-body gap-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="card-title text-base">{title}</h2>
          {link ? (
            <Link
              to={link.to as never}
              params={link.params as never}
              search={link.search as never}
              className="link link-hover text-sm opacity-70"
            >
              See all
            </Link>
          ) : null}
        </div>
        {children}
      </div>
    </section>
  )
}

/** Figures in a list, each with a bar showing its share of the largest. One colour: it's size, not kind. */
function ShareList({
  label,
  rows,
}: {
  label: string
  rows: { key: string; label: string; value: number; shown: string }[]
}) {
  const largest = Math.max(1, ...rows.map((row) => row.value))
  return (
    <ul className="flex flex-col gap-3" aria-label={label}>
      {rows.map((row) => (
        <li key={row.key} className="flex flex-col gap-1">
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className={row.value === 0 ? 'opacity-55' : ''}>{row.label}</span>
            <span className="font-semibold tabular-nums">{row.shown}</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-base-content/8" aria-hidden="true">
            {row.value > 0 ? (
              <div
                className="share-bar h-full rounded-full bg-primary"
                style={{ width: `${Math.max(2, (row.value / largest) * 100)}%` }}
              />
            ) : null}
          </div>
        </li>
      ))}
    </ul>
  )
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="py-4 text-sm opacity-65">{children}</p>
}

function Loading({ rows }: { rows: number }) {
  return (
    <div className="flex flex-col gap-3" aria-hidden="true">
      {[90, 78, 66, 54, 42, 30].slice(0, rows).map((width) => (
        <span key={width} className="skeleton-line block h-4" style={{ width: `${width}%` }} />
      ))}
    </div>
  )
}

function LoadingCard({ title, tall = false }: { title: string; tall?: boolean }) {
  return (
    <section className="card bg-base-100" aria-label={title} aria-busy="true">
      <div className="card-body gap-4">
        <h2 className="card-title text-base">{title}</h2>
        <span className={`skeleton-line block ${tall ? 'h-56' : 'h-24'}`} />
      </div>
    </section>
  )
}
