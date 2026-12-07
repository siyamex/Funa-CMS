import type { DesignProperty } from '@funa-cms/shared'
import { useState } from 'react'
import { CHOICE_LABELS, PROPERTY_LABELS, stylableProperties } from '../builder/style-panel'
import { useEditor } from './context'
import { ChoiceField, ColorField, Group, LengthField, NumberField } from './controls'
import { useHoverStyle, useStyle } from './style-hooks'

const COLORS = { background: 'Page colour', surface: 'Soft', accent: 'Accent', contrast: 'Dark' }

/** A style whose choices are named, drawn as a choice field with the way back to what it inherits. */
function Choice({
  id,
  property,
  disabled,
}: {
  id: string
  property: DesignProperty
  disabled: boolean
}) {
  const style = useStyle(id, property)
  return (
    <ChoiceField
      label={PROPERTY_LABELS[property]}
      value={style.value}
      options={CHOICE_LABELS[property]}
      onChange={style.set}
      override={style.override}
      disabled={disabled}
    />
  )
}

/** A size: the theme's named steps or a length of one's own. */
function Size({
  id,
  property,
  disabled,
  steps = true,
}: {
  id: string
  property: DesignProperty
  disabled: boolean
  steps?: boolean
}) {
  const style = useStyle(id, property)
  return (
    <LengthField
      label={PROPERTY_LABELS[property]}
      value={style.value}
      steps={steps ? CHOICE_LABELS[property] : {}}
      inherited={style.inherited}
      onChange={style.set}
      override={style.override}
      disabled={disabled}
    />
  )
}

function Colour({
  id,
  property,
  disabled,
}: {
  id: string
  property: DesignProperty
  disabled: boolean
}) {
  const style = useStyle(id, property)
  return (
    <ColorField
      label={PROPERTY_LABELS[property]}
      value={style.value}
      tokens={COLORS}
      onChange={style.set}
      override={style.override}
      disabled={disabled}
    />
  )
}

const BOX: { property: DesignProperty; label: string }[] = [
  { property: 'marginTop', label: 'Space above' },
  { property: 'paddingTop', label: 'Padding top' },
  { property: 'paddingStart', label: 'Padding at start' },
  { property: 'paddingEnd', label: 'Padding at end' },
  { property: 'paddingBottom', label: 'Padding bottom' },
  { property: 'marginBottom', label: 'Space below' },
]

/** What a spacing button shows: a step by its name's first letters, a length as it is, or a dash. */
const short = (value: string) =>
  value === ''
    ? '–'
    : /^\d/.test(value)
      ? value
      : (CHOICE_LABELS.marginTop[value] ?? value)
          .replace('Extra large', 'XL')
          .replace('Extra small', 'XS')

function SpacingCell({
  id,
  property,
  label,
  chosen,
  onChoose,
  className,
}: {
  id: string
  property: DesignProperty
  label: string
  chosen: boolean
  onChoose: () => void
  className: string
}) {
  const style = useStyle(id, property)
  return (
    <button
      type="button"
      aria-label={`${label}: ${style.value || 'as it is'}`}
      aria-pressed={chosen}
      onClick={onChoose}
      className={`${className} flex items-center justify-center gap-1 rounded px-1 py-0.5 text-xs tabular-nums ${chosen ? 'bg-primary text-primary-content' : 'hover:bg-base-content/10'}`}
    >
      {style.override?.own ? (
        <span
          className="size-1.5 rounded-full bg-primary-content/80 ring-1 ring-primary"
          aria-hidden="true"
        />
      ) : null}
      {short(style.value)}
    </button>
  )
}

/**
 * The box around an element drawn as it is: space outside it, then space inside it, with a value on each
 * side. Pick a side and set it below, as a step or a length.
 */
