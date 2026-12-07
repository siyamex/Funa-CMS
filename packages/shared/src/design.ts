import { alignments, colorTokens, HEX_COLOR } from './layout'

/**
 * How one element looks, past what its kind of block offers: its spacing, colours, type, border,
 * corners, shadow and width, each for desktops and, where it differs, for tablets and phones, and
 * whether it shows on each. Stored as `attrs.design` on any block the page builder places.
 *
 * Like the layout settings, every style is a name from a short list, or a colour checked as `#rrggbb`,
 * never CSS. Themes decide what each name comes to, through `--of-*` tokens, so a page restyled by a
 * new theme stays in proportion. Anything not on a list is dropped, here and again by the renderer.
 */

/** The devices a page is designed for, widest first. Smaller ones inherit from wider ones. */
export const devices = ['desktop', 'tablet', 'phone'] as const
export type Device = (typeof devices)[number]

export const spaceSteps = [
  'none',
  'xsmall',
  'small',
  'medium',
  'large',
  'xlarge',
  'xxlarge',
] as const
export const fontSizes = [
  'xsmall',
  'small',
  'normal',
  'large',
  'xlarge',
  'xxlarge',
  'huge',
] as const
export const fontWeights = ['light', 'normal', 'medium', 'semibold', 'bold', 'black'] as const
export const lineHeights = ['tight', 'normal', 'relaxed'] as const
export const letterSpacings = ['tight', 'normal', 'wide', 'wider'] as const
export const textCases = ['none', 'uppercase', 'lowercase', 'capitalize'] as const
/** The theme's two fonts, and a monospaced one. */
export const fontFamilies = ['body', 'heading', 'mono'] as const
export const borderWidths = ['none', 'thin', 'medium', 'thick'] as const
export const borderStyles = ['solid', 'dashed', 'dotted'] as const
export const radii = ['none', 'small', 'medium', 'large', 'full'] as const
export const shadows = ['none', 'small', 'medium', 'large'] as const
/** The most an element may span, for keeping a paragraph to a readable measure. */
export const maxWidths = ['narrow', 'medium', 'wide', 'none'] as const

/**
 * How an element comes into view as the reader scrolls to it: fading in, rising a little as it does,
 * growing to its size, sliding in from the start or the end of the line (the left in English, the
 * right in Arabic), or tipping up into place. Never for readers who ask their device for less motion,
 * and never without the site's script, so nothing stays hidden.
 */
export const animations = ['fade', 'rise', 'zoom', 'slide-start', 'slide-end', 'flip'] as const
export type Animation = (typeof animations)[number]

/**
 * What an element does while the pointer is over it: lifting with a shadow, growing a little, glowing
 * in the accent colour, or brightening. Movement is left out for readers who ask for less motion.
 */
export const hoverEffects = ['lift', 'grow', 'glow', 'brighten'] as const
export type HoverEffect = (typeof hoverEffects)[number]

/** A colour: one of the theme's, which follows the theme when it changes, or `#rrggbb`. */
export const COLOR = 'color'
/** A length of one's own: a whole or one-decimal number with a unit, such as `24px` or `62.5%`. */
export const LENGTH = 'length'
/** How opaque, from 0 to 100 percent, as a whole number. */
export const OPACITY = 'opacity'
/** Two colours and an angle, written `135,#aabbcc,#112233`. */
export const GRADIENT = 'gradient'

