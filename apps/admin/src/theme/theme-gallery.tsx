import type { ThemeCategory, ThemeSummary } from '@funa-cms/core-sdk'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Brush, CheckCircle2, ExternalLink, Eye, Languages, LayoutGrid, Power } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { ErrorAlert, Field } from '../components/form'
import { Loading, NoAccess, PageHeader } from '../components/page'
import { SampleContentHint } from '../components/sample-content'
import { Dialog } from '../components/ui'
import { useAdmin } from '../context'
import { hasCapability, meQuery, themesQuery } from '../queries'
import { useSetting } from '../settings/use-setting'
import { categoryInfo, categoryOf } from './catalog'
import { ThemeThumbnail } from './preview'

/** The theme the website uses when the site names one that isn't installed. */
export const FALLBACK_THEME = 'default'

/**
 * Every installed theme, the one in use first and largest. Each shows the real site in it; Preview
 * opens it in the editor without changing the site, Activate puts it in use, and Customize opens the
 * editor for the theme in use.
 */
export function ThemeGalleryPage() {
  const { api } = useAdmin()
  const { data: me } = useQuery(meQuery(api))
  const themes = useQuery(themesQuery(api))
  const setting = useSetting('theme.active')
  const [filter, setFilter] = useState<ThemeCategory | 'all'>('all')
  const [activating, setActivating] = useState<ThemeSummary | null>(null)

  if (!me) return <Loading />
  if (!hasCapability(me, 'settings.manage')) {
    return (
      <NoAccess module="themes" title="Theme">
        Your role doesn’t include changing how the site looks.
      </NoAccess>
    )
  }

  const customize = (
    <Link to="/theme/edit" search={{}} className="btn btn-primary btn-sm">
      <Brush size={16} aria-hidden="true" />
      Customize
    </Link>
  )
  const header = (
    <PageHeader
      module="themes"
      title="Theme"
      description="Pick the design for your site, then make it yours: colours, fonts, layout, header and footer."
      actions={
        <>
          <a className="btn btn-sm" href="/" target="_blank" rel="noopener">
            <ExternalLink size={16} aria-hidden="true" />
            View the site
          </a>
          {customize}
        </>
      }
    />
  )
  if (themes.isLoading || setting.data === undefined) {
    return (
      <div className="flex flex-col gap-6">
        {header}
        <Loading />
      </div>
    )
  }

  const live = setting.data
  const installed = themes.data ?? null
  if (installed === null) {
    return (
      <div className="flex flex-col gap-6">
        {header}
        <Unreachable live={live} setting={setting} />
      </div>
    )
  }

  const current = installed.find((theme) => theme.slug === live.slug)
  const kinds = [...new Set(installed.map(categoryOf))]
  const shown = installed.filter((theme) => filter === 'all' || categoryOf(theme) === filter)

  const activate = async () => {
    if (!activating) return
    // A theme's options belong to it, so a newly activated one starts with its own look.
    if (await setting.save({ slug: activating.slug, options: {} })) setActivating(null)
  }

  return (
    <div className="flex flex-col gap-6">
      {header}
      {hasCapability(me, 'import.run') ? <SampleContentHint /> : null}
      {current ? null : (
        <div role="alert" className="alert alert-warning alert-soft">
          <span>
            The site is set to “{live.slug}”, which isn’t installed, so it shows the{' '}
            {FALLBACK_THEME} theme. Activate one below.
          </span>
        </div>
      )}
      {setting.saved ? (
        <p role="status" className="alert alert-success alert-soft text-sm">
          Saved. The site uses {current?.name ?? live.slug} now.
        </p>
      ) : null}

      {current ? (
        <section
          aria-label="The theme in use"
          className="card overflow-hidden bg-base-100 lg:grid lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]"
        >
          <ThemeThumbnail theme={current.slug} options={live.options} />
          <div className="flex flex-col gap-3 p-5 sm:p-6">
            <p className="flex items-center gap-1.5 text-sm font-semibold text-success">
              <CheckCircle2 size={16} aria-hidden="true" />
              In use on your site
            </p>
            <h2 className="text-2xl font-semibold tracking-tight">{current.name}</h2>
            <CategoryBadge theme={current} />
            {current.description ? (
              <p className="text-sm opacity-75">{current.description}</p>
            ) : null}
            {current.style ? <PaletteDots theme={current} /> : null}
            <div className="mt-auto flex flex-wrap gap-2 pt-2">
              {customize}
              <a className="btn btn-sm" href="/" target="_blank" rel="noopener">
                <ExternalLink size={16} aria-hidden="true" />
                View the site
              </a>
            </div>
          </div>
        </section>
      ) : null}

      <section aria-labelledby="all-themes" className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="all-themes" className="text-lg font-semibold">
            All themes <span className="font-normal opacity-55">({installed.length})</span>
          </h2>
          {kinds.length > 1 ? (
            <fieldset className="flex flex-wrap gap-1.5">
              <legend className="sr-only">Show themes for</legend>
              <FilterChip
                label="All"
                icon={LayoutGrid}
                pressed={filter === 'all'}
                onClick={() => setFilter('all')}
              />
              {kinds.map((kind) => (
                <FilterChip
                  key={kind}
                  label={categoryInfo[kind].label}
                  icon={categoryInfo[kind].icon}
                  pressed={filter === kind}
                  onClick={() => setFilter(kind)}
                />
              ))}
            </fieldset>
          ) : null}
        </div>
        <ul aria-label="Installed themes" className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
          {shown.map((theme) => {
            const isLive = theme.slug === live.slug
            return (
              <li
                key={theme.slug}
                aria-label={theme.name}
                className={`card overflow-hidden bg-base-100 transition-[box-shadow,border-color] ${
                  isLive ? 'border-success/50 ring-2 ring-success/20' : 'card-interactive'
                }`}
              >
                <ThemeThumbnail theme={theme.slug} options={isLive ? live.options : {}} />
                <div className="flex flex-1 flex-col gap-2 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-semibold">
                      {theme.name}{' '}
                      <span className="text-xs font-normal opacity-55">{theme.version}</span>
                    </h3>
                    <CategoryBadge theme={theme} />
                  </div>
                  {theme.description ? (
                    <p className="line-clamp-2 text-sm opacity-70" title={theme.description}>
                      {theme.description}
                    </p>
                  ) : null}
                  {Object.keys(theme.menus).length > 0 ? (
                    <p className="truncate text-xs opacity-55">
                      Menus: {Object.values(theme.menus).join(', ')}
                    </p>
                  ) : null}
                  <div className="mt-auto flex flex-wrap gap-2 pt-2">
                    {isLive ? (
                      <>
                        <span className="badge badge-success badge-soft gap-1 self-center">
                          <CheckCircle2 size={12} aria-hidden="true" />
                          Active
                        </span>
                        <Link
                          to="/theme/edit"
                          search={{}}
                          className="btn btn-sm ms-auto"
                          aria-label={`Customize ${theme.name}`}
                        >
                          <Brush size={14} aria-hidden="true" />
                          Customize
                        </Link>
                      </>
                    ) : (
                      <>
                        <Link
                          to="/theme/edit"
                          search={{ theme: theme.slug }}
                          className="btn btn-sm"
                          aria-label={`Preview ${theme.name}`}
                        >
                          <Eye size={14} aria-hidden="true" />
                          Preview
                        </Link>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm ms-auto"
                          aria-label={`Activate ${theme.name}`}
                          onClick={() => setActivating(theme)}
                        >
                          <Power size={14} aria-hidden="true" />
                          Activate
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </li>
            )
          })}
        </ul>
      </section>

      <Dialog
        open={activating !== null}
        title={`Use ${activating?.name ?? ''} on your site?`}
        onClose={() => setActivating(null)}
        actions={
          <>
            <button type="button" className="btn" onClick={() => setActivating(null)}>
              Not now
            </button>
            {activating ? (
              <Link to="/theme/edit" search={{ theme: activating.slug }} className="btn">
                <Brush size={16} aria-hidden="true" />
                Customize first
              </Link>
            ) : null}
            <button
              type="button"
              className="btn btn-primary"
              disabled={setting.saving}
              onClick={() => void activate()}
            >
              <Power size={16} aria-hidden="true" />
              Activate
            </button>
          </>
        }
      >
        {setting.error ? <ErrorAlert>{setting.error}</ErrorAlert> : null}
        <p>
          Visitors see it straight away. It starts with its own colours and fonts, which you can
          change under Customize. Your posts, pages, menus and your own header and footer stay as
          they are.
        </p>
      </Dialog>
    </div>
  )
}

function FilterChip({
  label,
  icon: Icon,
  pressed,
  onClick,
}: {
  label: string
  icon: (typeof categoryInfo)[ThemeCategory]['icon']
  pressed: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={`btn btn-sm rounded-full ${pressed ? 'btn-primary' : ''}`}
    >
      <Icon size={14} aria-hidden="true" />
      {label}
    </button>
  )
}

function CategoryBadge({ theme }: { theme: ThemeSummary }) {
  const { label, icon: Icon } = categoryInfo[categoryOf(theme)]
  return (
    <span className="flex flex-wrap gap-1">
      <span className="badge badge-ghost badge-sm gap-1">
        <Icon size={12} aria-hidden="true" />
        {label}
      </span>
      {theme.rtl ? (
        <span className="badge badge-ghost badge-sm gap-1" title="Supports right-to-left languages">
          <Languages size={12} aria-hidden="true" />
          RTL ready
        </span>
      ) : null}
    </span>
  )
}

/** The theme's palettes as dots, so the choices on offer show at a glance. */
function PaletteDots({ theme }: { theme: ThemeSummary }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-xs opacity-60">Palettes:</span>
      {theme.style?.palettes.map((palette) => (
        <span
          key={palette.id}
          title={palette.label}
          className="flex overflow-hidden rounded-full border border-base-content/10"
        >
          <span className="size-4" style={{ background: palette.colors.background }} />
          <span className="size-4" style={{ background: palette.colors.accent }} />
        </span>
      ))}
    </div>
  )
}

/** When the website can't be reached its themes can't be listed, but one can still be named. */
function Unreachable({
  live,
  setting,
}: {
  live: { slug: string; options: Record<string, unknown> }
  setting: ReturnType<typeof useSetting<'theme.active'>>
}) {
  const [slug, setSlug] = useState(live.slug)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    void setting.save({ slug, options: slug === live.slug ? live.options : {} })
  }
  return (
    <form onSubmit={submit} className="card flex max-w-xl flex-col gap-4 bg-base-100 p-5">
      <div role="alert" className="alert alert-warning alert-soft text-sm">
        The website can’t be reached, so its themes can’t be listed. Start it, or type the theme’s
        name below.
      </div>
      <Field
        label="Theme"
        required
        maxLength={64}
        value={slug}
        onChange={(event) => setSlug(event.target.value.trim())}
      />
      {setting.error ? <ErrorAlert>{setting.error}</ErrorAlert> : null}
      <div className="flex items-center gap-3">
        <button type="submit" className="btn btn-primary btn-sm" disabled={setting.saving}>
          Save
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
