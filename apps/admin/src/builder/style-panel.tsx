import {
  type AstNode,
  COLOR,
  colorTokens,
  contrastRatio,
  type Design,
  type DesignProperty,
  type Device,
  designLevels,
  designOf,
  designProperties,
  HEX_COLOR,
  inheritedDesign,
  levelOf,
  resolveDesign,
  withDesignValues,
  withoutDevice,
} from '@funa-cms/shared'
import { useId } from 'react'
import { useBuilder } from './context'
import { idOf, nodeAt, pathOf, setAttrs } from './model'

/**
 * The Style tab: an element's own spacing, colours, text, border, corners, shadow and width, for the
 * device previewed. Desktop's styles are every device's, unless a tablet or phone has its own, so
 * previewing a phone and changing a size changes it for phones alone, as the preview shows.
 *
 * With several elements picked, a change goes to all of them, and a style they don't share shows as
 * mixed until it's set.
 */

export const PROPERTY_LABELS: Record<DesignProperty, string> = {
  marginTop: 'Space above',
  marginBottom: 'Space below',
  paddingTop: 'Padding top',
  paddingBottom: 'Padding bottom',
  paddingStart: 'Padding at start',
  paddingEnd: 'Padding at end',
  textColor: 'Text colour',
  background: 'Background colour',
  fontFamily: 'Font',
  fontSize: 'Text size',
  fontWeight: 'Weight',
  lineHeight: 'Line height',
  letterSpacing: 'Letter spacing',
  textCase: 'Letter case',
  borderWidth: 'Border',
  borderStyle: 'Border style',
  borderColor: 'Border colour',
  radius: 'Corners',
  shadow: 'Shadow',
  maxWidth: 'Widest it goes',
  place: 'Position',
  width: 'Width',
  minHeight: 'Least height',
  opacity: 'Opacity',
  gradient: 'Gradient',
  cornerTopStart: 'Corner at the top start',
  cornerTopEnd: 'Corner at the top end',
  cornerBottomStart: 'Corner at the bottom start',
  cornerBottomEnd: 'Corner at the bottom end',
}

const SPACE = {
  none: 'None',
  xsmall: 'Extra small',
  small: 'Small',
  medium: 'Medium',
  large: 'Large',
  xlarge: 'Extra large',
  xxlarge: 'Huge',
}

const COLORS: Record<string, string> = {
  background: 'Page colour',
  surface: 'Soft',
  accent: 'Accent',
  contrast: 'Dark',
}

/** What each choice is called here. A colour of one's own is shown as its code. */
export const CHOICE_LABELS: Record<DesignProperty, Record<string, string>> = {
  marginTop: SPACE,
  marginBottom: SPACE,
  paddingTop: SPACE,
  paddingBottom: SPACE,
  paddingStart: SPACE,
  paddingEnd: SPACE,
  textColor: COLORS,
  background: COLORS,
  borderColor: COLORS,
  fontFamily: { body: 'Body font', heading: 'Heading font', mono: 'Monospace' },
  fontSize: {
    xsmall: 'Extra small',
    small: 'Small',
    normal: 'Normal',
    large: 'Large',
    xlarge: 'Extra large',
    xxlarge: 'Headline',
    huge: 'Display',
  },
  fontWeight: {
    light: 'Light',
    normal: 'Normal',
    medium: 'Medium',
    semibold: 'Semi-bold',
    bold: 'Bold',
    black: 'Black',
  },
  lineHeight: { tight: 'Tight', normal: 'Normal', relaxed: 'Relaxed' },
  letterSpacing: { tight: 'Tight', normal: 'Normal', wide: 'Wide', wider: 'Wider' },
  textCase: {
    none: 'As typed',
    uppercase: 'CAPITALS',
    lowercase: 'lower case',
    capitalize: 'Title Case',
  },
  borderWidth: { none: 'None', thin: 'Thin', medium: 'Medium', thick: 'Thick' },
  borderStyle: { solid: 'Solid', dashed: 'Dashed', dotted: 'Dotted' },
  radius: {
    none: 'Square',
    small: 'Slightly rounded',
    medium: 'Rounded',
    large: 'Very rounded',
    full: 'Round',
  },
  shadow: { none: 'None', small: 'Small', medium: 'Medium', large: 'Large' },
  maxWidth: { narrow: 'Narrow', medium: 'Medium', wide: 'Wide', none: 'Full width' },
  place: { start: 'At the start', center: 'In the middle', end: 'At the end' },
  // Set by typing a length, a number or two colours, which the new editor offers; not by choosing.
  width: {},
  minHeight: {},
  opacity: {},
  gradient: {},
  cornerTopStart: {},
  cornerTopEnd: {},
  cornerBottomStart: {},
  cornerBottomEnd: {},
}

