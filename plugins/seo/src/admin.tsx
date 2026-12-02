import {
  type AdminRequest,
  defineAdminPlugin,
  type EditorSlotProps,
} from '@funa-cms/core-sdk/admin'
import { CheckCircle2, CircleAlert, Gauge, Save, Search, TriangleAlert } from 'lucide-react'
import { type FormEvent, useEffect, useId, useMemo, useState } from 'react'
import { analyse, type Verdict } from './analysis'
import {
  CHECKED_TYPES,
  defaultSeoOptions,
  FOCUS_KEY,
  MAX_FOCUS,
  SEO_SLUG,
  type SeoOptions,
  seoOptionsSchema,
  separators,
  titleFormats,
} from './options'

const VERDICT_LOOK: Record<Verdict, { icon: typeof CheckCircle2; tone: string; label: string }> = {
  good: { icon: CheckCircle2, tone: 'text-success', label: 'Good' },
  fair: { icon: TriangleAlert, tone: 'text-warning', label: 'Could be better' },
  poor: { icon: CircleAlert, tone: 'text-error', label: 'Needs work' },
}

/** The site's name, for the search result preview. */
function useSiteName(request: AdminRequest): string {
  const [name, setName] = useState('')
  useEffect(() => {
    let cancelled = false
    request('/api/settings/public')
      .then(
        (response) =>
          (response.ok ? response.json() : null) as Promise<{ site?: { title?: string } } | null>,
      )
      .then((body) => {
        if (!cancelled && body?.site?.title) setName(body.site.title)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [request])
  return name
}

/**
 * The SEO check beside the post: a focus keyphrase, a score out of 100, a preview of the search
 * result, and what to change, all worked out from the post as it stands, before it's saved.
 */
function SeoCheck({ document, request }: EditorSlotProps & { request: AdminRequest }) {
  const focusId = useId()
  const siteName = useSiteName(request)
  const focus =
    typeof document.meta[FOCUS_KEY] === 'string' ? (document.meta[FOCUS_KEY] as string) : ''
  const result = useMemo(
    () =>
      analyse(
        { title: document.title, contentAst: document.contentAst, meta: document.meta },
        focus,
        siteName,
      ),
    [document.title, document.contentAst, document.meta, focus, siteName],
  )
  const look = VERDICT_LOOK[result.verdict]
  const Icon = look.icon
  return (
    <div className="flex flex-col gap-3 text-sm">
      <div className="flex flex-col gap-1">
        <label htmlFor={focusId} className="text-xs font-medium">
          Focus keyphrase
        </label>
        <input
          id={focusId}
          className="input input-sm w-full"
          maxLength={MAX_FOCUS}
          placeholder="What people would search for"
          value={focus}
          disabled={!document.canEdit}
          onChange={(event) => document.setMeta(FOCUS_KEY, event.target.value || undefined)}
        />
      </div>
      <div className="flex items-center gap-3 rounded-xl bg-base-200/70 p-3">
        <span
          className={`radial-progress shrink-0 text-xs font-semibold ${look.tone}`}
          style={
            {
              '--value': result.score,
              '--size': '3rem',
              '--thickness': '4px',
            } as React.CSSProperties
          }
          role="img"
          aria-label={`Score: ${result.score} out of 100`}
        >
          {result.score}
        </span>
        <p className="flex items-center gap-1.5 font-medium">
          <Icon size={16} className={look.tone} aria-hidden="true" />
          {look.label}
        </p>
      </div>
      <section
        aria-label="Search result preview"
        className="rounded-xl border border-base-content/10 p-3"
      >
        <p className="mb-1 flex items-center gap-1.5 text-xs opacity-60">
          <Search size={12} aria-hidden="true" />
          In search results
        </p>
        <p className="line-clamp-1 text-base leading-snug text-[#1a0dab] dark:text-[#8ab4f8]">
          {result.preview.title}
        </p>
        <p className="line-clamp-2 text-xs opacity-75">
          {result.preview.description || 'Search engines will pick words from the post.'}
        </p>
      </section>
      <ul aria-label="What the SEO check found" className="flex flex-col gap-2">
        {result.findings.map((finding) => {
          const each = VERDICT_LOOK[finding.verdict]
          const FindingIcon = each.icon
          return (
            <li key={finding.id} className="flex items-start gap-2">
              <FindingIcon
                size={15}
                className={`mt-0.5 shrink-0 ${each.tone}`}
                aria-hidden="true"
              />
              <span>
                <span className="sr-only">{each.label}: </span>
                {finding.text}
              </span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/** Each setting's name as the form shows it, for saying which one is wrong. */
const FIELD_NAMES: Record<string, string> = {
  titleFormat: 'Title style',
  separator: 'Separator',
  defaultImage: 'Default sharing image',
  twitterHandle: 'X (Twitter) handle',
  verification: 'Verification codes',
  'verification.google': 'Google Search Console',
  'verification.bing': 'Bing Webmaster Tools',
  'verification.yandex': 'Yandex Webmaster',
  'verification.pinterest': 'Pinterest',
  identity: 'Who’s behind the site',
  'identity.name': 'Name',
  'identity.logo': 'Logo',
  'identity.profiles': 'Profiles elsewhere',
}

interface ActiveEntry {
  slug: string
  options: Record<string, unknown>
}

/** The plugin's settings, kept as its options in `plugins.active`, as the server half reads them. */
function SeoSettings({ request }: { request: AdminRequest }) {
  const ids = {
    format: useId(),
    separator: useId(),
    image: useId(),
    twitter: useId(),
    kind: useId(),
    name: useId(),
    logo: useId(),
    profiles: useId(),
  }
  const [entries, setEntries] = useState<ActiveEntry[] | null>(null)
  const [form, setForm] = useState<SeoOptions>(defaultSeoOptions)
  const [profiles, setProfiles] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    let cancelled = false
    request('/api/settings/plugins.active')
      .then(async (response) => {
        if (!response.ok) throw new Error('The settings couldn’t be read')
        const { value } = (await response.json()) as { value: ActiveEntry[] }
        if (cancelled) return
        setEntries(value)
        const mine = seoOptionsSchema.safeParse(
          value.find((each) => each.slug === SEO_SLUG)?.options ?? {},
        )
        const options = mine.success ? mine.data : defaultSeoOptions
        setForm(options)
        setProfiles(options.identity.profiles.join('\n'))
      })
      .catch((error: unknown) => {
        if (!cancelled) setProblem(error instanceof Error ? error.message : String(error))
      })
    return () => {
      cancelled = true
    }
  }, [request])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!entries) return
    setProblem(null)
    setSaved(false)
    const candidate = {
      ...form,
      identity: {
        ...form.identity,
        profiles: profiles
          .split(/\s+/)
          .map((line) => line.trim())
          .filter(Boolean),
      },
    }
    const checked = seoOptionsSchema.safeParse(candidate)
    if (!checked.success) {
      const issue = checked.error.issues[0]
      const field = FIELD_NAMES[String(issue?.path[0] ?? '')]
      const sub =
        issue?.path[1] !== undefined
          ? FIELD_NAMES[`${String(issue.path[0])}.${String(issue.path[1])}`]
          : undefined
      setProblem(`${sub ?? field ?? 'A setting'}: ${issue?.message ?? 'isn’t right'}`)
      return
    }
    setSaving(true)
    try {
      const next = entries.some((each) => each.slug === SEO_SLUG)
        ? entries.map((each) =>
            each.slug === SEO_SLUG ? { ...each, options: checked.data } : each,
          )
        : [...entries, { slug: SEO_SLUG, options: checked.data }]
      const response = await request('/api/settings/plugins.active', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ value: next }),
      })
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as {
          error?: { message?: string }
        } | null
        throw new Error(body?.error?.message ?? 'The settings couldn’t be saved')
      }
      setEntries(next)
      setSaved(true)
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error))
    } finally {
      setSaving(false)
    }
  }

  if (!entries && !problem) {
    return <span className="loading loading-dots" role="progressbar" aria-label="Loading" />
  }

  const card = 'card flex flex-col gap-4 bg-base-100 p-5 sm:p-6'
  const toggle = (key: keyof SeoOptions['noindex'], label: string) => (
    <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-base-content/10 p-3 text-sm">
      <input
        type="checkbox"
        className="toggle toggle-sm toggle-primary mt-0.5"
        checked={form.noindex[key]}
        onChange={(event) =>
          setForm({ ...form, noindex: { ...form.noindex, [key]: event.target.checked } })
        }
      />
      {label}
    </label>
  )
  const verification = (key: keyof SeoOptions['verification'], label: string) => (
    <label className="flex flex-col gap-1 text-sm">
      <span className="font-medium">{label}</span>
      <input
        className="input w-full font-mono text-xs"
        value={form.verification[key]}
        maxLength={120}
        onChange={(event) =>
          setForm({ ...form, verification: { ...form.verification, [key]: event.target.value } })
        }
      />
    </label>
  )

  return (
    <form onSubmit={submit} className="flex flex-col gap-6">
      <section className={card} aria-labelledby={ids.format}>
        <div>
          <h2 className="flex items-center gap-2 text-base font-semibold">
            <Gauge size={18} className="text-primary" aria-hidden="true" />
            <span id={ids.format}>Titles</span>
          </h2>
          <p className="mt-0.5 text-sm opacity-70">
            How each page’s title reads in tabs and search results.
          </p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium">Title style</span>
            <select
              className="select w-full"
              value={form.titleFormat}
              onChange={(event) =>
                setForm({ ...form, titleFormat: event.target.value as SeoOptions['titleFormat'] })
              }
            >
              {titleFormats.map((format) => (
                <option key={format} value={format}>
                  {format === 'page-site'
                    ? `Post title ${form.separator} Site name`
                    : format === 'site-page'
                      ? `Site name ${form.separator} Post title`
                      : 'Post title only'}
                </option>
              ))}
            </select>
          </label>
          <label htmlFor={ids.separator} className="flex flex-col gap-1 text-sm">
            <span className="font-medium">Separator</span>
            <select
              id={ids.separator}
              className="select w-full"
              value={form.separator}
              onChange={(event) =>
                setForm({ ...form, separator: event.target.value as SeoOptions['separator'] })
              }
            >
              {separators.map((separator) => (
                <option key={separator} value={separator}>
                  {separator}
                </option>
              ))}
            </select>
          </label>
        </div>
      </section>

      <section className={card} aria-label="Sharing">
        <h2 className="text-base font-semibold">Sharing</h2>
        <label htmlFor={ids.image} className="flex flex-col gap-1 text-sm">
          <span className="font-medium">Default sharing image</span>
          <input
            id={ids.image}
            className="input w-full"
            placeholder="/media/2026/11/…/cover.jpg or https://…"
            value={form.defaultImage}
            onChange={(event) => setForm({ ...form, defaultImage: event.target.value })}
          />
          <span className="text-xs opacity-60">
            Shown when a page without a picture of its own is shared. Copy an image’s address from
            the media library. 1200 × 630 pixels suits most sites.
          </span>
        </label>
        <label htmlFor={ids.twitter} className="flex flex-col gap-1 text-sm">
          <span className="font-medium">X (Twitter) handle</span>
          <input
            id={ids.twitter}
            className="input w-full"
            placeholder="@harbournotes"
            maxLength={16}
            value={form.twitterHandle}
            onChange={(event) => setForm({ ...form, twitterHandle: event.target.value })}
          />
        </label>
      </section>

      <section className={card} aria-label="Who’s behind the site">
        <div>
          <h2 className="text-base font-semibold">Who’s behind the site</h2>
          <p className="mt-0.5 text-sm opacity-70">
            Search engines can show this beside the site’s name. It’s added to the home page.
          </p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <label htmlFor={ids.kind} className="flex flex-col gap-1 text-sm">
            <span className="font-medium">The site is run by</span>
            <select
              id={ids.kind}
              className="select w-full"
              value={form.identity.kind}
              onChange={(event) =>
                setForm({
                  ...form,
                  identity: {
                    ...form.identity,
                    kind: event.target.value as SeoOptions['identity']['kind'],
                  },
                })
              }
            >
              <option value="none">Don’t say</option>
              <option value="Organization">An organisation</option>
              <option value="Person">A person</option>
            </select>
          </label>
          <label htmlFor={ids.name} className="flex flex-col gap-1 text-sm">
            <span className="font-medium">Name</span>
            <input
              id={ids.name}
              className="input w-full"
              maxLength={200}
              disabled={form.identity.kind === 'none'}
              value={form.identity.name}
              onChange={(event) =>
                setForm({ ...form, identity: { ...form.identity, name: event.target.value } })
              }
            />
          </label>
          <label htmlFor={ids.logo} className="flex flex-col gap-1 text-sm sm:col-span-2">
            <span className="font-medium">
              {form.identity.kind === 'Person' ? 'Photo' : 'Logo'}
            </span>
            <input
              id={ids.logo}
              className="input w-full"
              disabled={form.identity.kind === 'none'}
              placeholder="/media/…/logo.png"
              value={form.identity.logo}
              onChange={(event) =>
                setForm({ ...form, identity: { ...form.identity, logo: event.target.value } })
              }
            />
          </label>
          <label htmlFor={ids.profiles} className="flex flex-col gap-1 text-sm sm:col-span-2">
            <span className="font-medium">Profiles elsewhere</span>
            <textarea
              id={ids.profiles}
              className="textarea w-full font-mono text-xs"
              rows={3}
              disabled={form.identity.kind === 'none'}
              placeholder={'https://www.instagram.com/…\nhttps://www.linkedin.com/company/…'}
              value={profiles}
              onChange={(event) => setProfiles(event.target.value)}
            />
            <span className="text-xs opacity-60">One https:// address per line, up to ten.</span>
          </label>
        </div>
      </section>

      <section className={card} aria-label="Search engines">
        <div>
          <h2 className="text-base font-semibold">Search engines</h2>
          <p className="mt-0.5 text-sm opacity-70">
            Lists to keep out of results, so search engines show the posts themselves. They still
            follow the links.
          </p>
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          {toggle('search', 'Search results pages')}
          {toggle('authors', 'Authors’ pages')}
          {toggle('terms', 'Category and tag pages')}
          {toggle('paged', 'Second and later pages of lists')}
        </div>
        <h3 className="text-sm font-semibold">Verification codes</h3>
        <p className="-mt-2 text-xs opacity-60">
          From each search console’s HTML tag method: paste only the code, the part inside
          content="…".
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          {verification('google', 'Google Search Console')}
          {verification('bing', 'Bing Webmaster Tools')}
          {verification('yandex', 'Yandex Webmaster')}
          {verification('pinterest', 'Pinterest')}
        </div>
      </section>

      {problem ? (
        <div role="alert" className="alert alert-error alert-soft text-sm">
          {problem}
        </div>
      ) : null}
      <div className="flex items-center gap-3">
        <button type="submit" className="btn btn-primary btn-sm" disabled={saving || !entries}>
          <Save size={14} aria-hidden="true" />
          {saving ? 'Saving…' : 'Save SEO settings'}
        </button>
        {saved ? (
          <span role="status" className="text-sm text-success">
            Saved
          </span>
        ) : null}
      </div>
    </form>
  )
}

/** The SEO plugin's admin half: the check beside posts and pages, and a Settings tab. */
export const seoAdmin = defineAdminPlugin({
  slug: SEO_SLUG,
  setup({ slots, request }) {
    slots.addFill('editor:sidebar', {
      id: 'check',
      meta: { title: 'SEO check' },
      when: (props) => (CHECKED_TYPES as readonly string[]).includes(props.postType),
      component: (props: EditorSlotProps) => <SeoCheck {...props} request={request} />,
    })
    slots.addFill('settings:tabs', {
      id: 'settings',
      meta: { label: 'SEO' },
      capability: 'plugin.manage',
      component: () => <SeoSettings request={request} />,
    })
  },
})

export default seoAdmin
