import type { ThemeSummary } from '@funa-cms/core-sdk'
import {
  isSectionType,
  type SettingsValue,
  sectionTypeInfo,
  type ThemeLayout,
  themeLayoutChoices,
  themeLayoutSchema,
} from '@funa-cms/shared'
import { useQuery } from '@tanstack/react-query'
import { getRouteApi, Link, useBlocker } from '@tanstack/react-router'
import {
  ArrowLeft,
  Check,
  ChevronDown,
  Code2,
  ExternalLink,
  Eye,
  Fingerprint,
  Globe,
  Languages,
  LayoutList,
  LayoutTemplate,
  type LucideIcon,
  Monitor,
  Moon,
  MousePointerClick,
  Palette,
  PanelsTopLeft,
  PilcrowLeft,
  PilcrowRight,
  Redo2,
  RotateCcw,
  Ruler,
  Save,
  Settings2,
  SlidersHorizontal,
  Smartphone,
  Sun,
  Tablet,
  Type,
  Undo2,
} from 'lucide-react'
import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { ErrorAlert, Field } from '../components/form'
import { Loading, NoAccess } from '../components/page'
import { Dialog } from '../components/ui'
import { useAdmin } from '../context'
import { hasCapability, meQuery, themesQuery } from '../queries'
import { SiteCssSettings } from '../settings/sections'
import { SiteParts, usePublishedParts } from '../settings/site-design'
import { useSetting } from '../settings/use-setting'
import { categoryInfo, categoryOf } from './catalog'
import {
  editingLayoutOf,
  homeOf,
  isPagePart,
  layoutSaves,
  PAGE_PARTS,
  SectionsTab,
  sectionName,
} from './editor-sections'
import { OwnFonts } from './own-fonts'
import { useLookPreview } from './preview'
import { usePreviewInspector } from './preview-inspector'
import { LogoSettings, SocialLinksSettings } from './site-identity'
import { FALLBACK_THEME } from './theme-gallery'

const route = getRouteApi('/authed/theme/edit')

type Look = SettingsValue<'theme.active'>
type ThemeStyleSummary = NonNullable<ThemeSummary['style']>

const HEX = /^#[0-9a-fA-F]{6}$/

const stringOption = (options: Record<string, unknown>, key: string) =>
  typeof options[key] === 'string' ? (options[key] as string) : undefined

/** The options with one changed, or taken out when it goes back to the theme's own. */
const withOption = (options: Record<string, unknown>, key: string, value: string | undefined) => {
  const next = { ...options }
  if (value === undefined) delete next[key]
  else next[key] = value
  return next
}

/** The editor's three tabs, as Shopify, Squarespace and Framer group theirs. */
export const EDITOR_TABS = [
  {
    id: 'sections',
    label: 'Sections',
    icon: LayoutList,
    hint: 'Arrange the home page, and choose what every page shows.',
  },
  {
    id: 'styles',
    label: 'Styles',
    icon: Palette,
    hint: 'The theme, its colours, fonts, spacing and shape.',
  },
  {
    id: 'settings',
    label: 'Settings',
    icon: Settings2,
    hint: 'The site’s name and logo, its direction, and more.',
  },
] as const satisfies readonly { id: string; label: string; icon: LucideIcon; hint: string }[]
type EditorTab = (typeof EDITOR_TABS)[number]['id']

/** The groups of choices under Styles and Settings, opened one at a time. */
export const EDITOR_GROUPS = [
  {
    id: 'theme',
    tab: 'styles',
    label: 'Theme',
    icon: LayoutTemplate,
    hint: 'Switch to another design.',
  },
  {
    id: 'colours',
    tab: 'styles',
    label: 'Colours',
    icon: Palette,
    hint: 'A palette, an accent, light or dark.',
  },
  {
    id: 'fonts',
    tab: 'styles',
    label: 'Fonts',
    icon: Type,
    hint: 'The fonts, and how large text is.',
  },
  {
    id: 'layout',
    tab: 'styles',
    label: 'Spacing & shape',
    icon: Ruler,
    hint: 'Width, spacing, corners and buttons.',
  },
  {
    id: 'site',
    tab: 'settings',
    label: 'Site identity',
    icon: Fingerprint,
    hint: 'The site’s name, tagline, logo and social links.',
  },
  {
    id: 'direction',
    tab: 'settings',
    label: 'Direction',
    icon: Languages,
    hint: 'Left to right, or right to left for Arabic, Hebrew, Persian and Urdu.',
  },
  {
    id: 'parts',
    tab: 'settings',
    label: 'Header & footer builder',
    icon: PanelsTopLeft,
    hint: 'A header, footer, post page or list page of your own, block by block.',
  },
  {
    id: 'css',
    tab: 'settings',
    label: 'Custom CSS',
    icon: Code2,
    hint: 'Styles of your own, for super admins.',
  },
] as const satisfies readonly {
  id: string
  tab: Exclude<EditorTab, 'sections'>
  label: string
  icon: LucideIcon
  hint: string
}[]
type EditorGroup = (typeof EDITOR_GROUPS)[number]

/** Everything the editor's address can open: a tab, or a group of choices within one. */
export const EDITOR_PANELS = [...EDITOR_TABS, ...EDITOR_GROUPS]
export type EditorPanel = (typeof EDITOR_PANELS)[number]['id']

const DEVICES = [
  { id: 'desktop', label: 'Desktop', icon: Monitor, width: null },
  { id: 'tablet', label: 'Tablet', icon: Tablet, width: 820 },
  { id: 'phone', label: 'Phone', icon: Smartphone, width: 390 },
] as const

/** Changes in one group, such as typing in one field, within this long are one step to undo. */
const COALESCE_MS = 1500