function BoxModel({
  id,
  disabled,
  allowed,
}: {
  id: string
  disabled: boolean
  allowed: ReadonlySet<DesignProperty>
}) {
  const [side, setSide] = useState<DesignProperty>('paddingTop')
  const sides = BOX.filter((entry) => allowed.has(entry.property))
  const current = sides.find((entry) => entry.property === side) ?? sides[0]
  if (!current) return null
  const has = (property: DesignProperty) => allowed.has(property)
  return (
    <div className="flex flex-col gap-3">
      <fieldset className="rounded-lg border border-dashed border-base-content/30 bg-base-200/60 p-1.5 text-center">
        <legend className="sr-only">Spacing around and inside</legend>
        <div className="grid grid-cols-1 gap-1">
          {has('marginTop') ? (
            <SpacingCell
              id={id}
              property="marginTop"
              label="Space above"
              chosen={side === 'marginTop'}
              onChoose={() => setSide('marginTop')}
              className="mx-auto w-20"
            />
          ) : null}
          <div className="rounded-md border border-base-content/30 bg-base-100 p-1.5">
            <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-1">
              <span />
              {has('paddingTop') ? (
                <SpacingCell
                  id={id}
                  property="paddingTop"
                  label="Padding top"
                  chosen={side === 'paddingTop'}
                  onChoose={() => setSide('paddingTop')}
                  className="w-16"
                />
              ) : (
                <span />
              )}
              <span />
              {has('paddingStart') ? (
                <SpacingCell
                  id={id}
                  property="paddingStart"
                  label="Padding at start"
                  chosen={side === 'paddingStart'}
                  onChoose={() => setSide('paddingStart')}
                  className="w-14"
                />
              ) : (
                <span />
              )}
              <span className="rounded border border-base-content/20 bg-base-200 px-2 py-2 text-[0.65rem] opacity-70">
                content
              </span>
              {has('paddingEnd') ? (
                <SpacingCell
                  id={id}
                  property="paddingEnd"
                  label="Padding at end"
                  chosen={side === 'paddingEnd'}
                  onChoose={() => setSide('paddingEnd')}
                  className="w-14"
                />
              ) : (
                <span />
              )}
              <span />
              {has('paddingBottom') ? (
                <SpacingCell
                  id={id}
                  property="paddingBottom"
                  label="Padding bottom"
                  chosen={side === 'paddingBottom'}
                  onChoose={() => setSide('paddingBottom')}
                  className="w-16"
                />
              ) : (
                <span />
              )}
              <span />
            </div>
          </div>
          {has('marginBottom') ? (
            <SpacingCell
              id={id}
              property="marginBottom"
              label="Space below"
              chosen={side === 'marginBottom'}
              onChoose={() => setSide('marginBottom')}
              className="mx-auto w-20"
            />
          ) : null}
        </div>
      </fieldset>
      <Size id={id} property={current.property} disabled={disabled} />
    </div>
  )
}

/** A gradient: an angle and two colours, which go together or not at all. */
function Gradient({ id, disabled }: { id: string; disabled: boolean }) {
  const style = useStyle(id, 'gradient')
  const [angle, from, to] = style.value.split(',')
  const on = style.value !== ''
  const write = (nextAngle: string, nextFrom: string, nextTo: string) =>
    style.set(`${nextAngle},${nextFrom},${nextTo}`)
  return (
    <div className="flex flex-col gap-2">
      <label className="flex items-center justify-between text-xs font-medium">
        <span className="flex items-center gap-1.5">
          {style.override?.own ? (
            <span className="size-1.5 rounded-full bg-primary" aria-hidden="true" />
          ) : null}
          Gradient
        </span>
        <input
          type="checkbox"
          className="toggle toggle-primary toggle-sm"
          checked={on}
          disabled={disabled}
          onChange={(event) =>
            event.target.checked ? write('135', '#6366f1', '#ec4899') : style.set(undefined)
          }
        />
      </label>
      {on ? (
        <div className="flex items-end gap-2">
          <div className="w-20">
            <NumberField
              label="Angle"
              value={Number(angle)}
              min={0}
              max={360}
              step={15}
              onChange={(next) => write(String(next ?? 0), from ?? '#6366f1', to ?? '#ec4899')}
              disabled={disabled}
            />
          </div>
          <input
            type="color"
            aria-label="Gradient from"
            className="size-8 cursor-pointer rounded border border-base-content/25 p-0"
            value={from}
            disabled={disabled}
            onChange={(event) => write(angle ?? '135', event.target.value, to ?? '#ec4899')}
          />
          <input
            type="color"
            aria-label="Gradient to"
            className="size-8 cursor-pointer rounded border border-base-content/25 p-0"
            value={to}
            disabled={disabled}
            onChange={(event) => write(angle ?? '135', from ?? '#6366f1', event.target.value)}
          />
        </div>
      ) : null}
      {style.override?.own ? (
        <button type="button" className="btn btn-ghost btn-xs self-start" onClick={style.reset}>
          Reset gradient to what it inherits
        </button>
      ) : null}
    </div>
  )
}

