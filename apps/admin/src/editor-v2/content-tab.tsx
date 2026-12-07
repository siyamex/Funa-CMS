import {
  embedFromUrl,
  isSafeUrl,
  momentFromField,
  momentToField,
  parseMapPlace,
} from '@funa-cms/shared'
import { useId, useState } from 'react'
import { useEditor, useEditorStore } from './context'
import { ColorField, FieldShell, NumberField } from './controls'
import { type Field, fieldsFor, NUMERIC_SELECTS } from './fields'
import { hasItemList, ItemsPanel } from './items-panel'
import { usePanelServices } from './services'

const COLORS = { background: 'Page colour', surface: 'Soft', accent: 'Accent', contrast: 'Dark' }

/** The setting under a key, read as the page keeps it. Stable for the same page, so redraws are cheap. */
function useProp(id: string, key: string): unknown {
  return useEditor((state) => state.model.nodes[id]?.props[key])
}

function Text({
  id,
  field,
  editable,
  kind,
}: {
  id: string
  field: Extract<Field, { kind: 'text' | 'textarea' | 'url' }>
  editable: boolean
  kind: 'text' | 'textarea' | 'url'
}) {
  const store = useEditorStore()
  const value = useProp(id, field.key)
  const text = typeof value === 'string' ? value : ''
  const [draft, setDraft] = useState<string | null>(null)
  const shown = draft ?? text
  const inputId = useId()
  const unsafe = kind === 'url' && shown !== '' && !isSafeUrl(shown.trim())
  const commit = (next: string) => {
    setDraft(next)
    if (kind === 'url' && next !== '' && !isSafeUrl(next.trim())) return
    store.getState().setProps(id, { [field.key]: next === '' ? undefined : next })
  }
  const hint = 'hint' in field ? field.hint : undefined
  return (
    <FieldShell
      label={field.label}
      htmlFor={inputId}
      hint={hint}
      error={
        unsafe ? 'This kind of address isn’t allowed. Use https://, /page, mailto: or tel:.' : null
      }
    >
      {kind === 'textarea' ? (
        <textarea
          id={inputId}
          className="textarea w-full text-sm"
          rows={4}
          maxLength={'max' in field ? field.max : undefined}
          value={shown}
          disabled={!editable}
          onChange={(event) => commit(event.target.value)}
          onBlur={() => setDraft(null)}
        />
      ) : (
        <input
          id={inputId}
          className={`input input-sm w-full ${unsafe ? 'input-error' : ''}`}
          type={kind === 'url' ? 'url' : 'text'}
          maxLength={'max' in field ? field.max : undefined}
          placeholder={'placeholder' in field ? field.placeholder : undefined}
          value={shown}
          disabled={!editable}
          aria-invalid={unsafe || undefined}
          onChange={(event) => commit(event.target.value)}
          onBlur={() => setDraft(null)}
        />
      )}
    </FieldShell>
  )
}

function Select({
  id,
  field,
  editable,
}: {
  id: string
  field: Extract<Field, { kind: 'select' }>
  editable: boolean
}) {
  const store = useEditorStore()
  const value = useProp(id, field.key)
  const inputId = useId()
  return (
    <FieldShell label={field.label} htmlFor={inputId}>
      <select
        id={inputId}
        className="select select-sm w-full"
        value={value === undefined ? '' : String(value)}
        disabled={!editable}
        onChange={(event) => {
          const next = event.target.value
          store.getState().setProps(id, {
            [field.key]:
              next === '' ? undefined : NUMERIC_SELECTS.has(field.key) ? Number(next) : next,
          })
        }}
      >
        <option value="">{field.empty ?? 'As the theme has it'}</option>
        {field.options.map(([name, text]) => (
          <option key={name} value={name}>
            {text}
          </option>
        ))}
      </select>
    </FieldShell>
  )
}

function Picture({
  id,
  field,
  editable,
}: {
  id: string
  field: Extract<Field, { kind: 'image' }>
  editable: boolean
}) {
  const store = useEditorStore()
  const { choosePicture } = usePanelServices()
  const src = useProp(id, field.src)
  const has = typeof src === 'string' && src !== ''
  return (
    <FieldShell
      label={field.label}
      hint={
        has ? 'Double-click a picture on the page to change it, too.' : 'From the media library.'
      }
    >
      <div className="flex items-center gap-2">
        {has ? (
          <img
            src={src}
            alt=""
            className="size-12 rounded border border-base-content/15 object-cover"
          />
        ) : null}
        <button
          type="button"
          className="btn btn-sm"
          disabled={!editable}
          onClick={() => choosePicture(id, { src: field.src, mediaId: field.mediaId })}
        >
          {has ? 'Change' : 'Choose a picture'}
        </button>
        {has ? (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={!editable}
            onClick={() =>
              store.getState().setProps(id, { [field.src]: undefined, [field.mediaId]: undefined })
            }
          >
            Remove
          </button>
        ) : null}
      </div>
    </FieldShell>
  )
}

function Place({
  id,
  field,
  editable,
}: {
  id: string
  field: Extract<Field, { kind: 'place' }>
  editable: boolean
}) {
  const store = useEditorStore()
  const lat = useProp(id, 'lat')
  const lon = useProp(id, 'lon')
  const [text, setText] = useState('')
  const inputId = useId()
  const found = text.trim() === '' ? null : parseMapPlace(text)
  const bad = text.trim() !== '' && !found
  return (
    <FieldShell
      label={field.label}
      htmlFor={inputId}
      hint={
        typeof lat === 'number' && typeof lon === 'number'
          ? `Now: ${lat}, ${lon}`
          : 'Paste coordinates, or a link from OpenStreetMap or Google Maps.'
      }
      error={bad ? 'No place found in that.' : null}
    >
      <input
        id={inputId}
        className={`input input-sm w-full ${bad ? 'input-error' : ''}`}
        placeholder="51.5072, -0.1276"
        value={text}
        disabled={!editable}
        onChange={(event) => {
          setText(event.target.value)
          const place = parseMapPlace(event.target.value)
          if (place)
            store.getState().setProps(id, { lat: place.lat, lon: place.lon, zoom: place.zoom })
        }}
      />
    </FieldShell>
  )
}

