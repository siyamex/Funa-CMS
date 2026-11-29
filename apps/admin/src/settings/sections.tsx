import type { ThemeSummary } from '@funa-cms/core-sdk'
import {
  type ImageVariantSettings,
  MAX_SITE_CSS,
  type SettingsValue,
  siteIconTypes,
  variantFormats,
} from '@funa-cms/shared'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { type FormEvent, type ReactNode, useEffect, useId, useState } from 'react'
import { call, describeError } from '../api'
import { ErrorAlert, Field } from '../components/form'
import { useAdmin } from '../context'
import { thumbnailOf } from '../media/media'
import { MediaPicker } from '../media/media-picker'
import { hasCapability, meQuery, themesQuery } from '../queries'
import { LivePreview, ReadingSettings, SiteParts } from './site-design'
import { useSetting } from './use-setting'

function SaveRow({
  saving,
  saved,
  error,
  label = 'Save',
}: {
  saving: boolean
  saved: boolean
  error: string | null
  /** For a form sharing its page with another, so each button says what it saves. */
  label?: string
}) {
  return (
    <div className="flex flex-col gap-2">
      {error ? <ErrorAlert>{error}</ErrorAlert> : null}
      <div className="flex items-center gap-2">
        <button type="submit" className="btn btn-primary btn-sm" disabled={saving}>
          {saving ? 'Saving…' : label}
        </button>
        {saved ? (
          <span role="status" className="text-sm text-success">
            Saved
          </span>
        ) : null}
      </div>
    </div>
  )
}

/** Shows a section's form once its value has loaded, seeded with that value. */
function Loaded<T>({
  value,
  children,
}: {
  value: T | undefined
  children: (value: T) => ReactNode
}) {
  if (value === undefined)
    return <span className="loading loading-dots" role="progressbar" aria-label="Loading" />
  return <>{children(value)}</>
}

const timeZones = (): string[] => {
  try {
    return Intl.supportedValuesOf('timeZone')
  } catch {
    return ['UTC']
  }
}

export function GeneralSettings() {
  const setting = useSetting('site.general')
  return (
    <div className="flex flex-col gap-8">
      <Loaded value={setting.data}>
        {(value) => <GeneralForm initial={value} setting={setting} />}
      </Loaded>
      <SiteIconSettings />
      <ReadingSettings />
    </div>
  )
}

/**
 * The site's icon, for browser tabs, bookmarks and phones' home screens: an image from the library,
 * saved as soon as it's chosen or removed.
 */
