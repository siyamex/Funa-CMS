import { socialSvg } from '@funa-cms/core-sdk/icons'
import {
  isSocialUrl,
  MAX_SOCIAL_LINKS,
  type SettingsValue,
  type SocialNetwork,
  siteLogoTypes,
  socialNetworks,
} from '@funa-cms/shared'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowDown, ArrowUp, Image as ImageIcon, Plus, Save, Trash2 } from 'lucide-react'
import { useId, useMemo, useState } from 'react'
import { call } from '../api'
import { ErrorAlert } from '../components/form'
import { Loading } from '../components/page'
import { useAdmin } from '../context'
import { thumbnailOf } from '../media/media'
import { MediaPicker } from '../media/media-picker'
import { useSetting } from '../settings/use-setting'

/** An example address for each network, shown in its empty field. */
const EXAMPLES: Record<SocialNetwork, string> = {
  facebook: 'https://www.facebook.com/yourpage',
  instagram: 'https://www.instagram.com/yourname',
  x: 'https://x.com/yourname',
  linkedin: 'https://www.linkedin.com/company/yourcompany',
  youtube: 'https://www.youtube.com/@yourchannel',
  tiktok: 'https://www.tiktok.com/@yourname',
  github: 'https://github.com/yourname',
  mastodon: 'https://mastodon.social/@yourname',
  bluesky: 'https://bsky.app/profile/yourname.bsky.social',
  threads: 'https://www.threads.net/@yourname',
  pinterest: 'https://www.pinterest.com/yourname',
  whatsapp: 'https://wa.me/15551234567',
  telegram: 'https://t.me/yourname',
  email: 'mailto:hello@example.com',
  rss: '/feed',
  website: 'https://example.com',
}

function SocialMark({ network }: { network: SocialNetwork }) {
  return (
    <span
      aria-hidden="true"
      className="grid size-9 shrink-0 place-items-center rounded-field bg-base-200 text-lg"
      // biome-ignore lint/security/noDangerouslySetInnerHtml: the renderer's own drawings, constants of its code.
      dangerouslySetInnerHTML={{ __html: socialSvg(network) }}
    />
  )
}

/**
 * The logo themes show in the header and footer in place of the site's name: an image from the
 * library, saved as soon as it's chosen, with the choice of keeping the name beside it.
 */
export function LogoSettings({ onSaved }: { onSaved: () => void }) {
  const { api } = useAdmin()
  const queryClient = useQueryClient()
  const setting = useSetting('site.logo')
  const [picking, setPicking] = useState(false)
  const value = setting.data
  const mediaId = value?.mediaId ?? null
  const { data: image, isError } = useQuery({
    queryKey: ['media', mediaId],
    queryFn: () => call(api.client.api.media[':id'].$get({ param: { id: mediaId ?? '' } })),
    enabled: mediaId !== null,
    retry: false,
  })
  const usable = image ? (siteLogoTypes as readonly string[]).includes(image.mimeType) : false
  const save = async (next: SettingsValue<'site.logo'>) => {
    if (await setting.save(next)) onSaved()
  }
  return (
    <section
      aria-labelledby="logo-heading"
      className="flex flex-col gap-3 rounded-xl border border-base-content/10 p-4"
    >
      <div>
        <h3 id="logo-heading" className="text-sm font-semibold">
          Logo
        </h3>
        <p className="mt-0.5 text-xs opacity-70">
          Shown in the header and footer in place of the site’s name. A wide PNG or WebP with a
          clear background works best, about 80 pixels tall. Without one, the theme draws a mark
          from the site’s initials.
        </p>
      </div>
      {value === undefined ? (
        <Loading />
      ) : (
        <>
          {mediaId === null ? (
            <div className="flex items-center gap-3">
              <span
                aria-hidden="true"
                className="grid h-14 w-24 shrink-0 place-items-center rounded-xl border-2 border-dashed border-base-content/15 opacity-50"
              >
                <ImageIcon size={20} strokeWidth={1.5} />
              </span>
              <p className="text-sm opacity-70">No logo: the theme’s mark is shown.</p>
            </div>
          ) : image ? (
            <div className="flex items-center gap-3">
              <img
                src={thumbnailOf(image, 320).url}
                alt="The site logo"
                className="h-14 max-w-48 rounded-xl border border-base-content/10 bg-base-200 object-contain p-2"
              />
              <span className="min-w-0 text-sm break-all">{image.filename}</span>
            </div>
          ) : (
            <p className="text-sm opacity-70">
              {isError ? 'The image chosen is no longer in the library.' : 'Loading…'}
            </p>
          )}
          {image && !usable ? (
            <p className="text-sm text-warning" role="status">
              This kind of file can’t be a logo. Choose a PNG, JPEG, WebP, GIF or AVIF image.
            </p>
          ) : null}
          <label className="flex cursor-pointer items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="toggle toggle-primary toggle-sm"
              checked={value.showTitle}
              disabled={setting.saving || mediaId === null}
              onChange={(event) => void save({ ...value, showTitle: event.target.checked })}
            />
            Show the site’s name beside the logo
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="btn btn-sm"
              disabled={setting.saving}
              onClick={() => setPicking(true)}
            >
              <ImageIcon size={14} aria-hidden="true" />
              {mediaId === null ? 'Choose a logo' : 'Replace the logo'}
            </button>
            {mediaId !== null ? (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={setting.saving}
                onClick={() => void save({ ...value, mediaId: null })}
              >
                Remove the logo
              </button>
            ) : null}
            {setting.saved ? (
              <span role="status" className="text-sm text-success">
                Saved
              </span>
            ) : null}
          </div>
          {setting.error ? <ErrorAlert>{setting.error}</ErrorAlert> : null}
        </>
      )}
      <MediaPicker
        open={picking}
        title="Choose the logo"
        confirmLabel="Use as the logo"
        onClose={() => setPicking(false)}
        onPick={({ item }) => {
          queryClient.setQueryData(['media', item.id], item)
          setPicking(false)
          void save({ mediaId: item.id, showTitle: value?.showTitle ?? false })
        }}
      />
    </section>
  )
}

