import {
  type ImageVariantSettings,
  MAX_SITE_CSS,
  type SettingsValue,
  siteIconTypes,
  variantFormats,
} from '@funa-cms/shared'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Eraser, Image as ImageIcon } from 'lucide-react'
import { type FormEvent, type ReactNode, useEffect, useId, useState } from 'react'
import { call, describeError } from '../api'
import { ErrorAlert, Field } from '../components/form'
import { Loading, Section } from '../components/page'
import { useAdmin } from '../context'
import { thumbnailOf } from '../media/media'
import { MediaPicker } from '../media/media-picker'
import { meQuery } from '../queries'
import { ReadingSettings } from './site-design'
import { useSetting } from './use-setting'

export function SaveRow({
  saving,
  saved,
  error,
  label = 'Save',
  bare = false,
}: {
  saving: boolean
  saved: boolean
  error: string | null
  /** For a form sharing its page with another, so each button says what it saves. */
  label?: string
  /** Without the rule above it, for a bar of its own. */
  bare?: boolean
}) {
  return (
    <div className={`flex flex-col gap-2 ${bare ? '' : 'border-t border-base-content/8 pt-4'}`}>
      {error ? <ErrorAlert>{error}</ErrorAlert> : null}
      <div className="flex items-center gap-3">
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
export function Loaded<T>({
  value,
  children,
}: {
  value: T | undefined
  children: (value: T) => ReactNode
}) {
  if (value === undefined) return <Loading />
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
    <>
      <Section title="Site details" description="The site’s name, address, language and clock.">
        <Loaded value={setting.data}>
          {(value) => <GeneralForm initial={value} setting={setting} />}
        </Loaded>
      </Section>
      <SiteIconSettings />
      <ReadingSettings />
    </>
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
    <section
      aria-labelledby="site-icon-heading"
      className="card flex flex-col gap-4 bg-base-100 p-5 sm:p-6"
    >
      <div>
        <h2 id="site-icon-heading" className="text-base font-semibold">
          Site icon
        </h2>
        <p className="mt-0.5 text-sm opacity-70">
          Shown in browser tabs and bookmarks, and on phones’ home screens. Use a square PNG at
          least 180 pixels across.
        </p>
      </div>
      {setting.data === undefined ? (
        <Loading />
      ) : (
        <>
          {mediaId === null ? (
            <div className="flex items-center gap-3">
              <span
                aria-hidden="true"
                className="grid size-16 shrink-0 place-items-center rounded-2xl border-2 border-dashed border-base-content/15 opacity-50"
              >
                <ImageIcon size={22} strokeWidth={1.5} />
              </span>
              <p className="text-sm opacity-70">No icon: browsers show their own.</p>
            </div>
          ) : image ? (
            <div className="flex items-center gap-3">
              <img
                src={thumbnailOf(image, 64).url}
                alt="The site icon"
                className="size-16 rounded-2xl border border-base-content/10 bg-base-200 object-contain p-1"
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
              <ImageIcon size={14} aria-hidden="true" />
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
    <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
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
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={directionId} className="text-sm font-medium">
          Text direction
        </label>
        <select
          id={directionId}
          className="select w-full"
          value={form.direction}
          onChange={(e) =>
            setForm({ ...form, direction: e.target.value === 'rtl' ? 'rtl' : 'ltr' })
          }
        >
          <option value="ltr">Left to right</option>
          <option value="rtl">Right to left</option>
        </select>
      </div>
      <div className="flex min-w-0 flex-col gap-1">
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
      </div>
      <Field
        label="Posts per page"
        type="number"
        min={1}
        max={100}
        required
        value={String(form.postsPerPage)}
        onChange={(e) => setForm({ ...form, postsPerPage: Number(e.target.value) })}
      />
      <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-base-content/10 p-3 sm:col-span-2">
        <input
          type="checkbox"
          className="toggle toggle-sm toggle-primary mt-0.5"
          checked={form.discourageSearchEngines}
          onChange={(e) => setForm({ ...form, discourageSearchEngines: e.target.checked })}
        />
        <span className="min-w-0 whitespace-normal text-sm">
          Ask search engines not to index this site
          <span className="block text-xs opacity-70">
            For a site that isn’t ready yet. Search engines usually honour it, but don’t have to.
          </span>
        </span>
      </label>
      <div className="sm:col-span-2">
        <SaveRow saving={setting.saving} saved={setting.saved} error={setting.error} />
      </div>
    </form>
  )
}

export function CommentSettings() {
  const setting = useSetting('comments.policy')
  return (
    <Section title="Who may comment" description="Rules for comments on posts across the site.">
      <Loaded value={setting.data}>
        {(value) => <CommentForm initial={value} setting={setting} />}
      </Loaded>
    </Section>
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
      className="flex flex-col gap-3"
    >
      <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-base-content/10 p-3">
        <input
          type="checkbox"
          className="toggle toggle-sm toggle-primary mt-0.5"
          checked={form.requireSignIn}
          onChange={(e) => setForm({ ...form, requireSignIn: e.target.checked })}
        />
        <span className="min-w-0 whitespace-normal text-sm">Only signed-in people may comment</span>
      </label>
      <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-base-content/10 p-3">
        <input
          type="checkbox"
          className="toggle toggle-sm toggle-primary mt-0.5"
          checked={form.holdForModeration}
          onChange={(e) => setForm({ ...form, holdForModeration: e.target.checked })}
        />
        <span className="min-w-0 whitespace-normal text-sm">
          Hold new comments until a moderator approves them
        </span>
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
    <Section
      title="Image sizes"
      description="The resized copies made of each image you upload, so pages load quickly."
    >
      <Loaded value={setting.data}>
        {(value) => <MediaForm initial={value} setting={setting} />}
      </Loaded>
    </Section>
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
    <form onSubmit={submit} className="flex flex-col gap-4">
      <Field
        label="Widths"
        hint="In pixels, separated by commas. Images are never enlarged. Up to eight."
        value={widths}
        onChange={(e) => setWidths(e.target.value)}
      />
      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1 text-sm font-medium">Formats</legend>
        <div className="flex flex-wrap gap-2">
          {variantFormats.map((format) => (
            <label
              key={format}
              className="flex cursor-pointer items-center gap-2 rounded-lg border border-base-content/10 px-3 py-2 text-sm has-[:checked]:border-primary/50 has-[:checked]:bg-primary/5"
            >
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
        </div>
        <p className="mt-1 text-xs opacity-70">With none chosen, uploads aren’t resized.</p>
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
    <Section
      title="Page cache"
      description="Pages are cached and cleared the moment their content changes."
    >
      <p className="text-sm">
        If the database was changed by hand or by another tool, empty the cache so visitors see the
        change.
      </p>
      {error ? <ErrorAlert>{error}</ErrorAlert> : null}
      <div className="flex items-center gap-3">
        <button type="button" className="btn btn-sm" disabled={state === 'working'} onClick={purge}>
          <Eraser size={14} aria-hidden="true" />
          Empty the cache
        </button>
        {state === 'done' ? (
          <span role="status" className="text-sm text-success">
            Emptied
          </span>
        ) : null}
      </div>
    </Section>
  )
}

/** The site's own CSS, for super admins: on every page, after the theme's styles. */
export function SiteCssSettings() {
  const setting = useSetting('site.css')
  return (
    <section
      aria-labelledby="site-css-heading"
      className="card flex flex-col gap-4 bg-base-100 p-5 sm:p-6"
    >
      <h2 id="site-css-heading" className="text-base font-semibold">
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
      <label htmlFor={id} className="text-sm opacity-80">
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

/**
 * Who gets the new visual editor, as a way in beside the page builder. The page builder stays either
 * way. A person's switch is their own; the site's applies to everyone who edits pages.
 */
export function EditorSettings() {
  const { api } = useAdmin()
  const { data: me } = useQuery(meQuery(api))
  const setting = useSetting('editor.visual')
  return (
    <Section
      title="The new visual editor"
      description="A faster, more visual way to build pages, opened from a page's Design view. The page builder stays available."
    >
      <Loaded value={setting.data}>
        {(value) => (
          <div className="flex flex-col gap-3">
            <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-base-content/10 p-3">
              <input
                type="checkbox"
                className="toggle toggle-sm toggle-primary mt-0.5"
                disabled={!me || setting.saving}
                checked={!!me && value.users.includes(me.id)}
                onChange={(event) => {
                  if (!me) return
                  const users = event.target.checked
                    ? [...new Set([...value.users, me.id])]
                    : value.users.filter((id) => id !== me.id)
                  void setting.save({ ...value, users })
                }}
              />
              <span className="min-w-0 whitespace-normal text-sm">
                Turn it on for me
                <span className="block text-xs opacity-70">
                  Only you see the button to open it.
                </span>
              </span>
            </label>
            <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-base-content/10 p-3">
              <input
                type="checkbox"
                className="toggle toggle-sm toggle-primary mt-0.5"
                disabled={setting.saving}
                checked={value.site}
                onChange={(event) => void setting.save({ ...value, site: event.target.checked })}
              />
              <span className="min-w-0 whitespace-normal text-sm">
                Turn it on for everyone who edits pages
                <span className="block text-xs opacity-70">
                  Pages open exactly as they were, and the page builder is still there.
                </span>
              </span>
            </label>
            {setting.error ? <ErrorAlert>{setting.error}</ErrorAlert> : null}
            {setting.saved ? (
              <p role="status" className="text-sm text-success">
                Saved. It shows the next time a page is opened.
              </p>
            ) : null}
          </div>
        )}
      </Loaded>
    </Section>
  )
}