function SiteIconSettings() {
  const { api } = useAdmin()
  const queryClient = useQueryClient()
  const setting = useSetting('site.icon')
  const [picking, setPicking] = useState(false)
  const mediaId = setting.data?.mediaId ?? null
  const { data: image, isError } = useQuery({
    queryKey: ['media', mediaId],
    queryFn: () => call(api.client.api.media[':id'].$get({ param: { id: mediaId ?? '' } })),
    enabled: mediaId !== null,
    retry: false,
  })
  const usable = image ? (siteIconTypes as readonly string[]).includes(image.mimeType) : false
  const square =
    image?.width && image.height ? Math.abs(image.width - image.height) <= 1 : undefined
  const small = image?.width && image.height ? Math.min(image.width, image.height) < 180 : false
  return (
    <section aria-labelledby="site-icon-heading" className="flex max-w-xl flex-col gap-3">
      <h2 id="site-icon-heading" className="text-lg font-semibold">
        Site icon
      </h2>
      <p className="text-sm">
        Shown in browser tabs and bookmarks, and on phones’ home screens. Use a square PNG at least
        180 pixels across.
      </p>
      {setting.data === undefined ? (
        <span className="loading loading-dots" role="progressbar" aria-label="Loading" />
      ) : (
        <>
          {mediaId === null ? (
            <p className="text-sm opacity-70">No icon: browsers show their own.</p>
          ) : image ? (
            <div className="flex items-center gap-3">
              <img
                src={thumbnailOf(image, 64).url}
                alt="The site icon"
                className="size-16 rounded-box border border-base-300 object-contain"
              />
              <span className="text-sm break-all">{image.filename}</span>
            </div>
          ) : (
            <p className="text-sm opacity-70">
              {isError ? 'The image chosen is no longer in the library.' : 'Loading…'}
            </p>
          )}
          {image && !usable ? (
            <p className="text-sm text-warning" role="status">
              This kind of image can’t be a site icon. Choose a PNG, JPEG, WebP or GIF.
            </p>
          ) : null}
          {image && usable && square === false ? (
            <p className="text-sm text-warning" role="status">
              It isn’t square, so browsers will squeeze or crop it.
            </p>
          ) : null}
          {image && usable && small ? (
            <p className="text-sm text-warning" role="status">
              It’s smaller than 180 pixels, so it may look blurred on phones.
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn btn-sm"
              disabled={setting.saving}
              onClick={() => setPicking(true)}
            >
              {mediaId === null ? 'Choose an icon' : 'Replace the icon'}
            </button>
            {mediaId !== null ? (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={setting.saving}
                onClick={() => void setting.save({ mediaId: null })}
              >
                Remove the icon
              </button>
            ) : null}
            {setting.saved ? (
              <span role="status" className="self-center text-sm text-success">
                Saved
              </span>
            ) : null}
          </div>
          {setting.error ? <ErrorAlert>{setting.error}</ErrorAlert> : null}
        </>
      )}
      <MediaPicker
        open={picking}
        title="Choose the site icon"
        confirmLabel="Use as the site icon"
        onClose={() => setPicking(false)}
        onPick={({ item }) => {
          queryClient.setQueryData(['media', item.id], item)
          setPicking(false)
          void setting.save({ mediaId: item.id })
        }}
      />
    </section>
  )
}

function GeneralForm({
  initial,
  setting,
}: {
  initial: SettingsValue<'site.general'>
  setting: ReturnType<typeof useSetting<'site.general'>>
}) {
  const [form, setForm] = useState(initial)
  const directionId = useId()
  const zoneId = useId()
  const zones = timeZones()
  const submit = (event: FormEvent) => {
    event.preventDefault()
    void setting.save({ ...form, title: form.title.trim(), tagline: form.tagline.trim() })
  }
  return (
    <form onSubmit={submit} className="flex max-w-xl flex-col gap-3">
      <Field
        label="Site title"
        required
        maxLength={200}
        value={form.title}
        onChange={(e) => setForm({ ...form, title: e.target.value })}
      />
      <Field
        label="Tagline"
        maxLength={500}
        value={form.tagline}
        onChange={(e) => setForm({ ...form, tagline: e.target.value })}
      />
      <Field
        label="Site address"
        type="url"
        hint="Where visitors find the site. Feeds and links use it."
        required
        value={form.url}
        onChange={(e) => setForm({ ...form, url: e.target.value })}
      />
      <Field
        label="Language"
        hint="A language code, such as en, fr-CA or fa."
        required
        maxLength={35}
        value={form.locale}
        onChange={(e) => setForm({ ...form, locale: e.target.value.trim() })}
      />
      <label htmlFor={directionId} className="text-sm font-medium">
        Text direction
      </label>
      <select
        id={directionId}
        className="select w-full"
        value={form.direction}
        onChange={(e) => setForm({ ...form, direction: e.target.value === 'rtl' ? 'rtl' : 'ltr' })}
      >
        <option value="ltr">Left to right</option>
        <option value="rtl">Right to left</option>
      </select>
      <label htmlFor={zoneId} className="text-sm font-medium">
        Time zone
      </label>
      <select
        id={zoneId}
        className="select w-full"
        value={form.timezone}
        onChange={(e) => setForm({ ...form, timezone: e.target.value })}
      >
        {(zones.includes(form.timezone) ? zones : [form.timezone, ...zones]).map((zone) => (
          <option key={zone} value={zone}>
            {zone}
          </option>
        ))}
      </select>
      <Field
        label="Posts per page"
        type="number"
        min={1}
        max={100}
        required
        value={String(form.postsPerPage)}
        onChange={(e) => setForm({ ...form, postsPerPage: Number(e.target.value) })}
      />
      <label className="label cursor-pointer justify-start gap-3">
        <input
          type="checkbox"
          className="checkbox"
          checked={form.discourageSearchEngines}
          onChange={(e) => setForm({ ...form, discourageSearchEngines: e.target.checked })}
        />
        <span className="label-text">
          Ask search engines not to index this site
          <span className="block text-xs opacity-70">
            For a site that isn’t ready yet. Search engines usually honour it, but don’t have to.
          </span>
        </span>
      </label>
      <SaveRow saving={setting.saving} saved={setting.saved} error={setting.error} />
    </form>
  )
}

export function CommentSettings() {
  const setting = useSetting('comments.policy')
  return (
    <Loaded value={setting.data}>
      {(value) => <CommentForm initial={value} setting={setting} />}
    </Loaded>
  )
}

function CommentForm({
  initial,
  setting,
}: {
  initial: SettingsValue<'comments.policy'>
  setting: ReturnType<typeof useSetting<'comments.policy'>>
}) {
  const [form, setForm] = useState(initial)
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        void setting.save(form)
      }}
      className="flex max-w-xl flex-col gap-3"
    >
      <label className="label cursor-pointer justify-start gap-2">
        <input
          type="checkbox"
          className="checkbox checkbox-sm"
          checked={form.requireSignIn}
          onChange={(e) => setForm({ ...form, requireSignIn: e.target.checked })}
        />
        Only signed-in people may comment
      </label>
      <label className="label cursor-pointer justify-start gap-2">
        <input
          type="checkbox"
          className="checkbox checkbox-sm"
          checked={form.holdForModeration}
          onChange={(e) => setForm({ ...form, holdForModeration: e.target.checked })}
        />
        Hold new comments until a moderator approves them
      </label>
      <p className="text-sm opacity-70">
        Moderators’ own comments are always published at once. Comments with several links are
        always held.
      </p>
      <SaveRow saving={setting.saving} saved={setting.saved} error={setting.error} />
    </form>
  )
}