function Opacity({ id, disabled }: { id: string; disabled: boolean }) {
  const style = useStyle(id, 'opacity')
  return (
    <NumberField
      label="Opacity (%)"
      value={style.value === '' ? undefined : Number(style.value)}
      min={0}
      max={100}
      step={5}
      onChange={(next) => style.set(next === undefined ? undefined : String(next))}
      override={style.override}
      disabled={disabled}
    />
  )
}

const CORNERS: { property: DesignProperty; label: string }[] = [
  { property: 'cornerTopStart', label: 'Top start' },
  { property: 'cornerTopEnd', label: 'Top end' },
  { property: 'cornerBottomStart', label: 'Bottom start' },
  { property: 'cornerBottomEnd', label: 'Bottom end' },
]

function Corner({
  id,
  property,
  label,
  disabled,
}: {
  id: string
  property: DesignProperty
  label: string
  disabled: boolean
}) {
  const style = useStyle(id, property)
  return (
    <LengthField
      label={label}
      value={style.value}
      steps={CHOICE_LABELS.radius}
      inherited={style.inherited}
      onChange={style.set}
      override={style.override}
      disabled={disabled}
      compact
    />
  )
}

/** What changes while the pointer is over the element: colours, opacity, shadow. */
function Hover({ id, disabled }: { id: string; disabled: boolean }) {
  const background = useHoverStyle(id, 'background')
  const text = useHoverStyle(id, 'textColor')
  const border = useHoverStyle(id, 'borderColor')
  const shadow = useHoverStyle(id, 'shadow')
  const opacity = useHoverStyle(id, 'opacity')
  return (
    <>
      <ColorField
        label="Background"
        value={background.value}
        tokens={COLORS}
        onChange={background.set}
        disabled={disabled}
      />
      <ColorField
        label="Text colour"
        value={text.value}
        tokens={COLORS}
        onChange={text.set}
        disabled={disabled}
      />
      <ColorField
        label="Border colour"
        value={border.value}
        tokens={COLORS}
        onChange={border.set}
        disabled={disabled}
      />
      <ChoiceField
        label="Shadow"
        value={shadow.value}
        options={CHOICE_LABELS.shadow}
        onChange={shadow.set}
        disabled={disabled}
        empty="Unchanged"
      />
      <NumberField
        label="Opacity (%)"
        value={opacity.value === '' ? undefined : Number(opacity.value)}
        min={0}
        max={100}
        step={5}
        onChange={(next) => opacity.set(next === undefined ? undefined : String(next))}
        disabled={disabled}
        hint="The pointer's styles show on devices that have a pointer."
      />
    </>
  )
}

/**
 * How the selected element looks, for the device being designed for. Each style is for this device alone:
 * on a tablet or phone, a change leaves desktop as it was, and a field that has its own value there
 * shows a dot and a way back to what it inherits.
 */