function Video({
  id,
  field,
  editable,
}: {
  id: string
  field: Extract<Field, { kind: 'video' }>
  editable: boolean
}) {
  const store = useEditorStore()
  const provider = useProp(id, 'provider')
  const code = useProp(id, 'id')
  const [text, setText] = useState('')
  const inputId = useId()
  const bad = text.trim() !== '' && !embedFromUrl(text)
  return (
    <FieldShell
      label={field.label}
      htmlFor={inputId}
      hint={
        typeof code === 'string' && code !== ''
          ? `Now: ${String(provider)} ${code}`
          : 'Paste a YouTube or Vimeo link.'
      }
      error={bad ? 'That isn’t a YouTube or Vimeo link.' : null}
    >
      <input
        id={inputId}
        className={`input input-sm w-full ${bad ? 'input-error' : ''}`}
        placeholder="https://www.youtube.com/watch?v=…"
        value={text}
        disabled={!editable}
        onChange={(event) => {
          setText(event.target.value)
          const video = embedFromUrl(event.target.value)
          if (video) store.getState().setProps(id, { provider: video.provider, id: video.id })
        }}
      />
    </FieldShell>
  )
}

function FieldView({ id, field, editable }: { id: string; field: Field; editable: boolean }) {
  const store = useEditorStore()
  const { canWriteCode } = usePanelServices()
  const value = useProp(id, 'key' in field ? field.key : '')
  switch (field.kind) {
    case 'text':
    case 'textarea':
    case 'url':
      return <Text id={id} field={field} editable={editable} kind={field.kind} />
    case 'code':
      return canWriteCode ? (
        <Text id={id} field={{ ...field, kind: 'textarea' }} editable={editable} kind="textarea" />
      ) : (
        <p className="rounded-lg bg-base-200 p-3 text-xs opacity-80">
          Only someone who can write code may change this element’s HTML. It stays as it is.
        </p>
      )
    case 'select':
      return <Select id={id} field={field} editable={editable} />
    case 'number':
      return (
        <NumberField
          label={field.label}
          value={typeof value === 'number' ? value : undefined}
          min={field.min}
          max={field.max}
          step={field.step}
          hint={field.hint}
          disabled={!editable}
          onChange={(next) => store.getState().setProps(id, { [field.key]: next })}
        />
      )
    case 'toggle':
      return (
        <label className="flex items-center justify-between gap-3 text-sm">
          {field.label}
          <input
            type="checkbox"
            className="toggle toggle-primary toggle-sm"
            checked={value === true}
            disabled={!editable}
            onChange={(event) =>
              store
                .getState()
                .setProps(id, { [field.key]: event.target.checked ? true : undefined })
            }
          />
        </label>
      )
    case 'moment':
      return (
        <FieldShell label={field.label} htmlFor={`${id}-${field.key}`} hint={field.hint}>
          <input
            id={`${id}-${field.key}`}
            type="datetime-local"
            className="input input-sm w-full"
            value={momentToField(typeof value === 'string' ? value : null)}
            disabled={!editable}
            onChange={(event) => {
              const next = momentFromField(event.target.value)
              if (next) store.getState().setProps(id, { [field.key]: next })
            }}
          />
        </FieldShell>
      )
    case 'color':
      return (
        <ColorField
          label={field.label}
          value={typeof value === 'string' ? value : ''}
          tokens={COLORS}
          disabled={!editable}
          onChange={(next) => store.getState().setProps(id, { [field.key]: next })}
        />
      )
    case 'image':
      return <Picture id={id} field={field} editable={editable} />
    case 'place':
      return <Place id={id} field={field} editable={editable} />
    case 'video':
      return <Video id={id} field={field} editable={editable} />
  }
}

/** How many columns a row has, with the rest of what a row offers. */
function ColumnCount({ id, editable }: { id: string; editable: boolean }) {
  const store = useEditorStore()
  const count = useEditor((state) => state.model.nodes[id]?.children.length ?? 0)
  return (
    <NumberField
      label="Columns"
      value={count}
      min={1}
      max={6}
      disabled={!editable}
      onChange={(next) => next !== undefined && store.getState().setColumns(id, next)}
      hint="Fewer columns fold what they held into the last one."
    />
  )
}

/** The selected element's own settings: what it says and how it behaves, as the page keeps them. */
export function ContentTab({ id, editable }: { id: string; editable: boolean }) {
  const type = useEditor((state) => state.model.nodes[id]?.type ?? '')
  const fields = fieldsFor(type)
  const items = hasItemList(type)
  const textual = ['heading', 'paragraph', 'blockquote', 'bulletList', 'orderedList'].includes(type)
  return (
    <div className="flex flex-col gap-4 p-4">
      {textual ? (
        <p className="text-xs opacity-60">Double-click it on the page to change its words.</p>
      ) : null}
      {type === 'columns' ? <ColumnCount id={id} editable={editable} /> : null}
      {fields.map((field) => (
        <FieldView key={field.label} id={id} field={field} editable={editable} />
      ))}
      {items ? <ItemsPanel id={id} editable={editable} /> : null}
      {fields.length === 0 && !textual && type !== 'columns' && !items ? (
        <p className="text-sm opacity-70">
          This element has no settings of its own. Its look is under Style.
        </p>
      ) : null}
    </div>
  )
}