const GROUPS: { title: string; properties: DesignProperty[] }[] = [
  {
    title: 'Spacing',
    properties: [
      'marginTop',
      'marginBottom',
      'paddingTop',
      'paddingBottom',
      'paddingStart',
      'paddingEnd',
    ],
  },
  { title: 'Colours', properties: ['textColor', 'background'] },
  {
    title: 'Text',
    properties: ['fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing', 'textCase'],
  },
  {
    title: 'Border and corners',
    properties: ['borderWidth', 'borderStyle', 'borderColor', 'radius'],
  },
  { title: 'Shadow', properties: ['shadow'] },
  { title: 'Width', properties: ['maxWidth', 'place'] },
]

const TEXT: DesignProperty[] = [
  'textColor',
  'fontFamily',
  'fontSize',
  'fontWeight',
  'lineHeight',
  'letterSpacing',
  'textCase',
]
const WIDTH: DesignProperty[] = ['maxWidth', 'place']
const ALL = Object.keys(designProperties) as DesignProperty[]
const without = (...lists: DesignProperty[][]) =>
  ALL.filter((property) => !lists.some((list) => list.includes(property)))

/** What each kind of element can be styled with. */
export function stylableProperties(type: string): DesignProperty[] {
  switch (type) {
    case 'spacer':
    // A space is only room; its size is set under Content. A tab or an accordion item is styled
    // with the rest of its tabs or accordion.
    case 'tab':
    case 'accordionItem':
    // A synced section is styled where it's saved, so it looks the same everywhere.
    case 'savedSection':
    // A field is styled with the rest of its form.
    case 'formField':
      return []
    case 'horizontalRule':
      return ['marginTop', 'marginBottom', 'borderColor', ...WIDTH]
    case 'section':
      // A section has a background, and space above and below, of its own.
      return without(['background'], WIDTH)
    case 'column':
    case 'button':
      return without(WIDTH)
    case 'image':
    case 'gallery':
    case 'slider':
    case 'embed':
    case 'map':
    case 'html':
      return without(TEXT)
    default:
      return ALL
  }
}

/**
 * A design reduced to what this kind of element can show, as pasting a style onto it needs: a text
 * size pasted onto an image would sit there unseen, with no way to change it. Devices it's hidden on,
 * and how it comes into view, come with it. Undefined when nothing is left.
 */
export function designFor(type: string, design: Design | null): Design | undefined {
  if (!design) return undefined
  const allowed = new Set(stylableProperties(type))
  const next: Design = {}
  for (const level of designLevels) {
    const values = design[level]
    if (!values) continue
    const kept = Object.fromEntries(
      Object.entries(values).filter(([property]) => allowed.has(property as DesignProperty)),
    )
    if (Object.keys(kept).length > 0) next[level] = kept
  }
  if (design.hidden) next.hidden = [...design.hidden]
  if (design.animation) next.animation = design.animation
  return Object.keys(next).length > 0 ? next : undefined
}

/** The styles every one of these kinds of element can take. */
export function sharedProperties(types: readonly string[]): DesignProperty[] {
  return ALL.filter((property) =>
    types.every((type) => stylableProperties(type).includes(property)),
  )
}

const DEVICE_LABEL: Record<Device, string> = {
  desktop: 'Desktop',
  tablet: 'Tablet',
  phone: 'Phone',
}

const EXPLAINED: Record<Device, string> = {
  desktop:
    'Desktop styles are every device’s, unless a tablet or phone has its own. Preview a tablet or phone above to style it alone.',
  tablet:
    'Tablet styles apply to tablets and phones, over desktop’s. A style left as it is keeps desktop’s.',
  phone: 'Phone styles apply to phones alone, over the tablet’s and desktop’s.',
}

const choiceLabel = (property: DesignProperty, value: string | undefined) =>
  value === undefined ? undefined : (CHOICE_LABELS[property][value] ?? value)

const MIXED = '__mixed'
const CUSTOM = '__custom'

function DesignField({
  property,
  value,
  mixed,
  inherited,
  device,
  onChange,
}: {
  property: DesignProperty
  /** This device's own value, or undefined for none. */
  value: string | undefined
  mixed: boolean
  /** What shows without a value of this device's own. */
  inherited: string | undefined
  device: Device
  onChange: (value: string | undefined) => void
}) {
  const id = useId()
  const label = PROPERTY_LABELS[property]
  const isColor = designProperties[property] === COLOR
  const custom = value !== undefined && HEX_COLOR.test(value)
  const fallback =
    device === 'desktop'
      ? 'Theme’s own'
      : `As ${device === 'phone' ? 'tablet' : 'desktop'}: ${choiceLabel(property, inherited) ?? 'theme’s own'}`
  const choices = isColor ? colorTokens : (designProperties[property] as readonly string[])
  const selected = mixed ? MIXED : custom ? CUSTOM : (value ?? '')
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-xs font-medium">
        {label}
      </label>
      <div className="flex items-center gap-2">
        <select
          id={id}
          className={`select select-xs w-full ${value !== undefined && !mixed ? 'select-primary' : ''}`}
          value={selected}
          onChange={(event) => {
            const next = event.target.value
            if (next === MIXED) return
            if (next === CUSTOM) {
              onChange(inherited && HEX_COLOR.test(inherited) ? inherited : '#336699')
              return
            }
            onChange(next === '' ? undefined : next)
          }}
        >
          {mixed ? (
            <option value={MIXED} disabled>
              Mixed
            </option>
          ) : null}
          <option value="">{fallback}</option>
          {choices.map((choice) => (
            <option key={choice} value={choice}>
              {CHOICE_LABELS[property][choice] ?? choice}
            </option>
          ))}
          {isColor ? <option value={CUSTOM}>Your own colour…</option> : null}
        </select>
        {isColor && custom ? (
          <input
            type="color"
            aria-label={`${label}, your own`}
            className="h-7 w-10 shrink-0 cursor-pointer"
            value={value}
            onChange={(event) => onChange(event.target.value)}
          />
        ) : null}
      </div>
    </div>
  )
}