/**
 * The theme editor: the real site in the middle at desktop, tablet or phone width, and beside it
 * three tabs. Sections lists the page's parts to drag into order, hide, add and fill in; Styles has
 * the theme and its look; Settings the site's identity and the rest. Parts of the preview can be
 * clicked to edit them. Every change shows at once and is kept in a history to undo and redo;
 * nothing reaches visitors until it's saved.
 */
export function ThemeEditorPage() {
  const { api } = useAdmin()
  const { data: me } = useQuery(meQuery(api))
  const search = route.useSearch()
  const setting = useSetting('theme.active')
  const themes = useQuery(themesQuery(api))

  if (!me) return <Loading />
  if (!hasCapability(me, 'settings.manage')) {
    return (
      <NoAccess module="themes" title="Theme">
        Your role doesn’t include changing how the site looks.
      </NoAccess>
    )
  }
  if (setting.data === undefined || themes.isLoading) return <Loading />
  return (
    <Editor
      // A new theme asked for from the gallery starts the editor afresh.
      key={search.theme ?? ''}
      live={setting.data}
      requested={search.theme}
      installed={themes.data ?? null}
      setting={setting}
      codes={hasCapability(me, 'code.manage')}
    />
  )
}

function Editor({
  live,
  requested,
  installed,
  setting,
  codes,
}: {
  live: Look
  requested: string | undefined
  installed: ThemeSummary[] | null
  setting: ReturnType<typeof useSetting<'theme.active'>>
  codes: boolean
}) {
  const navigate = route.useNavigate()
  const { panel: asked = 'sections' } = route.useSearch()
  const groups = EDITOR_GROUPS.filter((each) => each.id !== 'css' || codes)
  const group = groups.find((each) => each.id === asked)
  const tab: EditorTab = group
    ? group.tab
    : (EDITOR_TABS.find((each) => each.id === asked)?.id ??
      (asked === 'css' ? 'settings' : 'sections'))
  const openPanel = (id: EditorPanel) =>
    void navigate({ search: (current) => ({ ...current, panel: id }), replace: true })
  const toggleGroup = (each: EditorGroup) => openPanel(group?.id === each.id ? each.tab : each.id)

  const [saved, setSaved] = useState<Look>(live)
  // A theme asked for from the gallery is tried here unsaved, with its own look.
  const start: Look = requested && requested !== live.slug ? { slug: requested, options: {} } : live
  const [history, setHistory] = useState<{ past: Look[]; present: Look; future: Look[] }>({
    past: [],
    present: start,
    future: [],
  })
  const lastGroup = useRef<{ key: string; at: number } | null>(null)
  const [device, setDevice] = useState<(typeof DEVICES)[number]['id']>('desktop')
  const [mobileView, setMobileView] = useState<'tools' | 'preview'>('tools')
  const [selected, setSelected] = useState<string | null>(null)
  const [inspecting, setInspecting] = useState(true)
  const look = history.present
  const changed = JSON.stringify(look) !== JSON.stringify(saved)
  const chosen = installed?.find((theme) => theme.slug === look.slug)
  const layout = editingLayoutOf(look.options)
  const saves = layoutSaves(look.options)
  const home = homeOf(layout, chosen)
  const preview = useLookPreview(look.slug, look.options)
  const general = useSetting('site.general')
  const built = usePublishedParts()

  const describe = (id: string, kind: string) => {
    if (id === 'built-header') return 'Your own header: edit in the builder'
    if (id === 'built-footer') return 'Your own footer: edit in the builder'
    if (isPagePart(id)) return PAGE_PARTS[id].label
    const section = home.find((each) => each.id === id)
    if (section) return sectionName(section)
    return isSectionType(kind) ? sectionTypeInfo[kind].label : id
  }
  const inspector = usePreviewInspector({
    frame: preview.frame,
    inspecting,
    selected: tab === 'sections' ? selected : null,
    describe,
    onSelect: (id) => {
      setMobileView('tools')
      // A part of the site's own opens where it's built; anything else, in Sections.
      if (id.startsWith('built-')) return openPanel('parts')
      setSelected(id)
      if (tab !== 'sections') openPanel('sections')
    },
  })

  /** A new step in the history; one in the same group as the last, moments later, joins it. */
  const change = (next: Look, coalesce?: string) => {
    const now = Date.now()
    const last = lastGroup.current
    const join = coalesce !== undefined && last?.key === coalesce && now - last.at < COALESCE_MS
    lastGroup.current = coalesce === undefined ? null : { key: coalesce, at: now }
    setHistory(({ past, present }) =>
      join
        ? { past, present: next, future: [] }
        : { past: [...past, present].slice(-50), present: next, future: [] },
    )
  }
  const undo = () => {
    lastGroup.current = null
    setHistory(({ past, present, future }) =>
      past.length === 0
        ? { past, present, future }
        : {
            past: past.slice(0, -1),
            present: past[past.length - 1] as Look,
            future: [present, ...future],
          },
    )
  }
  const redo = () => {
    lastGroup.current = null
    setHistory(({ past, present, future }) =>
      future.length === 0
        ? { past, present, future }
        : { past: [...past, present], present: future[0] as Look, future: future.slice(1) },
    )
  }

  // Ctrl+Z and Ctrl+Shift+Z (or Ctrl+Y), except while typing, where they belong to the field.
  // biome-ignore lint/correctness/useExhaustiveDependencies: undo and redo only use refs and setters.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return
      const target = event.target as HTMLElement | null
      if (target?.closest('input:not([type=radio]):not([type=checkbox]), textarea, select')) return
      const key = event.key.toLowerCase()
      if (key === 'z' && !event.shiftKey) {
        event.preventDefault()
        undo()
      } else if ((key === 'z' && event.shiftKey) || key === 'y') {
        event.preventDefault()
        redo()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const blocker = useBlocker({
    shouldBlockFn: ({ current, next }) => changed && current.pathname !== next.pathname,
    enableBeforeUnload: () => changed,
    withResolver: true,
  })

  // A theme's look belongs to that theme, so switching starts the new one afresh, apart from what
  // the header, footer and posts show, which every theme offers. Its sections are its own.
  const chooseTheme = (slug: string) => {
    setSelected(null)
    if (slug === saved.slug) return change({ slug, options: saved.options })
    const { header, footer, post } = layout
    change({ slug, options: look.options['layout'] ? { layout: { header, footer, post } } : {} })
  }
  const setOption = (key: string, value: string | undefined) =>
    change({ slug: look.slug, options: withOption(look.options, key, value) })
  const setLayout = (next: ThemeLayout, coalesce?: string) =>
    change({ slug: look.slug, options: { ...look.options, layout: next } }, coalesce)

  const save = async () => {
    // Saved tidied, as the site reads it: text trimmed, and anything left out filled in.
    const tidied = themeLayoutSchema.safeParse(look.options['layout'])
    const stored: Look = tidied.success
      ? { ...look, options: { ...look.options, layout: tidied.data } }
      : look
    if (await setting.save(stored)) {
      setSaved(stored)
      // The tidied look stands in for the one saved, without a step of its own to undo.
      if (stored !== look) setHistory((current) => ({ ...current, present: stored }))
    }
  }

  const frameWidth = DEVICES.find((each) => each.id === device)?.width ?? null
  const switching = look.slug !== saved.slug
  const reloadPreview = () => preview.frame.current?.contentWindow?.location.reload()
  const shown = (tabId: EditorTab) => groups.filter((each) => each.tab === tabId)

  return (
    <div className="fixed inset-0 z-[60] flex flex-col bg-base-200">
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-base-content/10 bg-base-100 px-2 sm:px-3">
        <Link to="/theme" className="btn btn-ghost btn-sm" aria-label="Back to the themes">
          <ArrowLeft size={16} aria-hidden="true" className="rtl:-scale-x-100" />
          <span className="hidden sm:inline">Themes</span>
        </Link>
        <button
          type="button"
          onClick={() => openPanel('theme')}
          className="group flex min-w-0 items-center gap-2 rounded-lg border-s border-base-content/10 px-3 py-1 text-start hover:bg-base-content/5"
          title="Change the theme"
        >
          <span className="min-w-0">
            <span className="flex items-center gap-1 truncate text-sm font-semibold leading-tight">
              {chosen?.name ?? look.slug}
              <ChevronDown size={14} aria-hidden="true" className="shrink-0 opacity-50" />
            </span>
            <span className="block truncate text-xs leading-tight opacity-60">
              {switching ? 'Trying it out: not on your site yet' : 'In use on your site'}
            </span>
          </span>
          <span className="sr-only">Change the theme</span>
        </button>
        <fieldset className="join mx-auto hidden md:inline-flex">
          <legend className="sr-only">Preview width</legend>
          {DEVICES.map((each) => {
            const Icon = each.icon
            return (
              <button
                key={each.id}
                type="button"
                className={`btn btn-sm join-item ${device === each.id ? 'btn-active' : 'btn-ghost'}`}
                aria-pressed={device === each.id}
                aria-label={each.label}
                title={each.label}
                onClick={() => setDevice(each.id)}
              >
                <Icon size={16} aria-hidden="true" />
              </button>
            )
          })}
        </fieldset>
        <div className="ms-auto flex items-center gap-1 md:ms-0">
          {changed && !saves ? (
            <span role="status" className="badge badge-error badge-soft badge-sm">
              A section needs fixing
            </span>
          ) : changed ? (
            <span className="badge badge-warning badge-soft badge-sm hidden lg:inline-flex">
              Not saved yet
            </span>
          ) : setting.saved ? (
            <span role="status" className="flex items-center gap-1 text-sm text-success">
              <Check size={14} aria-hidden="true" />
              Saved
            </span>
          ) : null}
          <button
            type="button"
            className="btn btn-ghost btn-sm btn-square"
            aria-label="Undo"
            title="Undo (Ctrl+Z)"
            disabled={history.past.length === 0}
            onClick={undo}
          >
            <Undo2 size={16} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm btn-square"
            aria-label="Redo"
            title="Redo (Ctrl+Shift+Z)"
            disabled={history.future.length === 0}
            onClick={redo}
          >
            <Redo2 size={16} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm btn-square xl:w-auto xl:px-3"
            aria-label="Discard changes"
            title="Discard changes"
            disabled={!changed}
            onClick={() => change(saved)}
          >
            <RotateCcw size={16} aria-hidden="true" />
            <span className="hidden xl:inline">Discard</span>
          </button>
          {preview.src ? (
            <a
              className="btn btn-ghost btn-sm btn-square"
              href={preview.src}
              target="_blank"
              rel="noopener"
              aria-label="Open the preview in a new tab"
              title="Open the preview in a new tab"
            >
              <ExternalLink size={16} aria-hidden="true" />
            </a>
          ) : null}
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={setting.saving || !changed || !saves}
            title={saves ? undefined : 'A section has something to fix before saving'}
            onClick={() => void save()}
          >
            <Save size={16} aria-hidden="true" />
            Save
          </button>
        </div>
      </header>
      {setting.error ? (
        <div className="px-3 pt-2">
          <ErrorAlert>{setting.error}</ErrorAlert>
        </div>
      ) : null}
      {switching ? (
        <p className="bg-info/10 px-4 py-1.5 text-center text-xs text-info">
          Saving makes {chosen?.name ?? look.slug} your site’s theme.
        </p>
      ) : null}

      {/* On a phone, tools and preview take turns. */}
      <div className="join flex border-b border-base-content/10 bg-base-100 p-1 md:hidden">
        <button
          type="button"
          className={`btn btn-sm join-item flex-1 ${mobileView === 'tools' ? 'btn-active' : 'btn-ghost'}`}
          aria-pressed={mobileView === 'tools'}
          onClick={() => setMobileView('tools')}
        >
          <SlidersHorizontal size={14} aria-hidden="true" />
          Edit
        </button>
        <button
          type="button"
          className={`btn btn-sm join-item flex-1 ${mobileView === 'preview' ? 'btn-active' : 'btn-ghost'}`}
          aria-pressed={mobileView === 'preview'}
          onClick={() => setMobileView('preview')}
        >
          <Eye size={14} aria-hidden="true" />
          Preview
        </button>
      </div>

      <div className="flex min-h-0 flex-1">
        <aside
          aria-label="Edit the theme"
          className={`min-w-0 flex-1 flex-col bg-base-100 md:flex md:w-[22rem] md:flex-none md:border-e md:border-base-content/10 ${mobileView === 'tools' ? 'flex' : 'hidden'}`}
        >
          <EditorTabs
            tab={tab}
            onTab={(id) => {
              if (id !== tab) openPanel(id)
            }}
          />
          <div
            id={`editor-tab-${tab}`}
            role="tabpanel"
            aria-labelledby={`editor-tab-${tab}-button`}
            className="min-h-0 flex-1 overflow-y-auto"
          >
            {tab === 'sections' ? (
              <div className="p-4">
                {chosen ? (
                  <SectionsTab
                    theme={chosen}
                    layout={layout}
                    onLayout={setLayout}
                    selected={selected}
                    onSelect={setSelected}
                    siteTagline={general.data?.tagline ?? ''}
                    built={built}
                    onOpenBuilder={() => openPanel('parts')}
                  />
                ) : (
                  <p className="rounded-xl bg-base-200 p-4 text-sm opacity-75">
                    “{look.slug}” isn’t installed, so its sections can’t be shown. Choose a theme
                    under Styles.
                  </p>
                )}
              </div>
            ) : (
              <div className="flex flex-col">
                {shown(tab).map((each) => (
                  <Accordion
                    key={each.id}
                    group={each}
                    open={group?.id === each.id}
                    onToggle={() => toggleGroup(each)}
                  >
                    {each.id === 'theme' ? (
                      <ThemePanel
                        installed={installed}
                        look={look}
                        live={saved}
                        onChoose={chooseTheme}
                        onType={(slug) => change({ slug, options: {} })}
                      />
                    ) : null}
                    {each.id === 'colours' ? (
                      chosen?.style ? (
                        <ColoursPanel
                          style={chosen.style}
                          options={look.options}
                          onChange={setOption}
                        />
                      ) : (
                        <NoStyle />
                      )
                    ) : null}
                    {each.id === 'fonts' ? (
                      <FontsPanel
                        style={chosen?.style ?? null}
                        options={look.options}
                        onChange={setOption}
                      />
                    ) : null}
                    {each.id === 'layout' ? (
                      <LayoutPanel options={look.options} onChange={setOption} />
                    ) : null}
                    {each.id === 'direction' ? (
                      <DirectionPanel theme={chosen} options={look.options} onChange={setOption} />
                    ) : null}
                    {each.id === 'site' ? <SitePanel onSaved={reloadPreview} /> : null}
                    {each.id === 'parts' ? <PartsPanel /> : null}
                    {each.id === 'css' && codes ? <SiteCssSettings /> : null}
                  </Accordion>
                ))}
              </div>
            )}
          </div>
        </aside>

        <main
          aria-label="Preview"
          className={`min-w-0 flex-1 flex-col items-center gap-2 overflow-auto p-3 sm:p-4 md:flex ${mobileView === 'preview' ? 'flex' : 'hidden'}`}
        >
          <div className="flex w-full items-center justify-between gap-3">
            <fieldset className="join">
              <legend className="sr-only">What clicking the preview does</legend>
              <button
                type="button"
                className={`btn btn-xs join-item ${inspecting ? 'btn-primary' : 'btn-ghost bg-base-100'}`}
                aria-pressed={inspecting}
                onClick={() => setInspecting(true)}
              >
                <MousePointerClick size={13} aria-hidden="true" />
                Click to edit
              </button>
              <button
                type="button"
                className={`btn btn-xs join-item ${inspecting ? 'btn-ghost bg-base-100' : 'btn-primary'}`}
                aria-pressed={!inspecting}
                onClick={() => setInspecting(false)}
              >
                <Globe size={13} aria-hidden="true" />
                Browse
              </button>
            </fieldset>
            <p className="hidden truncate text-xs opacity-60 sm:block">
              {inspecting
                ? 'Click any outlined part of the page to edit it.'
                : 'Links work as they do on the site.'}
            </p>
          </div>
          {preview.error ? (
            <ErrorAlert>The preview couldn’t be made: {preview.error}</ErrorAlert>
          ) : null}
          {chosen || installed === null ? (
            <div
              className={`flex h-full min-h-[28rem] w-full flex-col overflow-hidden bg-white shadow-[var(--of-shadow-lift)] transition-[max-width] duration-300 ${
                frameWidth ? 'rounded-[1.75rem] border-[6px] border-neutral' : 'rounded-box'
              }`}
              style={{ maxWidth: frameWidth ? `${frameWidth + 12}px` : '100%' }}
            >
              {preview.src ? (
                <iframe
                  ref={preview.frame}
                  title="Preview of the website"
                  src={preview.src}
                  onLoad={() => {
                    preview.onLoad()
                    inspector.onLoad()
                  }}
                  className="block h-full w-full flex-1 border-0"
                />
              ) : (
                <div className="flex flex-1 items-center justify-center">
                  <Loading label="Loading the preview" />
                </div>
              )}
            </div>
          ) : (
            <p className="m-auto max-w-sm text-center text-sm opacity-70">
              “{look.slug}” isn’t installed, so it can’t be shown. Choose a theme under Styles.
            </p>
          )}
        </main>
      </div>

      <Dialog
        open={blocker.status === 'blocked'}
        title="Leave without saving?"
        onClose={() => blocker.reset?.()}
        actions={
          <>
            <button type="button" className="btn" onClick={() => blocker.reset?.()}>
              Stay
            </button>
            <button type="button" className="btn btn-error" onClick={() => blocker.proceed?.()}>
              Leave
            </button>
          </>
        }
      >
        <p>Your changes to the theme haven’t been saved, and will be lost.</p>
      </Dialog>
    </div>
  )
}

/** Sections, Styles and Settings, moved between with a click or the arrow keys. */
function EditorTabs({ tab, onTab }: { tab: EditorTab; onTab: (id: EditorTab) => void }) {
  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const at = EDITOR_TABS.findIndex((each) => each.id === tab)
    const rtl = document.documentElement.dir === 'rtl'
    const step =
      event.key === 'ArrowRight' ? (rtl ? -1 : 1) : event.key === 'ArrowLeft' ? (rtl ? 1 : -1) : 0
    const to =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? EDITOR_TABS.length - 1
          : step === 0
            ? -1
            : (at + step + EDITOR_TABS.length) % EDITOR_TABS.length
    const next = EDITOR_TABS[to]
    if (!next) return
    event.preventDefault()
    onTab(next.id)
    document.getElementById(`editor-tab-${next.id}-button`)?.focus()
  }
  return (
    <div
      role="tablist"
      aria-label="Edit the theme"
      onKeyDown={onKeyDown}
      className="grid shrink-0 grid-cols-3 gap-1 border-b border-base-content/10 p-2"
    >
      {EDITOR_TABS.map((each) => {
        const Icon = each.icon
        const active = each.id === tab
        return (
          <button
            key={each.id}
            id={`editor-tab-${each.id}-button`}
            type="button"
            role="tab"
            aria-selected={active}
            aria-controls={`editor-tab-${each.id}`}
            tabIndex={active ? 0 : -1}
            title={each.hint}
            onClick={() => onTab(each.id)}
            className={`flex items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-sm font-medium transition-colors ${
              active
                ? 'bg-primary/12 text-primary'
                : 'text-base-content/70 hover:bg-base-content/5 hover:text-base-content'
            }`}
          >
            <Icon size={16} aria-hidden="true" />
            {each.label}
          </button>
        )
      })}
    </div>
  )
}

