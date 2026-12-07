import {
  type AdminRequest,
  defineAdminPlugin,
  type EditorSlotProps,
} from '@funa-cms/core-sdk/admin'
import { useEffect, useId, useState } from 'react'
import {
  FILES_KEY,
  isLanguage,
  LANGUAGE_NAMES,
  type Language,
  languages,
  MAX_FILES,
  MAX_PHOTOS,
  PHOTOS_KEY,
  type PresetFile,
  type PresetPhoto,
  type PresetShape,
  type PresetType,
} from './shape'

const filesOf = (value: unknown): PresetFile[] =>
  Array.isArray(value)
    ? value.filter(
        (each): each is PresetFile =>
          typeof each?.url === 'string' && typeof each?.name === 'string',
      )
    : []

const photosOf = (value: unknown): PresetPhoto[] =>
  Array.isArray(value)
    ? value.filter(
        (each): each is PresetPhoto =>
          typeof each?.url === 'string' && typeof each?.alt === 'string',
      )
    : []

const INPUT_TYPES = {
  text: 'text',
  date: 'date',
  datetime: 'datetime-local',
  email: 'email',
  phone: 'tel',
} as const

interface LibraryImage {
  url: string
  filename: string
  altText?: string | null
  variants?: { width: number; format: string; url: string }[]
}

/** A copy wide enough for the grid, if the library made one. */
const thumbOf = (image: LibraryImage) =>
  (image.variants ?? [])
    .filter((each) => each.format === 'webp' && each.width >= 320)
    .sort((a, b) => a.width - b.width)[0]?.url

/** A gallery's pictures: add from the library, describe, put in order, remove. */
function Photos({ document, request }: EditorSlotProps & { request: AdminRequest }) {
  const photos = photosOf(document.meta[PHOTOS_KEY])
  const [library, setLibrary] = useState<LibraryImage[] | null>(null)
  const [problem, setProblem] = useState('')
  const set = (next: PresetPhoto[]) =>
    document.setMeta(PHOTOS_KEY, next.length > 0 ? next : undefined)

  const openLibrary = async () => {
    setProblem('')
    const response = await request('/api/media?kind=image&limit=100').catch(() => null)
    if (!response?.ok) {
      setProblem('The media library couldn’t be read.')
      return
    }
    setLibrary(((await response.json()) as { items: LibraryImage[] }).items)
  }

  const add = (image: LibraryImage) => {
    const thumb = thumbOf(image)
    set([...photos, { url: image.url, alt: image.altText ?? '', ...(thumb ? { thumb } : {}) }])
  }

  return (
    <div className="flex flex-col gap-2">
      <span className="text-xs font-medium">Photos ({photos.length})</span>
      {photos.map((photo, index) => (
        <div key={photo.url} className="flex items-center gap-2">
          <img src={photo.thumb ?? photo.url} alt="" className="size-10 rounded object-cover" />
          <input
            aria-label={`Description of photo ${index + 1}`}
            placeholder="Describe the photo"
            className="input input-xs min-w-0 flex-1"
            dir="auto"
            maxLength={500}
            value={photo.alt}
            disabled={!document.canEdit}
            onChange={(event) =>
              set(
                photos.map((each, at) =>
                  at === index ? { ...each, alt: event.target.value } : each,
                ),
              )
            }
          />
          <button
            type="button"
            className="btn btn-xs"
            aria-label={`Move photo ${index + 1} earlier`}
            disabled={!document.canEdit || index === 0}
            onClick={() => {
              const next = [...photos]
              next.splice(index - 1, 0, ...next.splice(index, 1))
              set(next)
            }}
          >
            ↑
          </button>
          <button
            type="button"
            className="btn btn-xs"
            aria-label={`Remove photo ${index + 1}`}
            disabled={!document.canEdit}
            onClick={() => set(photos.filter((_, at) => at !== index))}
          >
            ✕
          </button>
        </div>
      ))}
      {library ? (
        <div className="flex flex-col gap-2">
          <div className="grid max-h-60 grid-cols-3 gap-1 overflow-y-auto">
            {library
              .filter((image) => !photos.some((photo) => photo.url === image.url))
              .map((image) => (
                <button
                  key={image.url}
                  type="button"
                  aria-label={`Add ${image.filename}`}
                  disabled={photos.length >= MAX_PHOTOS}
                  onClick={() => add(image)}
                >
                  <img
                    src={thumbOf(image) ?? image.url}
                    alt=""
                    className="aspect-square w-full rounded object-cover"
                  />
                </button>
              ))}
          </div>
          <button type="button" className="btn btn-xs self-start" onClick={() => setLibrary(null)}>
            Done
          </button>
        </div>
      ) : (
        <button
          type="button"
          className="btn btn-sm self-start"
          disabled={!document.canEdit}
          onClick={openLibrary}
        >
          Add photos
        </button>
      )}
      <span className="text-xs opacity-70">
        Upload pictures in Media first. Save the post after.
      </span>
      {problem ? (
        <span role="alert" className="text-xs text-error">
          {problem}
        </span>
      ) : null}
    </div>
  )
}