/** The colour a value comes to, as `#rrggbb`, when it's known. */
function hexOf(value: string | undefined, palette: Record<string, string>): string | undefined {
  if (value === undefined) return undefined
  return HEX_COLOR.test(value) ? value : palette[value]
}

/** Says so when text and its background are too close to read, as WCAG measures it. */
function ContrastNote({ node }: { node: AstNode }) {
  const { device, palette } = useBuilder()
  const values = resolveDesign(designOf(node.attrs), device)
  const text = hexOf(values.textColor, palette)
  const background = hexOf(values.background, palette)
  if (!text || !background) return null
  const ratio = contrastRatio(text, background)
  // Large type can do with less; body text needs 4.5.
  const large = values.fontSize && ['xlarge', 'xxlarge', 'huge'].includes(values.fontSize)
  const needed = large ? 3 : 4.5
  if (ratio >= needed) return null
  return (
    <p className="text-xs text-warning-content bg-warning/20 rounded p-2" role="status">
      The text and its background contrast {ratio.toFixed(1)} to 1. Aim for at least {needed} to 1,
      so everyone can read it.
    </p>
  )
}

export function StylePanel({ nodes }: { nodes: readonly AstNode[] }) {
  const { device, change } = useBuilder()
  const properties = sharedProperties(nodes.map((node) => node.type))
  const designs = nodes.map((node) => designOf(node.attrs))
  const level = levelOf(device)
  const ids = nodes.map(idOf)

  const apply = (make: (design: unknown) => unknown, key: string) =>
    change(
      (doc) =>
        ids.reduce((current, id) => {
          const at = pathOf(current, id)
          if (!at) return current
          const node = nodeAt(current, at) as AstNode
          return setAttrs(current, at, { design: make(node.attrs?.['design']) })
        }, doc),
      `design:${ids.join(',')}:${key}`,
    )

  if (properties.length === 0) {
    return (
      <p className="text-xs opacity-70">
        {nodes.length > 1
          ? 'These elements have no style in common.'
          : 'A space has no styles of its own. Set its size under Content.'}
      </p>
    )
  }

  const hasOwn = designs.some((design) => design?.[level] !== undefined)

  return (
    <div className="flex flex-col gap-3">
      <div className="rounded bg-base-200 p-2 text-xs">
        <p className="font-semibold">Styles for {DEVICE_LABEL[device].toLowerCase()}s</p>
        <p className="opacity-70">{EXPLAINED[device]}</p>
        {hasOwn ? (
          <button
            type="button"
            className="btn btn-xs mt-2"
            onClick={() => apply((design) => withoutDevice(design, device), `clear:${device}`)}
          >
            Clear {DEVICE_LABEL[device].toLowerCase()} styles
          </button>
        ) : null}
      </div>
      {GROUPS.map((group) => {
        const shown = group.properties.filter((property) => properties.includes(property))
        if (shown.length === 0) return null
        return (
          <details key={group.title} open className="builder-style-group">
            <summary className="cursor-pointer text-xs font-semibold">{group.title}</summary>
            <div className="mt-2 grid grid-cols-2 gap-2">
              {shown.map((property) => {
                const own = designs.map((design) => design?.[level]?.[property])
                const mixed = own.some((value) => value !== own[0])
                const inherited = designs.map((design) => inheritedDesign(design, device)[property])
                return (
                  <DesignField
                    key={property}
                    property={property}
                    value={mixed ? undefined : own[0]}
                    mixed={mixed}
                    inherited={
                      inherited.every((value) => value === inherited[0]) ? inherited[0] : undefined
                    }
                    device={device}
                    onChange={(value) =>
                      apply(
                        (design) => withDesignValues(design, device, { [property]: value }),
                        `${device}:${property}`,
                      )
                    }
                  />
                )
              })}
            </div>
            {group.title === 'Colours' && nodes.length === 1 && nodes[0] ? (
              <div className="mt-2">
                <ContrastNote node={nodes[0]} />
              </div>
            ) : null}
          </details>
        )
      })}
    </div>
  )
}
