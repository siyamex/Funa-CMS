import {
  fontFaceStyles,
  fontFamilyNameSchema,
  fontTypes,
  fontWeights100,
  isFontMimeType,
  MAX_FONT_FACES,
  MAX_FONT_FAMILIES,
  slugify,
  type ThemeFonts,
} from '@funa-cms/shared'
import { useQueries } from '@tanstack/react-query'
import { Trash2, Upload } from 'lucide-react'
import { type FormEvent, useId, useState } from 'react'
import { call, describeError } from '../api'
import { ErrorAlert } from '../components/form'
import { Loading } from '../components/page'
import { useAdmin } from '../context'
import { uploadMedia } from '../media/media'
import { useSetting } from '../settings/use-setting'

const WEIGHT_NAMES: Record<number, string> = {
  100: 'Thin',
  200: 'Extra light',
  300: 'Light',
  400: 'Regular',
  500: 'Medium',
  600: 'Semibold',
  700: 'Bold',
  800: 'Extra bold',
  900: 'Black',
}

type Family = ThemeFonts['families'][number]
type Weight = Family['faces'][number]['weight']
type Style = Family['faces'][number]['style']

const FONT_FILE = /\.(?:woff2|woff|ttf|otf)$/i
const NOT_A_FONT = 'That file isn’t a font. Use a WOFF2, WOFF, TTF or OTF file.'

/** The CSS name a family is known by in the admin's samples, as on the site. */
const cssName = (id: string) => `funa-${id}`

/** An id for a new family, from its name, different from the others. */
function newFamilyId(name: string, taken: readonly Family[]): string {
  const base =
    slugify(name)
      .replace(/[^a-z0-9-]/g, '')
      .replace(/^[^a-z]+/, '') || 'font'
  let id = base.slice(0, 50)
  for (let n = 2; taken.some((family) => family.id === id); n += 1) id = `${base.slice(0, 50)}-${n}`
  return id
}

/** A file's name without its extension, as a starting name for the font. */
const nameFromFile = (file: File) =>
  file.name
    .replace(/\.[^.]+$/, '')
    .replace(/[-_]+(regular|bold|italic|light|medium|thin|black|semibold|webfont)\b/gi, '')
    .replace(/[_]+/g, ' ')
    .replace(/[^\p{L}\p{N} -]/gu, '')
    .trim()
    .slice(0, 60)

/**
 * The site's own fonts: uploaded here, a file for each weight and style, and saved at once, as files in
 * the library are. Choosing one for headings or text is part of the theme's look, saved with it.
 */
