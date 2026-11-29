import {
  type SettingsValue,
  SITE_PART_TYPE,
  type SitePartSlug,
  STYLE_PREVIEW_MINUTES,
  STYLE_PREVIEW_PARAM,
  sitePartSlugs,
  themeStyleChoiceOf,
} from '@funa-cms/shared'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { type FormEvent, useEffect, useId, useRef, useState } from 'react'
import { call, describeError } from '../api'
import { starterPart } from '../builder/model'
import { ErrorAlert } from '../components/form'
import { useAdmin } from '../context'
import { useSetting } from './use-setting'

export const PART_NAMES: Record<SitePartSlug, { name: string; noun: string; description: string }> =
  {
    header: {
      name: 'Header',
      noun: 'header',
      description: 'At the top of every page: usually the site’s title or logo, and its main menu.',
    },
    footer: {
      name: 'Footer',
      noun: 'footer',
      description:
        'At the bottom of every page: often a menu, contact details and a copyright line.',
    },
    single: {
      name: 'Blog posts',
      noun: 'post page',
      description:
        'How every blog post is shown: its title, details and words, and what to read next.',
    },
    archive: {
      name: 'Lists of posts',
      noun: 'list page',
      description:
        'The home page’s list of posts, and every category’s, tag’s, author’s and search’s.',
    },
  }

const partsQueryKey = ['posts', SITE_PART_TYPE]

/**
 * The site's own header and footer. Each starts as the theme's; building one makes a draft to design
 * in the page builder, which replaces the theme's on every page once it's published.
 */
