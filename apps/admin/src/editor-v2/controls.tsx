import { RotateCcw } from 'lucide-react'
import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import {
  formatLength,
  type Length,
  nudged,
  parseLength,
  parseWhole,
  scrubbed,
  splitLength,
  UNITS,
  type Unit,
} from './length'

/**
 * The editor's inputs. Numbers can be typed, nudged with the arrow keys (ten at a time with Shift, a
 * tenth with Alt) or dragged by their label, the way design tools do. A field that has its own value on
 * a tablet or phone shows a dot, and a button to go back to what it inherits.
 */

/** Drags a label sideways to change a number: a notch every two pixels, ten times as far with Shift. */
function useScrub(
  start: () => void,
  apply: (distance: number, keys: { shift: boolean; alt: boolean }) => void,
) {
  return (event: React.PointerEvent<HTMLElement>) => {
    if (event.button !== 0) return
    const element = event.currentTarget
    const origin = event.clientX
    start()
    element.setPointerCapture?.(event.pointerId)
    const move = (next: PointerEvent) =>
      apply(next.clientX - origin, { shift: next.shiftKey, alt: next.altKey })
    const stop = () => {
      element.removeEventListener('pointermove', move)
      element.removeEventListener('pointerup', stop)
      element.removeEventListener('pointercancel', stop)
      element.releasePointerCapture?.(event.pointerId)
    }
    element.addEventListener('pointermove', move)
    element.addEventListener('pointerup', stop)
    element.addEventListener('pointercancel', stop)
  }
}

interface FieldShellProps {
  label: string
  htmlFor?: string
  hint?: string | undefined
  error?: string | null | undefined
  /** Shown for a field that has its own value on this device, with the way back. */
  override?: { own: boolean; onReset: () => void } | undefined
  children: ReactNode
  onLabelPointerDown?: ((event: React.PointerEvent<HTMLElement>) => void) | undefined
  inline?: boolean | undefined
}

export function FieldShell({
  label,
  htmlFor,
  hint,
  error,
  override,
  children,
  onLabelPointerDown,
  inline,
}: FieldShellProps) {
  return (
    <div className={inline ? 'flex flex-col gap-0.5' : 'flex flex-col gap-1'}>
      <div className="flex items-center justify-between gap-2">
        <label
          htmlFor={htmlFor}
          onPointerDown={onLabelPointerDown}
          className={`flex items-center gap-1.5 text-xs font-medium ${onLabelPointerDown ? 'cursor-ew-resize select-none touch-none' : ''}`}
          title={onLabelPointerDown ? 'Drag to change' : undefined}
        >
          {override?.own ? (
            <span className="size-1.5 rounded-full bg-primary" aria-hidden="true" />
          ) : null}
          {label}
        </label>
        {override?.own ? (
          <button
            type="button"
            className="btn btn-ghost btn-xs h-5 min-h-0 gap-1 px-1 text-[0.7rem] font-normal"
            onClick={override.onReset}
            title="Go back to what it inherits"
            aria-label={`Reset ${label} to what it inherits`}
          >
            <RotateCcw size={10} aria-hidden="true" />
            Reset
          </button>
        ) : null}
      </div>
      {children}
      {error ? (
        <p className="text-xs text-error">{error}</p>
      ) : hint ? (
        <p className="text-xs opacity-60">{hint}</p>
      ) : null}
    </div>
  )
}

/**
 * A text field that keeps what's typed until it makes sense, and hands it over as soon as it does.
 * `check` only looks, so it's safe to call while drawing; `apply` changes things, and runs only from
 * typing.
 */
function useDraft(value: string, check: (text: string) => boolean, apply: (text: string) => void) {
  const [draft, setDraft] = useState<string | null>(null)
  const shown = draft ?? value
  return {
    shown,
    bad: draft !== null && draft !== value && !check(draft),
    onChange: (text: string) => {
      setDraft(text)
      if (check(text)) apply(text)
    },
    done: () => setDraft(null),
  }
}

interface NumberProps {
  label: string
  value: number | undefined
  min: number
  max: number
  step?: number | undefined
  hint?: string | undefined
  /** Setting nothing: the field is emptied. */
  onChange: (value: number | undefined) => void
  override?: FieldShellProps['override']
  disabled?: boolean | undefined
  suffix?: string | undefined
}