export function MediaSettings() {
  const setting = useSetting('media.images')
  return (
    <Loaded value={setting.data}>
      {(value) => <MediaForm initial={value} setting={setting} />}
    </Loaded>
  )
}

function MediaForm({
  initial,
  setting,
}: {
  initial: ImageVariantSettings
  setting: ReturnType<typeof useSetting<'media.images'>>
}) {
  const [widths, setWidths] = useState(initial.widths.join(', '))
  const [formats, setFormats] = useState(initial.formats)
  const [quality, setQuality] = useState(initial.quality)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    const parsed = widths
      .split(/[\s,]+/)
      .filter(Boolean)
      .map(Number)
    void setting.save({ widths: parsed, formats, quality })
  }
  return (
    <form onSubmit={submit} className="flex max-w-xl flex-col gap-3">
      <Field
        label="Widths"
        hint="In pixels, separated by commas. Images are never enlarged. Up to eight."
        value={widths}
        onChange={(e) => setWidths(e.target.value)}
      />
      <fieldset className="flex flex-col gap-1">
        <legend className="text-sm font-medium">Formats</legend>
        {variantFormats.map((format) => (
          <label key={format} className="label cursor-pointer justify-start gap-2 text-sm">
            <input
              type="checkbox"
              className="checkbox checkbox-sm"
              checked={formats.includes(format)}
              onChange={(e) =>
                setFormats(
                  e.target.checked
                    ? [...formats, format]
                    : formats.filter((item) => item !== format),
                )
              }
            />
            {format.toUpperCase()}
          </label>
        ))}
        <p className="text-xs opacity-70">With none chosen, uploads aren’t resized.</p>
      </fieldset>
      <Field
        label="Quality"
        type="number"
        min={1}
        max={100}
        hint="1 to 100. 75 suits photos."
        value={String(quality)}
        onChange={(e) => setQuality(Number(e.target.value))}
      />
      <p className="text-sm opacity-70">
        Changes apply to new uploads. Existing images keep their copies.
      </p>
      <SaveRow saving={setting.saving} saved={setting.saved} error={setting.error} />
    </form>
  )
}

export function CacheSettings() {
  const { api } = useAdmin()
  const [state, setState] = useState<'idle' | 'working' | 'done'>('idle')
  const [error, setError] = useState<string | null>(null)
  useEffect(() => () => setState('idle'), [])
  const purge = async () => {
    setState('working')
    setError(null)
    try {
      await call(api.client.api.cache.purge.$post())
      setState('done')
    } catch (failure) {
      setError(describeError(failure))
      setState('idle')
    }
  }
  return (
    <div className="flex max-w-xl flex-col gap-3">
      <p>
        Pages are cached and cleared the moment their content changes. If the database was changed
        by hand or by another tool, empty the cache so visitors see the change.
      </p>
      {error ? <ErrorAlert>{error}</ErrorAlert> : null}
      <div className="flex items-center gap-2">
        <button type="button" className="btn btn-sm" disabled={state === 'working'} onClick={purge}>
          Empty the cache
        </button>
        {state === 'done' ? (
          <span role="status" className="text-sm text-success">
            Emptied
          </span>
        ) : null}
      </div>
    </div>
  )
}

export function AppearanceSettings() {
  const { api } = useAdmin()
  const { data: me } = useQuery(meQuery(api))
  const setting = useSetting('theme.active')
  return (
    <div className="flex flex-col gap-8">
      <Loaded value={setting.data}>
        {(value) => <ThemeForm initial={value} setting={setting} />}
      </Loaded>
      <SiteParts />
      {me && hasCapability(me, 'code.manage') ? <SiteCssSettings /> : null}
    </div>
  )
}