/** A length: digits, at most one decimal, then px, rem, em, %, vw or vh. Or a plain zero. */
export const LENGTH_PATTERN = /^(?:0|\d{1,4}(?:\.\d)?(?:px|rem|em|%|vw|vh))$/
const OPACITY_PATTERN = /^(?:100|[1-9]?\d)$/
const GRADIENT_PATTERN = /^(?:360|3[0-5]\d|[12]?\d?\d),(#[0-9a-fA-F]{6}),(#[0-9a-fA-F]{6})$/

/** A gradient's angle in degrees and its two colours, or null when it isn't one. */
export function parseGradient(value: string): { angle: number; from: string; to: string } | null {
  const match = GRADIENT_PATTERN.exec(value)
  if (!match) return null
  return {
    angle: Number(value.split(',')[0]),
    from: (match[1] as string).toLowerCase(),
    to: (match[2] as string).toLowerCase(),
  }
}

/** Every style an element may have, with what it may be. */
export const designProperties = {
  marginTop: spaceSteps,
  marginBottom: spaceSteps,
  paddingTop: spaceSteps,
  paddingBottom: spaceSteps,
  paddingStart: spaceSteps,
  paddingEnd: spaceSteps,
  textColor: COLOR,
  background: COLOR,
  fontFamily: fontFamilies,
  fontSize: fontSizes,
  fontWeight: fontWeights,
  lineHeight: lineHeights,
  letterSpacing: letterSpacings,
  textCase: textCases,
  borderWidth: borderWidths,
  borderStyle: borderStyles,
  borderColor: COLOR,
  radius: radii,
  shadow: shadows,
  maxWidth: maxWidths,
  /** Where an element narrower than its space sits in it. */
  place: alignments,
  width: LENGTH,
  minHeight: LENGTH,
  opacity: OPACITY,
  gradient: GRADIENT,
  cornerTopStart: radii,
  cornerTopEnd: radii,
  cornerBottomStart: radii,
  cornerBottomEnd: radii,
} as const satisfies Record<
  string,
  readonly string[] | typeof COLOR | typeof LENGTH | typeof OPACITY | typeof GRADIENT
>

/**
 * The styles that take one of the theme's named steps or a length of one's own, such as `24px`. The
 * step follows the theme when it changes; the length stays as it is.
 */
export const acceptsLength: ReadonlySet<DesignProperty> = new Set<DesignProperty>([
  'marginTop',
  'marginBottom',
  'paddingTop',
  'paddingBottom',
  'paddingStart',
  'paddingEnd',
  'fontSize',
  'radius',
  'maxWidth',
  'cornerTopStart',
  'cornerTopEnd',
  'cornerBottomStart',
  'cornerBottomEnd',
])

/** What may change while the pointer is over an element. */
export const hoverProperties: readonly DesignProperty[] = [
  'textColor',
  'background',
  'gradient',
  'opacity',
  'shadow',
  'borderColor',
]

export type DesignProperty = keyof typeof designProperties
export const designPropertyNames = Object.keys(designProperties) as DesignProperty[]

export type DesignValues = Partial<Record<DesignProperty, string>>

/** Where a device's styles are kept: desktop's are the base every smaller device starts from. */
export const designLevels = ['base', 'tablet', 'phone'] as const
export type DesignLevel = (typeof designLevels)[number]
export const levelOf = (device: Device): DesignLevel => (device === 'desktop' ? 'base' : device)

export interface Design {
  base?: DesignValues
  tablet?: DesignValues
  phone?: DesignValues
  /** Devices it isn't shown on. */
  hidden?: Device[]
  /** How it comes into view, on every device. */
  animation?: Animation
  /** What it does under the pointer, on every device. */
  hover?: HoverEffect
  /** Styles of its own that apply while the pointer is over it: colours, opacity and shadow. */
  whenHovered?: DesignValues
}

/** Whether a value is one a property may take. */
export function isDesignValue(property: DesignProperty, value: unknown): value is string {
  if (typeof value !== 'string') return false
  const allowed = designProperties[property]
  if (allowed === COLOR) {
    return (colorTokens as readonly string[]).includes(value) || HEX_COLOR.test(value)
  }
  if (allowed === LENGTH) return LENGTH_PATTERN.test(value)
  if (allowed === OPACITY) return OPACITY_PATTERN.test(value)
  if (allowed === GRADIENT) return parseGradient(value) !== null
  if ((allowed as readonly string[]).includes(value)) return true
  return acceptsLength.has(property) && LENGTH_PATTERN.test(value)
}

/** A value as it's stored: colours and gradients in lower case, so the same choice is the same text. */
const normalized = (property: DesignProperty, value: string): string =>
  designProperties[property] === COLOR || designProperties[property] === GRADIENT
    ? value.toLowerCase()
    : value

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function cleanValues(raw: unknown): DesignValues | undefined {
  if (!isRecord(raw)) return undefined
  const values: DesignValues = {}
  for (const property of designPropertyNames) {
    const value = raw[property]
    if (isDesignValue(property, value)) values[property] = normalized(property, value)
  }
  return Object.keys(values).length > 0 ? values : undefined
}

/**
 * An element's design with everything not on a list dropped, and only one bad value lost for each bad
 * value: the rest of what the author chose still stands. Null when nothing is left.
 */
export function cleanDesign(raw: unknown): Design | null {
  if (!isRecord(raw)) return null
  const design: Design = {}
  for (const level of designLevels) {
    const values = cleanValues(raw[level])
    if (values) design[level] = values
  }
  if (Array.isArray(raw['hidden'])) {
    const hidden = devices.filter((device) => (raw['hidden'] as unknown[]).includes(device))
    if (hidden.length > 0) design.hidden = hidden
  }
  const animation = raw['animation']
  if (typeof animation === 'string' && (animations as readonly string[]).includes(animation)) {
    design.animation = animation as Animation
  }
  const hover = raw['hover']
  if (typeof hover === 'string' && (hoverEffects as readonly string[]).includes(hover)) {
    design.hover = hover as HoverEffect
  }
  const whenHovered = cleanValues(raw['whenHovered'])
  if (whenHovered) {
    const allowed: DesignValues = {}
    for (const property of hoverProperties) {
      const value = whenHovered[property]
      if (value !== undefined) allowed[property] = value
    }
    if (Object.keys(allowed).length > 0) design.whenHovered = allowed
  }
  return Object.keys(design).length > 0 ? design : null
}

/** A node's design, from its `attrs`, cleaned. */
export const designOf = (attrs: Record<string, unknown> | undefined): Design | null =>
  cleanDesign(attrs?.['design'])

/**
 * The styles that apply on a device: desktop's, then the tablet's over them, then the phone's, as a
 * phone is a narrower tablet.
 */
export function resolveDesign(design: Design | null | undefined, device: Device): DesignValues {
  if (!design) return {}
  const values: DesignValues = { ...design.base }
  if (device !== 'desktop') Object.assign(values, design.tablet)
  if (device === 'phone') Object.assign(values, design.phone)
  return values
}

/** What a device would show if it had no styles of its own: what it inherits. */
export function inheritedDesign(design: Design | null | undefined, device: Device): DesignValues {
  if (device === 'desktop' || !design) return {}
  return resolveDesign(design, device === 'phone' ? 'tablet' : 'desktop')
}

export const isHiddenOn = (design: Design | null | undefined, device: Device): boolean =>
  design?.hidden?.includes(device) ?? false

const orUndefined = (design: Design): Design | undefined =>
  Object.keys(design).length > 0 ? design : undefined

/**
 * A design with some of one device's styles changed. `undefined` takes a style away, so the device
 * goes back to what it inherits. Values not on a list are refused, leaving that style as it was.
 * Returns undefined when nothing is left, so the node can lose the setting altogether.
 */
export function withDesignValues(
  design: unknown,
  device: Device,
  changes: Partial<Record<DesignProperty, string | undefined>>,
): Design | undefined {
  const next: Design = { ...(cleanDesign(design) ?? {}) }
  const level = levelOf(device)
  const values: DesignValues = { ...next[level] }
  for (const [property, value] of Object.entries(changes) as [DesignProperty, unknown][]) {
    if (!(property in designProperties)) continue
    if (value === undefined || value === null) delete values[property]
    else if (isDesignValue(property, value)) values[property] = normalized(property, value)
  }
  if (Object.keys(values).length > 0) next[level] = values
  else delete next[level]
  return orUndefined(next)
}

/** A design with one device's own styles cleared, so it shows what it inherits again. */
export function withoutDevice(design: unknown, device: Device): Design | undefined {
  const next: Design = { ...(cleanDesign(design) ?? {}) }
  delete next[levelOf(device)]
  return orUndefined(next)
}

/** A design shown, or not, on a device. */
export function withHidden(design: unknown, device: Device, hidden: boolean): Design | undefined {
  const next: Design = { ...(cleanDesign(design) ?? {}) }
  const set = new Set(next.hidden ?? [])
  if (hidden) set.add(device)
  else set.delete(device)
  const list = devices.filter((each) => set.has(each))
  if (list.length > 0) next.hidden = list
  else delete next.hidden
  return orUndefined(next)
}

/** A design with an animation, or with none when it's undefined. */
export function withAnimation(
  design: unknown,
  animation: Animation | undefined,
): Design | undefined {
  const next: Design = { ...(cleanDesign(design) ?? {}) }
  if (animation !== undefined && (animations as readonly string[]).includes(animation)) {
    next.animation = animation
  } else delete next.animation
  return orUndefined(next)
}

/** A design with a hover effect, or with none when it's undefined. */
export function withHover(design: unknown, hover: HoverEffect | undefined): Design | undefined {
  const next: Design = { ...(cleanDesign(design) ?? {}) }
  if (hover !== undefined && (hoverEffects as readonly string[]).includes(hover)) {
    next.hover = hover
  } else delete next.hover
  return orUndefined(next)
}

/**
 * A design with some of its hover styles changed: what shows while the pointer is over the element.
 * `undefined` takes a style away. Only colours, opacity and shadow may change on hover.
 */
export function withHoverValues(
  design: unknown,
  changes: Partial<Record<DesignProperty, string | undefined>>,
): Design | undefined {
  const next: Design = { ...(cleanDesign(design) ?? {}) }
  const values: DesignValues = { ...next.whenHovered }
  for (const [property, value] of Object.entries(changes) as [DesignProperty, unknown][]) {
    if (!hoverProperties.includes(property)) continue
    if (value === undefined || value === null) delete values[property]
    else if (isDesignValue(property, value)) values[property] = normalized(property, value)
  }
  if (Object.keys(values).length > 0) next.whenHovered = values
  else delete next.whenHovered
  return orUndefined(next)
}