interface LinkRow {
  key: number
  network: SocialNetwork
  url: string
}

let nextKey = 1

const labelOf = (network: SocialNetwork) =>
  socialNetworks.find((each) => each.id === network)?.label ?? network

/** The site's profiles elsewhere, which themes link to with each network's mark. */
export function SocialLinksSettings({ onSaved }: { onSaved: () => void }) {
  const setting = useSetting('site.social')
  const [draft, setDraft] = useState<LinkRow[] | null>(null)
  const ids = useId()
  const saved = useMemo(
    () => setting.data?.links.map((link) => ({ ...link, key: nextKey++ })) ?? [],
    [setting.data],
  )
  if (setting.data === undefined) return <Loading />
  const rows: LinkRow[] = draft ?? saved
  const used = new Set(rows.map((row) => row.network))
  const unused = socialNetworks.filter((network) => !used.has(network.id))
  const change = (next: LinkRow[]) => setDraft(next)
  const update = (key: number, changes: Partial<LinkRow>) =>
    change(rows.map((row) => (row.key === key ? { ...row, ...changes } : row)))
  const move = (index: number, by: -1 | 1) => {
    const next = [...rows]
    const [row] = next.splice(index, 1)
    if (row) next.splice(index + by, 0, row)
    change(next)
  }
  const problems = rows.filter(
    (row) => row.url.trim() !== '' && !isSocialUrl(row.network, row.url.trim()),
  )
  const save = async () => {
    const links = rows
      .filter((row) => row.url.trim() !== '')
      .map((row) => ({ network: row.network, url: row.url.trim() }))
    if (await setting.save({ links })) {
      setDraft(null)
      onSaved()
    }
  }
  return (
    <section
      aria-labelledby={`${ids}-heading`}
      className="flex flex-col gap-3 rounded-xl border border-base-content/10 p-4"
    >
      <div>
        <h3 id={`${ids}-heading`} className="text-sm font-semibold">
          Social links
        </h3>
        <p className="mt-0.5 text-xs opacity-70">
          Your profiles elsewhere. Themes show them with each network’s mark, usually in the footer.
          Leave an address empty to drop it.
        </p>
      </div>
      {rows.length === 0 ? (
        <p className="text-sm opacity-70">No links yet.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {rows.map((row, index) => {
            const bad = problems.includes(row)
            const name = labelOf(row.network)
            return (
              <li key={row.key} className="flex flex-col gap-1">
                <div className="flex items-center gap-2">
                  <SocialMark network={row.network} />
                  <select
                    className="select select-sm w-32 shrink-0"
                    aria-label={`Network ${index + 1}`}
                    value={row.network}
                    onChange={(event) =>
                      update(row.key, { network: event.target.value as SocialNetwork })
                    }
                  >
                    {socialNetworks
                      .filter((network) => network.id === row.network || !used.has(network.id))
                      .map((network) => (
                        <option key={network.id} value={network.id}>
                          {network.label}
                        </option>
                      ))}
                  </select>
                  <input
                    className={`input input-sm min-w-0 flex-1 ${bad ? 'input-error' : ''}`}
                    aria-label={`${name} address`}
                    aria-invalid={bad || undefined}
                    placeholder={EXAMPLES[row.network]}
                    value={row.url}
                    maxLength={2048}
                    onChange={(event) => update(row.key, { url: event.target.value })}
                  />
                </div>
                <div className="flex items-center justify-end gap-1">
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs"
                    aria-label={`Move ${name} up`}
                    disabled={index === 0}
                    onClick={() => move(index, -1)}
                  >
                    <ArrowUp size={12} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs"
                    aria-label={`Move ${name} down`}
                    disabled={index === rows.length - 1}
                    onClick={() => move(index, 1)}
                  >
                    <ArrowDown size={12} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs text-error"
                    aria-label={`Remove ${name}`}
                    onClick={() => change(rows.filter((each) => each.key !== row.key))}
                  >
                    <Trash2 size={12} aria-hidden="true" />
                  </button>
                </div>
                {bad ? (
                  <p className="text-xs text-error">
                    {row.network === 'email'
                      ? 'Use a mailto: address, such as mailto:hello@example.com.'
                      : row.network === 'rss'
                        ? 'Use a web address, or a path on this site such as /feed.'
                        : 'Use a web address starting with https://.'}
                  </p>
                ) : null}
              </li>
            )
          })}
        </ul>
      )}
      {setting.error ? <ErrorAlert>{setting.error}</ErrorAlert> : null}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className="btn btn-sm"
          disabled={unused.length === 0 || rows.length >= MAX_SOCIAL_LINKS}
          onClick={() => {
            const network = unused[0]?.id
            if (network) change([...rows, { key: nextKey++, network, url: '' }])
          }}
        >
          <Plus size={14} aria-hidden="true" />
          Add a link
        </button>
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={setting.saving || draft === null || problems.length > 0}
          onClick={() => void save()}
        >
          <Save size={14} aria-hidden="true" />
          Save links
        </button>
        {setting.saved && draft === null ? (
          <span role="status" className="text-sm text-success">
            Saved
          </span>
        ) : null}
      </div>
    </section>
  )
}