/** The type's own fields, photos and documents, beside the post. */
function Details(props: EditorSlotProps & { type: PresetType; request: AdminRequest }) {
  const { type, document, request } = props
  const id = useId()
  const files = filesOf(document.meta[FILES_KEY])
  const [library, setLibrary] = useState<{ url: string; filename: string }[] | null>(null)
  const [problem, setProblem] = useState('')
  const setFiles = (next: PresetFile[]) =>
    document.setMeta(FILES_KEY, next.length > 0 ? next : undefined)

  const openLibrary = async () => {
    setProblem('')
    const response = await request('/api/media?kind=document&limit=100').catch(() => null)
    if (!response?.ok) {
      setProblem('The media library couldn’t be read.')
      return
    }
    const body = (await response.json()) as { items: { url: string; filename: string }[] }
    setLibrary(body.items)
  }

  return (
    <div className="flex flex-col gap-3 text-sm">
      {type.fields.map((field) => {
        const value = document.meta[field.key]
        return (
          <div key={field.key} className="flex flex-col gap-1">
            <label htmlFor={`${id}-${field.key}`} className="text-xs font-medium">
              {field.label.en}
            </label>
            <input
              id={`${id}-${field.key}`}
              type={INPUT_TYPES[field.kind]}
              className="input input-sm w-full"
              maxLength={200}
              dir="auto"
              value={typeof value === 'string' ? value : ''}
              disabled={!document.canEdit}
              onChange={(event) => document.setMeta(field.key, event.target.value || undefined)}
            />
          </div>
        )
      })}
      {type.photos ? <Photos {...props} /> : null}
      <div className={type.documents === false ? 'hidden' : 'flex flex-col gap-1'}>
        <span className="text-xs font-medium">Documents</span>
        {files.map((file, index) => (
          <div key={file.url} className="flex items-center gap-2">
            <input
              aria-label="Name shown for the document"
              className="input input-xs min-w-0 flex-1"
              dir="auto"
              maxLength={200}
              value={file.name}
              disabled={!document.canEdit}
              onChange={(event) => {
                // A document always has a name: the last letter can't be rubbed out.
                if (!event.target.value) return
                setFiles(
                  files.map((each, at) =>
                    at === index ? { ...each, name: event.target.value } : each,
                  ),
                )
              }}
            />
            <button
              type="button"
              className="btn btn-xs"
              disabled={!document.canEdit}
              onClick={() => setFiles(files.filter((_, at) => at !== index))}
            >
              Remove
            </button>
          </div>
        ))}
        {document.canEdit && files.length < MAX_FILES ? (
          library ? (
            <select
              aria-label="Add a document"
              className="select select-sm w-full"
              value=""
              onChange={(event) => {
                const found = library.find((each) => each.url === event.target.value)
                if (found) setFiles([...files, { url: found.url, name: found.filename }])
                setLibrary(null)
              }}
            >
              <option value="">
                {library.length > 0 ? 'Choose a document…' : 'No documents in the library yet'}
              </option>
              {library
                .filter((each) => !files.some((file) => file.url === each.url))
                .map((each) => (
                  <option key={each.url} value={each.url}>
                    {each.filename}
                  </option>
                ))}
            </select>
          ) : (
            <button type="button" className="btn btn-sm self-start" onClick={openLibrary}>
              Add a document
            </button>
          )
        ) : null}
        <span className="text-xs opacity-70">Upload PDFs in Media first. Save the post after.</span>
        {problem ? (
          <span role="alert" className="text-xs text-error">
            {problem}
          </span>
        ) : null}
      </div>
    </div>
  )
}