/** One group of choices that opens in place; opening another closes it. */
function Accordion({
  group,
  open,
  onToggle,
  children,
}: {
  group: EditorGroup
  open: boolean
  onToggle: () => void
  children: ReactNode
}) {
  const id = useId()
  const Icon = group.icon
  return (
    <section className="border-b border-base-content/8">
      <h2>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={open ? id : undefined}
          // Named by its label alone; the hint describes it.
          aria-labelledby={`${id}-label`}
          aria-describedby={`${id}-hint`}
          onClick={onToggle}
          className={`flex w-full items-center gap-3 px-4 py-3 text-start transition-colors hover:bg-base-content/4 ${open ? 'bg-base-content/3' : ''}`}
        >
          <span
            className={`grid size-8 shrink-0 place-items-center rounded-lg ${open ? 'bg-primary/12 text-primary' : 'bg-base-200 text-base-content/70'}`}
          >
            <Icon size={16} aria-hidden="true" />
          </span>
          <span className="min-w-0 flex-1">
            <span id={`${id}-label`} className="block text-sm font-medium">
              {group.label}
            </span>
            <span id={`${id}-hint`} className="block truncate text-xs opacity-60">
              {group.hint}
            </span>
          </span>
          <ChevronDown
            size={16}
            aria-hidden="true"
            className={`shrink-0 opacity-50 transition-transform ${open ? 'rotate-180' : ''}`}
          />
        </button>
      </h2>
      {open ? (
        <div id={id} className="flex flex-col gap-6 px-4 pt-2 pb-6">
          {children}
        </div>
      ) : null}
    </section>
  )
}