/** A whole or half number between limits, typed, nudged or dragged. Empty means not set. */
export function NumberField({
  label,
  value,
  min,
  max,
  step = 1,
  hint,
  onChange,
  override,
  disabled,
  suffix,
}: NumberProps) {
  const id = useId()
  const start = useRef(value ?? min)
  const clamp = (n: number) => Math.min(max, Math.max(min, Math.round(n / step) * step))
  const parse = (text: string): number | null | undefined => {
    if (text.trim() === '') return undefined
    const parsed = step < 1 ? Number(text.replace(',', '.')) : parseWhole(text, min, max)
    return parsed === null || !Number.isFinite(parsed) ? null : clamp(parsed)
  }
  const draft = useDraft(
    value === undefined ? '' : String(value),
    (text) => parse(text) !== null,
    (text) => onChange(parse(text) ?? undefined),
  )
  const scrub = useScrub(
    () => {
      start.current = value ?? min
    },
    (distance, keys) =>
      onChange(
        clamp(
          start.current + Math.round(distance / 2) * step * (keys.shift ? 10 : keys.alt ? 0.1 : 1),
        ),
      ),
  )
  return (
    <FieldShell
      label={label}
      htmlFor={id}
      hint={hint}
      override={override}
      onLabelPointerDown={disabled ? undefined : scrub}
      error={draft.bad ? `A number from ${min} to ${max}.` : null}
    >
      <div className="flex items-center gap-1">
        <input
          id={id}
          className={`input input-sm w-full ${draft.bad ? 'input-error' : ''}`}
          inputMode={step < 1 ? 'decimal' : 'numeric'}
          value={draft.shown}
          disabled={disabled}
          aria-invalid={draft.bad || undefined}
          onChange={(event) => draft.onChange(event.target.value)}
          onBlur={draft.done}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
            event.preventDefault()
            const by =
              (event.key === 'ArrowUp' ? 1 : -1) *
              step *
              (event.shiftKey ? 10 : event.altKey ? 0.1 : 1)
            onChange(clamp((value ?? min) + by))
            draft.done()
          }}
        />
        {suffix ? <span className="text-xs opacity-60">{suffix}</span> : null}
      </div>
    </FieldShell>
  )
}

interface LengthProps {
  label: string
  /** What's stored: a named step, a length such as `24px`, or nothing. */
  value: string
  /** The theme's named steps, with what each is called. Empty for a length only. */
  steps?: Record<string, string>
  /** What's in effect when nothing's set here: shown, never stored. */
  inherited?: string | undefined
  onChange: (value: string | undefined) => void
  override?: FieldShellProps['override']
  hint?: string | undefined
  compact?: boolean
  disabled?: boolean | undefined
}

/**
 * A size: one of the theme's named steps, which follow the theme when it changes, or a length of one's
 * own, typed as "24", "24px" or "1.5rem", nudged by the arrow keys or dragged by the label.
 */
export function LengthField({
  label,
  value,
  steps = {},
  inherited,
  onChange,
  override,
  hint,
  compact,
  disabled,
}: LengthProps) {
  const id = useId()
  const own = splitLength(value)
  const isStep = value !== '' && own === null
  const mode = own ? 'custom' : isStep ? value : ''
  const [unit, setUnit] = useState<Unit>(own?.unit ?? 'px')
  const start = useRef<Length>(own ?? { value: 0, unit })
  const setLength = (length: Length) => onChange(formatLength(length) ?? undefined)
  const kept = (text: string) => {
    const parsed = parseLength(text, unit)
    return parsed ? { parsed, text: formatLength(parsed) } : null
  }
  const draft = useDraft(
    value,
    (text) => kept(text)?.text != null,
    (text) => {
      const found = kept(text)
      if (!found?.text) return
      setUnit(found.parsed.unit)
      onChange(found.text)
    },
  )
  const scrub = useScrub(
    () => {
      start.current = own ?? { value: 0, unit }
    },
    (distance, keys) => setLength(scrubbed(start.current, distance, keys)),
  )
  const hasSteps = Object.keys(steps).length > 0
  return (
    <FieldShell
      label={label}
      htmlFor={id}
      hint={hint}
      override={override}
      inline={compact}
      onLabelPointerDown={disabled || !own ? undefined : scrub}
      error={draft.bad ? 'A number with px, rem, em, %, vw or vh.' : null}
    >
      <div className="flex items-center gap-1">
        {hasSteps ? (
          <select
            id={own ? undefined : id}
            className="select select-sm min-w-0 flex-1"
            aria-label={`${label}: choice`}
            value={mode}
            disabled={disabled}
            onChange={(event) => {
              const next = event.target.value
              if (next === 'custom') setLength(splitLength(inherited ?? '') ?? { value: 16, unit })
              else onChange(next === '' ? undefined : next)
            }}
          >
            <option value="">
              {inherited ? `As it is (${steps[inherited] ?? inherited})` : 'As it is'}
            </option>
            {Object.entries(steps).map(([name, text]) => (
              <option key={name} value={name}>
                {text}
              </option>
            ))}
            <option value="custom">Custom…</option>
          </select>
        ) : null}
        {own || !hasSteps ? (
          <>
            <input
              id={own ? id : undefined}
              className={`input input-sm min-w-0 ${hasSteps ? 'w-16' : 'flex-1'} ${draft.bad ? 'input-error' : ''}`}
              aria-label={hasSteps ? `${label}: length` : label}
              placeholder={inherited && !hasSteps ? inherited : '0'}
              inputMode="decimal"
              value={draft.shown}
              disabled={disabled}
              aria-invalid={draft.bad || undefined}
              onChange={(event) => draft.onChange(event.target.value)}
              onBlur={draft.done}
              onKeyDown={(event) => {
                if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
                event.preventDefault()
                const from = own ?? { value: 0, unit }
                setLength(
                  nudged(from, event.key === 'ArrowUp' ? 1 : -1, {
                    shift: event.shiftKey,
                    alt: event.altKey,
                  }),
                )
                draft.done()
              }}
            />
            <select
              className="select select-sm w-[4.25rem]"
              aria-label={`${label}: unit`}
              value={own?.unit ?? unit}
              disabled={disabled}
              onChange={(event) => {
                const next = event.target.value as Unit
                setUnit(next)
                if (own) setLength({ ...own, unit: next })
              }}
            >
              {UNITS.map((each) => (
                <option key={each} value={each}>
                  {each}
                </option>
              ))}
            </select>
            {!hasSteps && value !== '' ? (
              <button
                type="button"
                className="btn btn-ghost btn-xs btn-square"
                aria-label={`Clear ${label}`}
                onClick={() => onChange(undefined)}
              >
                ×
              </button>
            ) : null}
          </>
        ) : null}
      </div>
    </FieldShell>
  )
}