export function OwnFonts({
  headingFont,
  bodyFont,
  onChoose,
}: {
  headingFont: string | undefined
  bodyFont: string | undefined
  onChoose: (key: 'headingFont' | 'bodyFont', value: string | undefined) => void
}) {
  const { api } = useAdmin()
  const setting = useSetting('theme.fonts')
  const ids =
    setting.data?.families.flatMap((family) => family.faces.map((face) => face.mediaId)) ?? []
  const files = useQueries({
    queries: ids.map((id) => ({
      queryKey: ['media', id],
      queryFn: () => call(api.client.api.media[':id'].$get({ param: { id } })),
      retry: false,
    })),
  })
  const urls = new Map(
    files.flatMap((file) =>
      file.data ? [[file.data.id, { url: file.data.url, type: file.data.mimeType }] as const] : [],
    ),
  )
  const headingId = useId()
  const bodyId = useId()

  if (setting.data === undefined) return <Loading />
  const families = setting.data.families
  // The samples here use the same files the site does.
  const faces = families
    .flatMap((family) =>
      family.faces.flatMap((face) => {
        const file = urls.get(face.mediaId)
        if (!file || !isFontMimeType(file.type)) return []
        return [
          `@font-face{font-family:"${cssName(family.id)}";src:url("${encodeURI(file.url)}") format("${fontTypes[file.type]}");font-weight:${face.weight};font-style:${face.style};font-display:swap}`,
        ]
      }),
    )
    .join('')

  const save = async (next: Family[]) => setting.save({ families: next })
  const removeFace = async (family: Family, index: number) => {
    const rest = family.faces.filter((_, at) => at !== index)
    const next =
      rest.length === 0
        ? families.filter((each) => each.id !== family.id)
        : families.map((each) => (each.id === family.id ? { ...each, faces: rest } : each))
    if ((await save(next)) && rest.length === 0) {
      // A family that's gone can't be the theme's font any more.
      if (headingFont === family.id) onChoose('headingFont', undefined)
      if (bodyFont === family.id) onChoose('bodyFont', undefined)
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {faces ? <style>{faces}</style> : null}
      {families.length === 0 ? (
        <p className="rounded-xl bg-base-200/70 p-3 text-xs opacity-75">
          None yet. Upload a WOFF2, WOFF, TTF or OTF file to use your own font, such as your brand’s
          or one for Arabic or Hebrew text.
        </p>
      ) : (
        <ul aria-label="Your fonts" className="flex flex-col gap-2">
          {families.map((family) => (
            <li key={family.id} className="rounded-xl border border-base-content/10 p-3">
              <p
                className="truncate text-lg leading-tight"
                style={{ fontFamily: `"${cssName(family.id)}", system-ui, sans-serif` }}
              >
                {family.name}
              </p>
              <ul className="mt-2 flex flex-col gap-1">
                {family.faces.map((face, index) => (
                  <li
                    key={`${face.weight}-${face.style}`}
                    className="flex items-center justify-between gap-2 text-xs"
                  >
                    <span
                      style={{
                        fontFamily: `"${cssName(family.id)}", system-ui, sans-serif`,
                        fontWeight: face.weight,
                        fontStyle: face.style,
                      }}
                    >
                      {WEIGHT_NAMES[face.weight]}
                      {face.style === 'italic' ? ' italic' : ''}
                      {urls.has(face.mediaId) || files.some((file) => file.isLoading)
                        ? ''
                        : ' (file missing)'}
                    </span>
                    <button
                      type="button"
                      className="btn btn-ghost btn-xs text-error"
                      aria-label={`Remove ${family.name} ${WEIGHT_NAMES[face.weight]}${face.style === 'italic' ? ' italic' : ''}`}
                      disabled={setting.saving}
                      onClick={() => void removeFace(family, index)}
                    >
                      <Trash2 size={12} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
      {setting.error ? <ErrorAlert>{setting.error}</ErrorAlert> : null}

      {families.length > 0 ? (
        <div className="grid gap-2">
          <label htmlFor={headingId} className="text-xs font-medium">
            Headings font
          </label>
          <select
            id={headingId}
            className="select select-sm w-full"
            value={
              headingFont && families.some((each) => each.id === headingFont) ? headingFont : ''
            }
            onChange={(event) => onChoose('headingFont', event.target.value || undefined)}
          >
            <option value="">The theme’s</option>
            {families.map((family) => (
              <option key={family.id} value={family.id}>
                {family.name}
              </option>
            ))}
          </select>
          <label htmlFor={bodyId} className="text-xs font-medium">
            Text font
          </label>
          <select
            id={bodyId}
            className="select select-sm w-full"
            value={bodyFont && families.some((each) => each.id === bodyFont) ? bodyFont : ''}
            onChange={(event) => onChoose('bodyFont', event.target.value || undefined)}
          >
            <option value="">The theme’s</option>
            {families.map((family) => (
              <option key={family.id} value={family.id}>
                {family.name}
              </option>
            ))}
          </select>
        </div>
      ) : null}

      <AddFont families={families} onSave={save} />
    </div>
  )
}

/** Uploads one font file and adds it to the family of its name, or starts that family. */
function AddFont({
  families,
  onSave,
}: {
  families: Family[]
  onSave: (families: Family[]) => Promise<boolean>
}) {
  const { api } = useAdmin()
  const fileId = useId()
  const nameId = useId()
  const weightId = useId()
  const styleId = useId()
  const [file, setFile] = useState<File | null>(null)
  const [name, setName] = useState('')
  const [weight, setWeight] = useState<Weight>(400)
  const [style, setStyle] = useState<Style>('normal')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [added, setAdded] = useState<string | null>(null)

  const existing = families.find(
    (family) => family.name.toLowerCase() === name.trim().toLowerCase(),
  )
  const full = !existing && families.length >= MAX_FONT_FAMILIES
  const clash = existing?.faces.some((face) => face.weight === weight && face.style === style)
  const tooMany = existing ? existing.faces.length >= MAX_FONT_FACES : false

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setProblem(null)
    setAdded(null)
    if (!file) return setProblem('Choose a font file first.')
    // Checked again by the server from the file's bytes; this saves uploading what can't be a font.
    if (!FONT_FILE.test(file.name)) return setProblem(NOT_A_FONT)
    const named = fontFamilyNameSchema.safeParse(name)
    if (!named.success) return setProblem(named.error.issues[0]?.message ?? 'Check the name')
    if (full) return setProblem(`A site can have up to ${MAX_FONT_FAMILIES} fonts.`)
    if (tooMany) return setProblem(`A font can have up to ${MAX_FONT_FACES} files.`)
    if (clash) return setProblem('This font has a file for that weight and style already.')
    setBusy(true)
    try {
      const item = await uploadMedia(api, file)
      if (!isFontMimeType(item.mimeType)) {
        // Named like a font but something else inside: it doesn't stay in the library.
        await call(api.client.api.media[':id'].$delete({ param: { id: item.id } })).catch(() => {})
        setProblem(NOT_A_FONT)
        return
      }
      const face = { mediaId: item.id, weight, style }
      const next = existing
        ? families.map((family) =>
            family.id === existing.id ? { ...family, faces: [...family.faces, face] } : family,
          )
        : [...families, { id: newFamilyId(named.data, families), name: named.data, faces: [face] }]
      if (await onSave(next)) {
        setAdded(`${named.data} ${WEIGHT_NAMES[weight]}${style === 'italic' ? ' italic' : ''}`)
        setFile(null)
      }
    } catch (failure) {
      setProblem(describeError(failure))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      onSubmit={submit}
      className="flex flex-col gap-2 rounded-xl border border-dashed border-base-content/15 p-3"
      aria-label="Add a font"
    >
      <p className="text-xs font-semibold">Add a font</p>
      <label htmlFor={fileId} className="text-xs font-medium">
        Font file
      </label>
      <input
        id={fileId}
        type="file"
        accept=".woff2,.woff,.ttf,.otf,font/woff2,font/woff,font/ttf,font/otf"
        className="file-input file-input-sm w-full"
        disabled={busy}
        onChange={(event) => {
          const chosen = event.target.files?.[0] ?? null
          setFile(chosen)
          if (chosen && name.trim() === '') setName(nameFromFile(chosen))
        }}
      />
      <label htmlFor={nameId} className="text-xs font-medium">
        Font name
      </label>
      <input
        id={nameId}
        className="input input-sm w-full"
        maxLength={60}
        placeholder="Brand Sans"
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
      {existing ? (
        <p className="text-xs opacity-60">Adds another weight or style to {existing.name}.</p>
      ) : null}
      <div className="grid grid-cols-2 gap-2">
        <div className="flex flex-col gap-1">
          <label htmlFor={weightId} className="text-xs font-medium">
            Weight
          </label>
          <select
            id={weightId}
            className="select select-sm"
            value={weight}
            onChange={(event) => setWeight(Number(event.target.value) as Weight)}
          >
            {fontWeights100.map((each) => (
              <option key={each} value={each}>
                {WEIGHT_NAMES[each]}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={styleId} className="text-xs font-medium">
            Style
          </label>
          <select
            id={styleId}
            className="select select-sm"
            value={style}
            onChange={(event) => setStyle(event.target.value === 'italic' ? 'italic' : 'normal')}
          >
            {fontFaceStyles.map((each) => (
              <option key={each} value={each}>
                {each === 'italic' ? 'Italic' : 'Upright'}
              </option>
            ))}
          </select>
        </div>
      </div>
      {problem ? <ErrorAlert>{problem}</ErrorAlert> : null}
      {added ? (
        <p role="status" className="text-xs text-success">
          Added {added}.
        </p>
      ) : null}
      <button type="submit" className="btn btn-sm self-start" disabled={busy}>
        <Upload size={14} aria-hidden="true" />
        {busy ? 'Uploading…' : 'Upload the font'}
      </button>
      <p className="text-xs opacity-60">
        Use fonts you’re allowed to put on a website. WOFF2 files are the smallest.
      </p>
    </form>
  )
}