/** The site's own CSS, for super admins: on every page, after the theme's styles. */
function SiteCssSettings() {
  const setting = useSetting('site.css')
  return (
    <section aria-labelledby="site-css-heading" className="flex max-w-3xl flex-col gap-2">
      <h2 id="site-css-heading" className="text-lg font-semibold">
        Custom CSS
      </h2>
      <Loaded value={setting.data}>
        {(value) => <SiteCssForm initial={value.css} setting={setting} />}
      </Loaded>
    </section>
  )
}

function SiteCssForm({
  initial,
  setting,
}: {
  initial: string
  setting: ReturnType<typeof useSetting<'site.css'>>
}) {
  const id = useId()
  const [css, setCss] = useState(initial)
  const tooLong = css.length > MAX_SITE_CSS
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (tooLong) return
    void setting.save({ css })
  }
  return (
    <form className="flex flex-col gap-2" onSubmit={submit}>
      <label htmlFor={id} className="text-sm">
        Styles of your own, on every page after the theme’s, so they win over its rules. A page can
        add its own too, in its settings. Rules that target the theme’s class names may stop working
        when you change themes.
      </label>
      <textarea
        id={id}
        className="textarea h-64 w-full font-mono text-sm"
        spellCheck={false}
        value={css}
        placeholder={'.site-header {\n  border-bottom: 4px solid var(--of-color-accent);\n}'}
        aria-invalid={tooLong || undefined}
        aria-describedby={`${id}-count`}
        onChange={(event) => setCss(event.target.value)}
      />
      <p id={`${id}-count`} className={`text-xs ${tooLong ? 'text-error' : 'opacity-60'}`}>
        {css.length.toLocaleString()} of {MAX_SITE_CSS.toLocaleString()} characters
      </p>
      <SaveRow
        saving={setting.saving}
        saved={setting.saved}
        error={setting.error}
        label="Save the CSS"
      />
    </form>
  )
}

type ThemeStyleSummary = NonNullable<ThemeSummary['style']>

const HEX = /^#[0-9a-fA-F]{6}$/
const stringOption = (options: Record<string, unknown>, key: string) =>
  typeof options[key] === 'string' ? (options[key] as string) : undefined

/** A palette as a strip of its main colours. */
function Swatches({ colors }: { colors: ThemeStyleSummary['palettes'][number]['colors'] }) {
  return (
    <span className="flex overflow-hidden rounded-field border border-base-300" aria-hidden="true">
      {[colors.background, colors.surface, colors.accent, colors.contrast].map((color, index) => (
        // The palette's colours in order; the same colour can appear twice.
        // biome-ignore lint/suspicious/noArrayIndexKey: the list is fixed and never reorders.
        <span key={index} className="block h-8 w-8" style={{ background: color }} />
      ))}
    </span>
  )
}

/**
 * The theme's palettes and font pairings, and an accent colour of the site's own. What isn't chosen
 * is the theme's first, as the website does, so a choice the theme later drops falls back gracefully.
 */
function StyleChoices({
  style,
  options,
  onChange,
}: {
  style: ThemeStyleSummary
  options: Record<string, unknown>
  onChange: (options: Record<string, unknown>) => void
}) {
  const accentId = useId()
  const palette =
    style.palettes.find((each) => each.id === stringOption(options, 'palette')) ?? style.palettes[0]
  const font =
    style.fonts.find((each) => each.id === stringOption(options, 'font')) ?? style.fonts[0]
  const accent = stringOption(options, 'accent')
  const set = (key: string, value: string | undefined) => {
    const next = { ...options }
    if (value === undefined) delete next[key]
    else next[key] = value
    onChange(next)
  }

  return (
    <>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-medium">Colours</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {style.palettes.map((each) => (
            <label
              key={each.id}
              className="flex cursor-pointer items-center gap-3 rounded-box border border-base-300 p-3 has-[:checked]:border-primary"
            >
              <input
                type="radio"
                name="palette"
                className="radio radio-primary"
                checked={palette?.id === each.id}
                onChange={() => set('palette', each.id)}
              />
              <Swatches colors={each.colors} />
              <span className="flex flex-col">
                <span>{each.label}</span>
                {each.dark ? <span className="text-xs opacity-60">With a dark version</span> : null}
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="flex flex-col gap-1">
        <span className="text-sm font-medium" id={`${accentId}-label`}>
          Accent colour
        </span>
        <div className="flex flex-wrap items-center gap-3">
          <input
            id={accentId}
            type="color"
            aria-labelledby={`${accentId}-label`}
            className="h-10 w-14 cursor-pointer rounded-field border border-base-300"
            value={
              accent && HEX.test(accent)
                ? accent.toLowerCase()
                : (palette?.colors.accent ?? '#000000')
            }
            onChange={(event) => set('accent', event.target.value)}
          />
          {accent ? (
            <button type="button" className="btn btn-sm" onClick={() => set('accent', undefined)}>
              Use the palette’s accent
            </button>
          ) : (
            <span className="text-xs opacity-70">
              The palette’s own. Choose a colour to use yours.
            </span>
          )}
        </div>
        <p className="text-xs opacity-70">
          For buttons, links and highlights. Text on it is made light or dark to stay readable.
        </p>
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-medium">Fonts</legend>
        {style.fonts.map((each) => (
          <label
            key={each.id}
            className="flex cursor-pointer items-center gap-3 rounded-box border border-base-300 p-3 has-[:checked]:border-primary"
          >
            <input
              type="radio"
              name="font"
              className="radio radio-primary"
              checked={font?.id === each.id}
              onChange={() => set('font', each.id)}
            />
            <span className="flex flex-col">
              <span className="text-lg" style={{ fontFamily: each.heading }}>
                {each.label}
              </span>
              <span className="text-sm opacity-80" style={{ fontFamily: each.body }}>
                The quick brown fox jumps over the lazy dog.
              </span>
            </span>
          </label>
        ))}
      </fieldset>
    </>
  )
}