interface ColorProps {
  label: string
  value: string
  /** The theme's own colours, by name, and what each is called. */
  tokens: Record<string, string>
  onChange: (value: string | undefined) => void
  override?: FieldShellProps['override']
  disabled?: boolean | undefined
}

const SWATCH: Record<string, string> = {
  background: 'var(--color-base-100)',
  surface: 'var(--color-base-200)',
  accent: 'var(--color-primary)',
  contrast: 'var(--color-neutral)',
}

/** One of the theme's colours, which follows the theme, or a colour of one's own. */
export function ColorField({ label, value, tokens, onChange, override, disabled }: ColorProps) {
  const id = useId()
  const hex = /^#[0-9a-f]{6}$/.test(value) ? value : '#888888'
  return (
    <FieldShell label={label} htmlFor={id} override={override}>
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          className={`btn btn-xs h-6 min-h-0 px-2 font-normal ${value === '' ? 'btn-active' : 'btn-ghost'}`}
          aria-pressed={value === ''}
          disabled={disabled}
          onClick={() => onChange(undefined)}
        >
          None
        </button>
        {Object.entries(tokens).map(([name, text]) => (
          <button
            key={name}
            type="button"
            title={text}
            aria-label={`${label}: ${text}`}
            aria-pressed={value === name}
            disabled={disabled}
            className={`size-6 rounded-full border ${value === name ? 'border-primary ring-2 ring-primary/40' : 'border-base-content/25'}`}
            style={{ background: SWATCH[name] ?? 'transparent' }}
            onClick={() => onChange(name)}
          />
        ))}
        <input
          id={id}
          type="color"
          className="size-6 cursor-pointer rounded-full border border-base-content/25 bg-transparent p-0"
          aria-label={`${label}: a colour of your own`}
          value={hex}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value.toLowerCase())}
        />
        {value.startsWith('#') ? (
          <span className="text-xs tabular-nums opacity-60">{value}</span>
        ) : null}
      </div>
    </FieldShell>
  )
}

interface ChoiceProps {
  label: string
  value: string
  options: Record<string, string>
  /** What an empty choice means, such as "As the theme has it". */
  empty?: string
  onChange: (value: string | undefined) => void
  override?: FieldShellProps['override']
  disabled?: boolean | undefined
  hint?: string | undefined
}

export function ChoiceField({
  label,
  value,
  options,
  empty = 'As it is',
  onChange,
  override,
  disabled,
  hint,
}: ChoiceProps) {
  const id = useId()
  return (
    <FieldShell label={label} htmlFor={id} override={override} hint={hint}>
      <select
        id={id}
        className="select select-sm w-full"
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value === '' ? undefined : event.target.value)}
      >
        <option value="">{empty}</option>
        {Object.entries(options).map(([name, text]) => (
          <option key={name} value={name}>
            {text}
          </option>
        ))}
      </select>
    </FieldShell>
  )
}

/** Opens a section of the panel, and remembers whether it's open as long as the panel is. */
export function Group({
  title,
  children,
  open = true,
}: {
  title: string
  children: ReactNode
  open?: boolean
}) {
  const [shown, setShown] = useState(open)
  useEffect(() => setShown(open), [open])
  const id = useId()
  return (
    <section className="border-b border-base-content/8 py-3">
      <h3>
        <button
          type="button"
          aria-expanded={shown}
          aria-controls={id}
          onClick={() => setShown(!shown)}
          className="flex w-full items-center justify-between text-xs font-semibold tracking-wide uppercase opacity-70"
        >
          {title}
          <span aria-hidden="true">{shown ? '−' : '+'}</span>
        </button>
      </h3>
      {shown ? (
        <div id={id} className="mt-3 flex flex-col gap-3">
          {children}
        </div>
      ) : null}
    </section>
  )
}