/** A titled group of choices within a panel. */
function Group({
  title,
  children,
  hint,
}: {
  title: string
  children: ReactNode
  hint?: string | undefined
}) {
  const id = useId()
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2.5">
      <h3 id={id} className="text-xs font-semibold tracking-wide uppercase opacity-60">
        {title}
      </h3>
      {children}
      {hint ? <p className="text-xs opacity-60">{hint}</p> : null}
    </section>
  )
}

function NoStyle() {
  return (
    <p className="rounded-xl bg-base-200 p-4 text-sm opacity-75">
      This theme doesn’t offer colour or font choices. Its layout can still be changed under Layout.
    </p>
  )
}

const CARD =
  'flex cursor-pointer items-center gap-3 rounded-xl border border-base-content/10 p-3 transition-colors hover:border-primary/40 has-[:checked]:border-primary has-[:checked]:bg-primary/5 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-primary'

function ThemePanel({
  installed,
  look,
  live,
  onChoose,
  onType,
}: {
  installed: ThemeSummary[] | null
  look: Look
  live: Look
  onChoose: (slug: string) => void
  onType: (slug: string) => void
}) {
  if (installed === null) {
    return (
      <>
        <div role="alert" className="alert alert-warning alert-soft text-sm">
          The website can’t be reached, so its themes can’t be listed. Start it, or type the theme’s
          name below.
        </div>
        <Field
          label="Theme"
          required
          maxLength={64}
          value={look.slug}
          onChange={(event) => onType(event.target.value.trim())}
        />
      </>
    )
  }
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="sr-only">Theme</legend>
      {installed.some((theme) => theme.slug === live.slug) ? null : (
        <div role="alert" className="alert alert-warning alert-soft text-sm">
          The site is set to “{live.slug}”, which isn’t installed, so it shows the {FALLBACK_THEME}{' '}
          theme.
        </div>
      )}
      {installed.map((theme) => {
        const { label, icon: Icon } = categoryInfo[categoryOf(theme)]
        const palette = theme.style?.palettes[0]?.colors
        return (
          <label key={theme.slug} className={CARD}>
            <input
              type="radio"
              name="theme"
              className="radio radio-primary radio-sm"
              checked={look.slug === theme.slug}
              onChange={() => onChoose(theme.slug)}
            />
            <span
              aria-hidden="true"
              className="grid size-10 shrink-0 place-items-center rounded-lg border border-base-content/10"
              style={{
                background: palette?.background ?? 'var(--color-base-200)',
                color: palette?.accent ?? 'currentColor',
              }}
            >
              <Icon size={18} />
            </span>
            <span className="flex min-w-0 flex-col">
              <span className="flex items-center gap-1.5 text-sm font-medium">
                {theme.name}
                {theme.slug === live.slug ? (
                  <span className="badge badge-success badge-soft badge-xs gap-0.5">
                    <Check size={10} aria-hidden="true" />
                    In use
                  </span>
                ) : null}
              </span>
              <span className="text-xs opacity-60">{label}</span>
              {theme.description ? (
                <span className="line-clamp-2 text-xs opacity-60">{theme.description}</span>
              ) : null}
            </span>
          </label>
        )
      })}
    </fieldset>
  )
}