/** The name shown as a post's author, when it isn't the account's. */
function Byline({ field, document }: EditorSlotProps & { field: { key: string } }) {
  const id = useId()
  const value = document.meta[field.key]
  return (
    <div className="flex flex-col gap-1 text-sm">
      <label htmlFor={id} className="text-xs font-medium">
        Byline
      </label>
      <input
        id={id}
        className="input input-sm w-full"
        dir="auto"
        maxLength={200}
        value={typeof value === 'string' ? value : ''}
        disabled={!document.canEdit}
        onChange={(event) => document.setMeta(field.key, event.target.value || undefined)}
      />
      <span className="text-xs opacity-70">
        Leave empty to show the author’s own name. Useful for agencies and guest writers.
      </span>
    </div>
  )
}

interface Offer {
  plugin: string
  applied: { at: string; language: string } | null
}

/** The preset's tab under Settings: choose a language and apply the starter defaults. */
function Starter({ shape, request }: { shape: PresetShape; request: AdminRequest }) {
  const id = useId()
  const [language, setLanguage] = useState<Language>('en')
  const [offer, setOffer] = useState<Offer | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')

  useEffect(() => {
    let cancelled = false
    request('/api/plugins/starters')
      .then(async (response) =>
        response.ok ? ((await response.json()) as { items: Offer[] }) : null,
      )
      .then((body) => {
        const mine = body?.items.find((each) => each.plugin === shape.slug)
        if (cancelled || !mine) return
        setOffer(mine)
        if (isLanguage(mine.applied?.language)) setLanguage(mine.applied.language)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [request, shape])

  const apply = async () => {
    setBusy(true)
    setMessage('')
    const response = await request(`/api/plugins/${shape.slug}/starter`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ language }),
    }).catch(() => null)
    const body = (await response?.json().catch(() => null)) as {
      created?: string[]
      error?: { message?: string }
    } | null
    setBusy(false)
    if (!response?.ok) {
      setMessage(body?.error?.message ?? 'It couldn’t be applied. Try again.')
      return
    }
    const count = body?.created?.length ?? 0
    setMessage(
      count === 0
        ? 'Nothing to add: everything is already there.'
        : `Added ${count} ${count === 1 ? 'thing' : 'things'}. Reload to see them.`,
    )
    setOffer({ plugin: shape.slug, applied: { at: new Date().toISOString(), language } })
  }

  return (
    <div className="flex max-w-xl flex-col gap-3 text-sm">
      <h2 className="text-lg font-semibold">{shape.name}</h2>
      <p className="opacity-80">
        Adds starter pages (published), groups, a main menu and the language setting. Anything you
        already have is left as it is, and running it again adds nothing twice.
      </p>
      <div className="flex flex-col gap-1">
        <label htmlFor={id} className="text-xs font-medium">
          Language
        </label>
        <select
          id={id}
          className="select select-sm w-60"
          value={language}
          onChange={(event) => {
            if (isLanguage(event.target.value)) setLanguage(event.target.value)
          }}
        >
          {languages.map((each) => (
            <option key={each} value={each}>
              {LANGUAGE_NAMES[each]}
            </option>
          ))}
        </select>
      </div>
      <button
        type="button"
        className="btn btn-primary btn-sm self-start"
        disabled={busy}
        onClick={apply}
      >
        {busy ? 'Applying…' : 'Apply starter defaults'}
      </button>
      {offer?.applied ? (
        <p className="text-xs opacity-70">
          Last applied {new Date(offer.applied.at).toLocaleString()}.
        </p>
      ) : null}
      {message ? <p role="status">{message}</p> : null}
    </div>
  )
}

export function presetAdmin(shape: PresetShape) {
  return defineAdminPlugin({
    slug: shape.slug,
    setup({ slots, request }) {
      for (const type of shape.types) {
        slots.addFill('editor:sidebar', {
          id: `details-${type.slug}`,
          meta: { title: `${type.singular.en} details` },
          order: 1,
          when: (props) => props.postType === type.slug,
          component: (props) => <Details {...props} type={type} request={request} />,
        })
      }
      const { byline } = shape
      if (byline) {
        slots.addFill('editor:sidebar', {
          id: 'byline',
          meta: { title: 'Byline' },
          order: 1,
          when: (props) => props.postType === 'post',
          component: (props) => <Byline {...props} field={byline} />,
        })
      }
      slots.addFill('settings:tabs', {
        id: 'starter',
        meta: { label: shape.name },
        capability: 'settings.manage',
        component: () => <Starter shape={shape} request={request} />,
      })
    },
  })
}