/** The theme the website uses when the site names one that isn't installed. */
const FALLBACK_THEME = 'default'

function ThemeForm({
  initial,
  setting,
}: {
  initial: SettingsValue<'theme.active'>
  setting: ReturnType<typeof useSetting<'theme.active'>>
}) {
  const { api } = useAdmin()
  const themes = useQuery(themesQuery(api))
  const [slug, setSlug] = useState(initial.slug)
  // A theme's options belong to that theme, so switching starts the new one with none.
  const [options, setOptions] = useState<Record<string, unknown>>(initial.options)
  const chooseTheme = (next: string) => {
    setSlug(next)
    setOptions(next === initial.slug ? initial.options : {})
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    await setting.save({ slug, options })
  }

  if (themes.isLoading) {
    return <span className="loading loading-dots" role="progressbar" aria-label="Loading" />
  }
  const installed = themes.data ?? null
  // Only an installed theme can be shown; the website falls back to its default for any other.
  const previewable = installed?.some((theme) => theme.slug === slug) ?? false

  return (
    <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,36rem)_minmax(0,1fr)]">
      <form onSubmit={submit} className="flex max-w-xl flex-col gap-4">
        {installed === null ? (
          <>
            <div role="alert" className="alert">
              The website can’t be reached, so its themes can’t be listed. Start it, or type the
              theme’s name below.
            </div>
            <Field
              label="Theme"
              required
              maxLength={64}
              value={slug}
              onChange={(e) => setSlug(e.target.value.trim())}
            />
          </>
        ) : (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-sm font-medium">Theme</legend>
            {installed.some((theme) => theme.slug === initial.slug) ? null : (
              <div role="alert" className="alert alert-warning">
                The site is set to “{initial.slug}”, which isn’t installed, so it shows the{' '}
                {FALLBACK_THEME} theme.
              </div>
            )}
            {installed.map((theme) => (
              <label
                key={theme.slug}
                className="flex cursor-pointer gap-3 rounded-box border border-base-300 p-4 has-[:checked]:border-primary"
              >
                <input
                  type="radio"
                  name="theme"
                  className="radio radio-primary mt-1"
                  value={theme.slug}
                  checked={slug === theme.slug}
                  onChange={() => chooseTheme(theme.slug)}
                />
                <span className="flex flex-col gap-1">
                  <span className="font-medium">
                    {theme.name} <span className="text-xs opacity-60">{theme.version}</span>
                  </span>
                  {theme.description ? (
                    <span className="text-sm opacity-80">{theme.description}</span>
                  ) : null}
                  {Object.keys(theme.menus).length > 0 ? (
                    <span className="text-xs opacity-60">
                      Menus: {Object.values(theme.menus).join(', ')}
                    </span>
                  ) : null}
                </span>
              </label>
            ))}
          </fieldset>
        )}
        {(() => {
          const chosen = installed?.find((theme) => theme.slug === slug)
          return chosen?.style ? (
            <StyleChoices style={chosen.style} options={options} onChange={setOptions} />
          ) : null
        })()}
        <SaveRow saving={setting.saving} saved={setting.saved} error={setting.error} />
      </form>
      {previewable ? (
        <div className="xl:sticky xl:top-4">
          <LivePreview theme={slug} options={options} />
        </div>
      ) : null}
    </div>
  )
}