/** A palette as a strip of its main colours. */
function Swatches({ colors }: { colors: ThemeStyleSummary['palettes'][number]['colors'] }) {
  return (
    <span
      className="flex overflow-hidden rounded-lg border border-base-content/10"
      aria-hidden="true"
    >
      {[colors.background, colors.surface, colors.accent, colors.contrast].map((color, index) => (
        // The palette's colours in order; the same colour can appear twice.
        // biome-ignore lint/suspicious/noArrayIndexKey: the list is fixed and never reorders.
        <span key={index} className="block h-7 w-6" style={{ background: color }} />
      ))}
    </span>
  )
}

/** Ready-made accents, so a colour is one click away; any other is a click on the picker. */
const ACCENTS = [
  { name: 'Blue', value: '#2563eb' },
  { name: 'Violet', value: '#7c3aed' },
  { name: 'Pink', value: '#db2777' },
  { name: 'Red', value: '#dc2626' },
  { name: 'Orange', value: '#ea580c' },
  { name: 'Gold', value: '#ca8a04' },
  { name: 'Green', value: '#16a34a' },
  { name: 'Teal', value: '#0d9488' },
  { name: 'Ink', value: '#111827' },
] as const

const MODE_ICONS: Record<string, LucideIcon> = { theme: Monitor, light: Sun, dark: Moon }