export function SiteParts() {
  const { api } = useAdmin()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const [busy, setBusy] = useState<SitePartSlug | null>(null)
  const [error, setError] = useState<string | null>(null)
  const parts = useQuery({
    queryKey: partsQueryKey,
    queryFn: async () =>
      (
        await call(
          api.client.api.posts.$get({
            query: { type: SITE_PART_TYPE, order: 'updated', limit: '10' },
          }),
        )
      ).items,
  })

  const edit = (id: string) =>
    navigate({ to: '/content/$type/edit', params: { type: SITE_PART_TYPE }, search: { id } })

  const act = async (slug: SitePartSlug, work: () => Promise<void>) => {
    setBusy(slug)
    setError(null)
    try {
      await work()
      await queryClient.invalidateQueries({ queryKey: partsQueryKey })
    } catch (failure) {
      setError(describeError(failure))
    } finally {
      setBusy(null)
    }
  }

  const build = (slug: SitePartSlug) =>
    act(slug, async () => {
      const made = await call(
        api.client.api.posts.$post({
          json: {
            type: SITE_PART_TYPE,
            slug,
            title: PART_NAMES[slug].name,
            status: 'draft',
            contentAst: starterPart(slug),
            meta: {},
          },
        }),
      )
      await edit(made.id)
    })

  /** Puts a part in use, or back to a draft so the theme's shows again. Saved as a new version. */
  const setLive = (slug: SitePartSlug, id: string, live: boolean) =>
    act(slug, async () => {
      const current = await call(api.client.api.posts[':id'].$get({ param: { id } }))
      await call(
        api.client.api.posts[':id'].$patch({
          param: { id },
          json: live
            ? {
                version: current.version,
                status: 'published',
                publishedAt: new Date().toISOString(),
              }
            : { version: current.version, status: 'draft', publishedAt: null },
        }),
      )
    })

  return (
    <section aria-labelledby="site-parts" className="flex max-w-xl flex-col gap-3">
      <h2 id="site-parts" className="text-lg font-semibold">
        Header, footer and blog pages
      </h2>
      <p className="text-sm opacity-80">
        Build your own with the page builder, or keep the theme’s. Yours is used everywhere it
        applies once it’s in use.
      </p>
      {error ? <ErrorAlert>{error}</ErrorAlert> : null}
      {parts.isLoading ? (
        <span className="loading loading-dots" role="progressbar" aria-label="Loading" />
      ) : parts.error ? (
        <ErrorAlert>{describeError(parts.error)}</ErrorAlert>
      ) : (
        <ul className="flex flex-col gap-2">
          {sitePartSlugs.map((slug) => {
            const part = parts.data?.find((each) => each.slug === slug && each.parentId === null)
            const live = part?.status === 'published'
            return (
              <li
                key={slug}
                className="flex flex-wrap items-center justify-between gap-3 rounded-box border border-base-300 p-4"
              >
                <div className="flex min-w-0 flex-col gap-1">
                  <span className="font-medium">{PART_NAMES[slug].name}</span>
                  <span className="text-xs opacity-70">{PART_NAMES[slug].description}</span>
                  <span className="text-sm" role="status">
                    {!part
                      ? 'The theme’s own.'
                      : live
                        ? slug === 'header' || slug === 'footer'
                          ? 'Yours, in use on every page.'
                          : 'Yours, in use.'
                        : 'Yours, as a draft: the theme’s shows until you use it.'}
                  </span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {part ? (
                    <>
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={busy !== null}
                        onClick={() => void edit(part.id)}
                      >
                        Edit {PART_NAMES[slug].noun}
                      </button>
                      <button
                        type="button"
                        className={`btn btn-sm ${live ? 'btn-ghost' : 'btn-primary'}`}
                        disabled={busy !== null}
                        onClick={() => void setLive(slug, part.id, !live)}
                      >
                        {live ? 'Use the theme’s instead' : `Use this ${PART_NAMES[slug].noun}`}
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      disabled={busy !== null}
                      onClick={() => void build(slug)}
                    >
                      Build your own {PART_NAMES[slug].noun}
                    </button>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

const FRAMES = [
  { id: 'desktop', label: 'Desktop', width: null },
  { id: 'tablet', label: 'Tablet', width: 820 },
  { id: 'phone', label: 'Phone', width: 390 },
] as const

/** The address with the look's token on it, replacing any older one. */
const withLook = (path: string, token: string) => {
  const url = new URL(path, window.location.origin)
  url.searchParams.set(STYLE_PREVIEW_PARAM, token)
  return `${url.pathname}${url.search}`
}

/**
 * The real website, in the theme and style being chosen, before they're saved. The server signs the
 * look for half an hour, and the website shows it to whoever holds the signed address, so the preview
 * is exactly what visitors would see. Links followed inside keep the look.
 */
export function LivePreview({
  theme,
  options,
}: {
  theme: string
  options: Record<string, unknown>
}) {
  const { api } = useAdmin()
  const frame = useRef<HTMLIFrameElement>(null)
  const path = useRef('/')
  const [token, setToken] = useState<string | null>(null)
  const [src, setSrc] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [size, setSize] = useState<(typeof FRAMES)[number]['id']>('desktop')
  const [renewals, setRenewals] = useState(0)
  const choice = themeStyleChoiceOf(options)
  const look = JSON.stringify({ theme, choice })

  // A new token for each look, shortly after the last change, and again before one runs out.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `look` stands for the theme and choice.
  useEffect(() => {
    let cancelled = false
    const timer = setTimeout(async () => {
      try {
        const signed = await call(
          api.client.api.site['style-preview'].$post({ json: { theme, options: choice } }),
        )
        if (cancelled) return
        setToken(signed.token)
        setSrc(withLook(path.current, signed.token))
        setError(null)
      } catch (failure) {
        if (!cancelled) setError(describeError(failure))
      }
    }, 300)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [look, renewals, api])
  useEffect(() => {
    const timer = setInterval(
      () => setRenewals((count) => count + 1),
      (STYLE_PREVIEW_MINUTES - 5) * 60_000,
    )
    return () => clearInterval(timer)
  }, [])

  /** Keeps the look on any page reached by a link, and remembers where the preview is. */
  const onLoad = () => {
    try {
      const location = frame.current?.contentWindow?.location
      if (!location || !token || location.origin !== window.location.origin) return
      const url = new URL(location.href)
      if (url.searchParams.get(STYLE_PREVIEW_PARAM) !== token) {
        location.replace(withLook(`${url.pathname}${url.search}`, token))
        return
      }
      url.searchParams.delete(STYLE_PREVIEW_PARAM)
      path.current = `${url.pathname}${url.search}`
    } catch {
      // Another site, which can't be read or steered from here. It shows as it is.
    }
  }

  const width = FRAMES.find((each) => each.id === size)?.width ?? null
  return (
    <section aria-labelledby="live-preview" className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="live-preview" className="text-lg font-semibold">
          Preview
        </h2>
        <fieldset className="join">
          <legend className="sr-only">Preview width</legend>
          {FRAMES.map((each) => (
            <button
              key={each.id}
              type="button"
              className={`btn btn-xs join-item ${size === each.id ? 'btn-active' : ''}`}
              aria-pressed={size === each.id}
              onClick={() => setSize(each.id)}
            >
              {each.label}
            </button>
          ))}
        </fieldset>
      </div>
      <p className="text-xs opacity-70">
        Your website as visitors would see it with these choices, before you save them. Follow its
        links to see other pages.
        {src ? (
          <>
            {' '}
            <a className="link" href={src} target="_blank" rel="noopener">
              Open it in a new tab
            </a>
            .
          </>
        ) : null}
      </p>
      {error ? <ErrorAlert>The preview couldn’t be made: {error}</ErrorAlert> : null}
      <div className="overflow-x-auto rounded-box border border-base-300 bg-base-200">
        {src ? (
          <iframe
            ref={frame}
            title="Preview of the website"
            src={src}
            onLoad={onLoad}
            className="mx-auto block h-[70vh] bg-white"
            style={{ width: width ? `${width}px` : '100%' }}
          />
        ) : (
          <div className="flex h-[70vh] items-center justify-center">
            <span className="loading loading-dots" role="progressbar" aria-label="Loading" />
          </div>
        )}
      </div>
    </section>
  )
}

/**
 * What the front address shows: the latest posts, or one of the site's pages, with another page then
 * listing the posts. A page that isn't published yet can be chosen, and takes over once it is.
 */
export function ReadingSettings() {
  const setting = useSetting('site.reading')
  if (setting.data === undefined) {
    return <span className="loading loading-dots" role="progressbar" aria-label="Loading" />
  }
  return <ReadingForm initial={setting.data} setting={setting} />
}

function ReadingForm({
  initial,
  setting,
}: {
  initial: SettingsValue<'site.reading'>
  setting: ReturnType<typeof useSetting<'site.reading'>>
}) {
  const { api } = useAdmin()
  const homeId = useId()
  const postsId = useId()
  const [shows, setShows] = useState<'posts' | 'page'>(initial.homePage ? 'page' : 'posts')
  const [homePage, setHomePage] = useState(initial.homePage ?? '')
  const [postsPage, setPostsPage] = useState(initial.postsPage ?? '')
  const pages = useQuery({
    queryKey: ['posts', 'page', 'for-reading'],
    queryFn: async () =>
      (
        await call(
          api.client.api.posts.$get({ query: { type: 'page', order: 'updated', limit: '100' } }),
        )
      ).items,
  })
  const options = pages.data ?? []
  const named = (id: string) => options.find((page) => page.id === id)
  const chosenMissing = [homePage, postsPage].filter((id) => id !== '' && !named(id))

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    await setting.save(
      shows === 'posts'
        ? { homePage: null, postsPage: null }
        : { homePage: homePage || null, postsPage: postsPage || null },
    )
  }
  const home = named(homePage)

  return (
    <form onSubmit={submit} className="flex max-w-xl flex-col gap-3" aria-labelledby="reading">
      <h2 id="reading" className="text-lg font-semibold">
        Front page
      </h2>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">The site’s front page shows</legend>
        <label className="flex items-center gap-2">
          <input
            type="radio"
            className="radio radio-sm"
            name="front"
            checked={shows === 'posts'}
            onChange={() => setShows('posts')}
          />
          The latest posts
        </label>
        <label className="flex items-center gap-2">
          <input
            type="radio"
            className="radio radio-sm"
            name="front"
            checked={shows === 'page'}
            onChange={() => setShows('page')}
          />
          A page of the site’s, such as one built in the page builder
        </label>
      </fieldset>
      {shows === 'page' ? (
        <>
          {pages.error ? <ErrorAlert>{describeError(pages.error)}</ErrorAlert> : null}
          <div className="flex flex-col gap-1">
            <label htmlFor={homeId} className="text-sm font-medium">
              Home page
            </label>
            <select
              id={homeId}
              className="select select-sm w-full"
              required
              value={homePage}
              onChange={(event) => setHomePage(event.target.value)}
            >
              <option value="">Choose a page…</option>
              {options.map((page) => (
                <option key={page.id} value={page.id}>
                  {page.title || 'Untitled'}
                  {page.status === 'published' ? '' : ` (${page.status})`}
                </option>
              ))}
            </select>
            {home && home.status !== 'published' ? (
              <p className="text-xs text-warning">
                It isn’t published yet, so the front page shows the latest posts until it is.
              </p>
            ) : null}
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor={postsId} className="text-sm font-medium">
              Posts page
            </label>
            <select
              id={postsId}
              className="select select-sm w-full"
              value={postsPage}
              onChange={(event) => setPostsPage(event.target.value)}
            >
              <option value="">None</option>
              {options
                .filter((page) => page.id !== homePage)
                .map((page) => (
                  <option key={page.id} value={page.id}>
                    {page.title || 'Untitled'}
                    {page.status === 'published' ? '' : ` (${page.status})`}
                  </option>
                ))}
            </select>
            <p className="text-xs opacity-70">
              Its address lists the latest posts, a page at a time, in place of its own content.
            </p>
          </div>
          {chosenMissing.length > 0 && !pages.isLoading ? (
            <p className="text-xs text-warning">
              A page chosen before isn’t among the 100 most recently changed. Choose again, or{' '}
              <Link to="/content/$type" params={{ type: 'page' }} search={{}} className="link">
                find it among the pages
              </Link>
              .
            </p>
          ) : null}
        </>
      ) : null}
      {setting.error ? <ErrorAlert>{setting.error}</ErrorAlert> : null}
      <div className="flex items-center gap-2">
        <button type="submit" className="btn btn-primary btn-sm" disabled={setting.saving}>
          {setting.saving ? 'Saving…' : 'Save home page'}
        </button>
        {setting.saved ? (
          <span role="status" className="text-sm text-success">
            Saved
          </span>
        ) : null}
      </div>
    </form>
  )
}