export function StyleTab({ id, editable }: { id: string; editable: boolean }) {
  const type = useEditor((state) => state.model.nodes[id]?.type ?? '')
  const device = useEditor((state) => state.device)
  const allowed = new Set(stylableProperties(type))
  const disabled = !editable
  const any = (...properties: DesignProperty[]) =>
    properties.some((property) => allowed.has(property))
  if (allowed.size === 0) {
    return (
      <p className="p-4 text-sm opacity-70">
        This kind of element takes its look from where it sits. Its size is under Content.
      </p>
    )
  }
  return (
    <div className="px-4 pb-6">
      <p className="pt-3 text-xs opacity-60">
        For{' '}
        {device === 'desktop'
          ? 'every device, until a tablet or phone has its own'
          : `${device}s only`}
        .
      </p>
      {any(
        'marginTop',
        'marginBottom',
        'paddingTop',
        'paddingBottom',
        'paddingStart',
        'paddingEnd',
      ) ? (
        <Group title="Spacing">
          <BoxModel id={id} disabled={disabled} allowed={allowed} />
        </Group>
      ) : null}
      {any('width', 'minHeight', 'maxWidth', 'place') ? (
        <Group title="Size" open={false}>
          {allowed.has('width') ? (
            <Size id={id} property="width" steps={false} disabled={disabled} />
          ) : null}
          {allowed.has('minHeight') ? (
            <Size id={id} property="minHeight" steps={false} disabled={disabled} />
          ) : null}
          {allowed.has('maxWidth') ? (
            <Size id={id} property="maxWidth" disabled={disabled} />
          ) : null}
          {allowed.has('place') ? <Choice id={id} property="place" disabled={disabled} /> : null}
        </Group>
      ) : null}
      {any(
        'fontFamily',
        'fontSize',
        'fontWeight',
        'lineHeight',
        'letterSpacing',
        'textCase',
        'textColor',
      ) ? (
        <Group title="Text" open={false}>
          {allowed.has('fontFamily') ? (
            <Choice id={id} property="fontFamily" disabled={disabled} />
          ) : null}
          {allowed.has('fontSize') ? (
            <Size id={id} property="fontSize" disabled={disabled} />
          ) : null}
          {allowed.has('fontWeight') ? (
            <Choice id={id} property="fontWeight" disabled={disabled} />
          ) : null}
          {allowed.has('lineHeight') ? (
            <Choice id={id} property="lineHeight" disabled={disabled} />
          ) : null}
          {allowed.has('letterSpacing') ? (
            <Choice id={id} property="letterSpacing" disabled={disabled} />
          ) : null}
          {allowed.has('textCase') ? (
            <Choice id={id} property="textCase" disabled={disabled} />
          ) : null}
          {allowed.has('textColor') ? (
            <Colour id={id} property="textColor" disabled={disabled} />
          ) : null}
        </Group>
      ) : null}
      {any('background', 'gradient', 'opacity') ? (
        <Group title="Background" open={false}>
          {allowed.has('background') ? (
            <Colour id={id} property="background" disabled={disabled} />
          ) : null}
          {allowed.has('gradient') ? <Gradient id={id} disabled={disabled} /> : null}
          {allowed.has('opacity') ? <Opacity id={id} disabled={disabled} /> : null}
        </Group>
      ) : null}
      {any('borderWidth', 'borderStyle', 'borderColor', 'radius') ? (
        <Group title="Border" open={false}>
          {allowed.has('borderWidth') ? (
            <Choice id={id} property="borderWidth" disabled={disabled} />
          ) : null}
          {allowed.has('borderStyle') ? (
            <Choice id={id} property="borderStyle" disabled={disabled} />
          ) : null}
          {allowed.has('borderColor') ? (
            <Colour id={id} property="borderColor" disabled={disabled} />
          ) : null}
          {allowed.has('radius') ? <Size id={id} property="radius" disabled={disabled} /> : null}
          {any('cornerTopStart') ? (
            <fieldset className="flex flex-col gap-2 rounded-lg border border-base-content/10 p-2">
              <legend className="px-1 text-xs font-medium">Each corner</legend>
              {CORNERS.map((corner) => (
                <Corner
                  key={corner.property}
                  id={id}
                  property={corner.property}
                  label={corner.label}
                  disabled={disabled}
                />
              ))}
            </fieldset>
          ) : null}
        </Group>
      ) : null}
      {allowed.has('shadow') ? (
        <Group title="Shadow" open={false}>
          <Choice id={id} property="shadow" disabled={disabled} />
        </Group>
      ) : null}
      {any('background', 'textColor') ? (
        <Group title="On hover" open={false}>
          <Hover id={id} disabled={disabled} />
        </Group>
      ) : null}
    </div>
  )
}