function ColoursPanel({
  style,
  options,
  onChange,
}: {
  style: ThemeStyleSummary
  options: Record<string, unknown>
  onChange: (key: string, value: string | undefined) => void
}) {
  const accentId = useId()
  const palette =
    style.palettes.find((each) => each.id === stringOption(options, 'palette')) ?? style.palettes[0]
  const accent = stringOption(options, 'accent')
  const shownAccent =
    accent && HEX.test(accent) ? accent.toLowerCase() : (palette?.colors.accent ?? '#000000')

  return (
    <>
      <Group title="Palette">
        <fieldset className="flex flex-col gap-2">
          <legend className="sr-only">Palette</legend>
          {style.palettes.map((each) => (
            <label key={each.id} className={CARD}>
              <input
                type="radio"
                name="palette"
                className="radio radio-primary radio-sm"
                checked={palette?.id === each.id}
                onChange={() => onChange('palette', each.id)}
              />
              <Swatches colors={each.colors} />
              <span className="flex min-w-0 flex-col text-sm">
                <span>{each.label}</span>
                {each.dark ? <span className="text-xs opacity-60">With a dark version</span> : null}
              </span>
            </label>
          ))}
        </fieldset>
      </Group>

      <Group
        title="Accent"
        hint="For buttons, links and highlights. Text on it is made light or dark to stay readable."
      >
        <div className="flex flex-wrap gap-2">
          {ACCENTS.map((each) => (
            <button
              key={each.value}
              type="button"
              aria-label={`${each.name} accent`}
              aria-pressed={accent?.toLowerCase() === each.value}
              title={each.name}
              onClick={() => onChange('accent', each.value)}
              className="grid size-8 place-items-center rounded-full border-2 border-base-100 shadow-[0_0_0_1px] shadow-base-content/15 transition-transform hover:scale-110 aria-pressed:shadow-[0_0_0_2px] aria-pressed:shadow-primary"
              style={{ background: each.value }}
            >
              {accent?.toLowerCase() === each.value ? (
                <Check size={14} className="text-white" aria-hidden="true" />
              ) : null}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <label htmlFor={accentId} className="flex items-center gap-2 text-sm">
            <input
              id={accentId}
              type="color"
              aria-label="Accent colour"
              className="h-9 w-12 cursor-pointer rounded-field border border-base-content/10"
              value={shownAccent}
              onChange={(event) => onChange('accent', event.target.value)}
            />
            Any colour
          </label>
          {accent ? (
            <button
              type="button"
              className="btn btn-ghost btn-xs"
              onClick={() => onChange('accent', undefined)}
            >
              <RotateCcw size={12} aria-hidden="true" />
              Use the palette’s accent
            </button>
          ) : (
            <span className="text-xs opacity-60">Now: the palette’s own.</span>
          )}
        </div>
      </Group>

      <Group
        title="Light or dark"
        hint={
          palette?.dark
            ? undefined
            : 'This palette has no dark version, so it looks the same either way.'
        }
      >
        <ChoiceTiles
          legend="Light or dark"
          name="colorMode"
          options={themeLayoutChoices.colorMode}
          value={stringOption(options, 'colorMode')}
          onChange={(value) => onChange('colorMode', value)}
          icon={(value) => MODE_ICONS[value ?? 'theme'] ?? Monitor}
          columns={3}
        />
      </Group>
    </>
  )
}

function FontsPanel({
  style,
  options,
  onChange,
}: {
  style: ThemeStyleSummary | null
  options: Record<string, unknown>
  onChange: (key: string, value: string | undefined) => void
}) {
  const font =
    style?.fonts.find((each) => each.id === stringOption(options, 'font')) ?? style?.fonts[0]
  return (
    <>
      {style ? (
        <Group title="Font pairing">
          <fieldset className="flex flex-col gap-2">
            <legend className="sr-only">Font pairing</legend>
            {style.fonts.map((each) => (
              <label key={each.id} className={CARD}>
                <input
                  type="radio"
                  name="font"
                  className="radio radio-primary radio-sm"
                  checked={font?.id === each.id}
                  onChange={() => onChange('font', each.id)}
                />
                <span className="flex min-w-0 flex-col">
                  <span className="text-lg leading-tight" style={{ fontFamily: each.heading }}>
                    {each.label}
                  </span>
                  <span className="text-sm opacity-75" style={{ fontFamily: each.body }}>
                    The quick brown fox jumps over the lazy dog.
                  </span>
                </span>
              </label>
            ))}
          </fieldset>
        </Group>
      ) : (
        <NoStyle />
      )}
      <Group title="Your own fonts">
        <OwnFonts
          headingFont={stringOption(options, 'headingFont')}
          bodyFont={stringOption(options, 'bodyFont')}
          onChoose={onChange}
        />
      </Group>
      <Group title="Text size">
        <ChoiceTiles
          legend="Text size"
          name="textSize"
          options={themeLayoutChoices.textSize}
          value={stringOption(options, 'textSize')}
          onChange={(value) => onChange('textSize', value)}
          sample={(value) => (
            <span
              aria-hidden="true"
              className="font-semibold leading-none"
              style={{
                fontSize:
                  value === 'small' ? 13 : value === 'large' ? 18 : value === 'larger' ? 21 : 15,
              }}
            >
              Aa
            </span>
          )}
          columns={2}
        />
      </Group>
    </>
  )
}

const WIDTH_BARS: Record<string, number> = { theme: 60, narrow: 44, wide: 76, full: 96 }
const SPACE_GAPS: Record<string, number> = { theme: 4, compact: 2, roomy: 7 }

function LayoutPanel({
  options,
  onChange,
}: {
  options: Record<string, unknown>
  onChange: (key: string, value: string | undefined) => void
}) {
  return (
    <>
      <Group title="Page width">
        <ChoiceTiles
          legend="Page width"
          name="width"
          options={themeLayoutChoices.width}
          value={stringOption(options, 'width')}
          onChange={(value) => onChange('width', value)}
          sample={(value) => (
            <span
              aria-hidden="true"
              className="flex h-5 w-10 items-center justify-center rounded border border-current/30"
            >
              <span
                className="h-2.5 rounded-sm bg-current"
                style={{ width: `${WIDTH_BARS[value ?? 'theme'] ?? 60}%` }}
              />
            </span>
          )}
          columns={2}
        />
      </Group>
      <Group title="Spacing">
        <ChoiceTiles
          legend="Spacing"
          name="spacing"
          options={themeLayoutChoices.spacing}
          value={stringOption(options, 'spacing')}
          onChange={(value) => onChange('spacing', value)}
          sample={(value) => (
            <span
              aria-hidden="true"
              className="flex flex-col items-center"
              style={{ gap: SPACE_GAPS[value ?? 'theme'] ?? 4 }}
            >
              <span className="h-1 w-6 rounded-full bg-current" />
              <span className="h-1 w-6 rounded-full bg-current" />
            </span>
          )}
          columns={3}
        />
      </Group>
      <Group title="Corners">
        <ChoiceTiles
          legend="Corners"
          name="corners"
          options={themeLayoutChoices.corners}
          value={stringOption(options, 'corners')}
          onChange={(value) => onChange('corners', value)}
          sample={(value) => (
            <span
              aria-hidden="true"
              className="inline-block size-5 border-2 border-current"
              style={{
                borderRadius:
                  value === 'square' ? 0 : value === 'soft' ? 4 : value === 'round' ? 9 : 3,
              }}
            />
          )}
          columns={2}
        />
      </Group>
      <Group title="Buttons">
        <ChoiceTiles
          legend="Buttons"
          name="buttons"
          options={themeLayoutChoices.buttons}
          value={stringOption(options, 'buttons')}
          onChange={(value) => onChange('buttons', value)}
          sample={(value) => (
            <span
              aria-hidden="true"
              className="inline-block h-4 w-9 bg-current"
              style={{
                borderRadius:
                  value === 'square' ? 0 : value === 'rounded' ? 4 : value === 'pill' ? 99 : 3,
              }}
            />
          )}
          columns={2}
        />
      </Group>
    </>
  )
}

/**
 * One choice from a short list, as tiles with a small picture of each: radios underneath, so arrow
 * keys and screen readers work as they do for any group of options.
 */
function ChoiceTiles({
  legend,
  name,
  options,
  value,
  onChange,
  sample,
  icon,
  columns,
}: {
  legend: string
  name: string
  options: readonly { value: string | undefined; label: string }[]
  value: string | undefined
  onChange: (value: string | undefined) => void
  sample?: (value: string | undefined) => ReactNode
  icon?: (value: string | undefined) => LucideIcon
  columns: 2 | 3
}) {
  const current = options.some((each) => each.value === value) ? value : undefined
  return (
    <fieldset className={`grid gap-2 ${columns === 3 ? 'grid-cols-3' : 'grid-cols-2'}`}>
      <legend className="sr-only">{legend}</legend>
      {options.map((each) => {
        const Icon = icon?.(each.value)
        return (
          <label
            key={each.value ?? 'theme'}
            className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-base-content/10 px-2 py-3 text-center text-xs font-medium text-base-content/75 transition-colors hover:border-primary/40 has-[:checked]:border-primary has-[:checked]:bg-primary/8 has-[:checked]:text-primary has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-primary"
          >
            <input
              type="radio"
              name={name}
              className="sr-only"
              checked={current === each.value}
              onChange={() => onChange(each.value)}
            />
            <span className="grid h-6 place-items-center">
              {Icon ? <Icon size={20} aria-hidden="true" /> : sample?.(each.value)}
            </span>
            {each.label}
          </label>
        )
      })}
    </fieldset>
  )
}

const DIRECTION_ICONS: Record<string, LucideIcon> = {
  theme: Languages,
  ltr: PilcrowRight,
  rtl: PilcrowLeft,
}

/**
 * Which way pages read. Normally the site's language decides, under Settings, General; a theme's look
 * can set it outright, which shows in the preview before it's saved.
 */
function DirectionPanel({
  theme,
  options,
  onChange,
}: {
  theme: ThemeSummary | undefined
  options: Record<string, unknown>
  onChange: (key: string, value: string | undefined) => void
}) {
  const general = useSetting('site.general')
  const site = general.data
  const chosen = stringOption(options, 'direction')
  return (
    <>
      <Group
        title="Text direction"
        hint={
          site
            ? `The site’s language is ${site.locale}, which reads ${site.direction === 'rtl' ? 'right to left' : 'left to right'}.`
            : undefined
        }
      >
        <ChoiceTiles
          legend="Text direction"
          name="direction"
          options={themeLayoutChoices.direction}
          value={chosen}
          onChange={(value) => onChange('direction', value)}
          icon={(value) => DIRECTION_ICONS[value ?? 'theme'] ?? Languages}
          columns={3}
        />
      </Group>
      {theme && !theme.rtl && (chosen === 'rtl' || site?.direction === 'rtl') ? (
        <p role="status" className="rounded-xl bg-warning/10 p-3 text-xs text-warning">
          {theme.name} doesn’t say it supports right to left, so some parts may not mirror. Check
          the preview.
        </p>
      ) : null}
      <div className="flex flex-col gap-2 rounded-xl bg-base-200/70 p-3 text-xs opacity-80">
        <p>
          Menus, columns, sliders and animations mirror to match. Fonts for Arabic or Hebrew can be
          uploaded under Fonts.
        </p>
        <p>
          The language itself is under{' '}
          <Link to="/settings" search={{ tab: 'general' }} className="link">
            Settings, General
          </Link>
          .
        </p>
      </div>
    </>
  )
}

/** The site's name and tagline, which most themes show in their header, saved on their own. */
function SitePanel({ onSaved }: { onSaved: () => void }) {
  const setting = useSetting('site.general')
  const [draft, setDraft] = useState<{ title: string; tagline: string } | null>(null)
  if (setting.data === undefined) return <Loading />
  const value = setting.data
  const shown = draft ?? { title: value.title, tagline: value.tagline }
  const save = async () => {
    const ok = await setting.save({
      ...value,
      title: shown.title.trim(),
      tagline: shown.tagline.trim(),
    })
    if (ok) {
      setDraft(null)
      onSaved()
    }
  }
  return (
    <>
      <Field
        label="Site title"
        required
        maxLength={200}
        value={shown.title}
        onChange={(event) => setDraft({ ...shown, title: event.target.value })}
      />
      <Field
        label="Tagline"
        maxLength={500}
        hint="A line about the site. Store shows it above its header, others beside the title."
        value={shown.tagline}
        onChange={(event) => setDraft({ ...shown, tagline: event.target.value })}
      />
      {setting.error ? <ErrorAlert>{setting.error}</ErrorAlert> : null}
      <div className="flex items-center gap-3">
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={setting.saving || draft === null || !shown.title.trim()}
          onClick={() => void save()}
        >
          <Save size={14} aria-hidden="true" />
          Save site details
        </button>
        {setting.saved && draft === null ? (
          <span role="status" className="text-sm text-success">
            Saved
          </span>
        ) : null}
      </div>
      <LogoSettings onSaved={onSaved} />
      <SocialLinksSettings onSaved={onSaved} />
      <p className="text-xs opacity-60">
        These save straight away, apart from the theme’s design. The site icon, language and time
        zone are under{' '}
        <Link to="/settings" search={{ tab: 'general' }} className="link">
          Settings, General
        </Link>
        .
      </p>
    </>
  )
}

function PartsPanel() {
  return (
    <>
      <SiteParts />
      <div className="flex flex-col gap-2 rounded-xl bg-base-200/70 p-4 text-sm">
        <p className="opacity-80">The links in the header and footer come from the site’s menus.</p>
        <Link to="/settings" search={{ tab: 'menus' }} className="btn btn-sm self-start">
          Edit the menus
        </Link>
      </div>
    </>
  )
}
