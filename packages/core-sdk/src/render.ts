import {
  ANCHOR,
  type AstDoc,
  type AstMark,
  type AstNode,
  alignments,
  buttonSizes,
  buttonStyles,
  colorTokens,
  columnGaps,
  countdownOf,
  counterOf,
  type DesignProperty,
  type DesignValues,
  type Device,
  designLevels,
  designOf,
  designPropertyNames,
  embedPlayerUrl,
  embedProviders,
  FORM_ID_FIELD,
  FORM_TRAP_FIELD,
  type FormField,
  formDefinitionOf,
  formFileTypes,
  HEX_COLOR,
  DEFAULT_HTML_HEIGHT as HTML_HEIGHT,
  iconBoxOf,
  iconSizes,
  identifierSchema,
  isIconName,
  isPluginBlockType,
  isSafeUrl,
  LENGTH_PATTERN,
  MAX_ACCORDION_ITEMS,
  MAX_COLUMN_WIDTH,
  MAX_COLUMNS,
  MAX_COPYRIGHT_TEXT,
  MAX_GALLERY_COLUMNS,
  MAX_HTML_CODE,
  MAX_HTML_HEIGHT,
  MAX_ITEM_LABEL,
  MAX_LONG_ANSWER,
  MAX_OVERLAY,
  MAX_POST_LIST,
  MAX_POST_LIST_COLUMNS,
  MAX_RATING,
  MAX_SEARCH_LENGTH,
  MAX_SHORT_ANSWER,
  MAX_SLIDES,
  MAX_TABS,
  MIN_COLUMN_WIDTH,
  MIN_GALLERY_COLUMNS,
  MIN_HTML_HEIGHT,
  mapEmbedUrl,
  mapHeights,
  mapLinkUrl,
  mapPlaceOf,
  menuLayouts,
  noticeOf,
  parseGradient,
  postListLayouts,
  postListSources,
  progressOf,
  READING_WORDS_PER_MINUTE,
  ratingOf,
  readsBestOn,
  resolveDesign,
  type ShareNetwork,
  sectionHeights,
  sectionWidths,
  shareNetworks,
  sliderAspects,
  socialLabel,
  socialLinksOf,
  socialShapes,
  spacerSizes,
  spacings,
  stackPoints,
} from '@funa-cms/shared'
import { iconSvg, socialSvg } from './icons'
import {
  formatDate,
  imageSources,
  pagination,
  type ThemeImage,
  type ThemeListItem,
  type ThemeMenuItem,
  type ThemeTermLink,
} from './theme'

/**
 * What a site's header and footer show of the site itself. Given only when drawing those, each time a
 * page is: without it, the site's title, menus and copyright line draw nothing.
 */
export interface RenderSite {
  title: string
  tagline: string
  /** By menu name, with links worked out already. */
  menus: Record<string, ThemeMenuItem[]>
  /** The address being drawn, so its link in a menu says it's the current page. */
  path?: string | undefined
  /** For the copyright line. */
  year: number
  /** For dates, in the site's language and time zone. English and UTC when not given. */
  locale?: string | undefined
  timeZone?: string | undefined
}

/** A heading in a post, with the anchor the renderer gave it, for a table of contents. */
export interface PostHeading {
  level: number
  text: string
  id: string
}

/** The post a post template is drawing. */
export interface RenderPost {
  title: string
  path: string | null
  /** The post's whole address, for sharing. */
  url: string | null
  publishedAt: string | null
  updatedAt: string
  author: { name: string; path: string | null } | null
  featuredImage: ThemeImage | null
  excerpt: string | null
  /** Rendered and sanitised, with anchors on its headings. */
  contentHtml: string
  terms: ThemeTermLink[]
  headings: PostHeading[]
  readingMinutes: number
}

/** The list a list template is drawing: the home page's, a category's, an author's, a search's. */
export interface RenderListing {
  items: ThemeListItem[]
  page: number
  totalPages: number
  totalItems: number
  basePath: string
  title: string
  /** Above the title, such as the taxonomy's name. */
  kicker: string | null
  description: string | null
  /** What was searched for, on a search's page. */
  query: string | null
}

export interface RenderOptions {
  /**
   * Looks up an uploaded image by the `mediaId` an image node carries. When it has resized copies, the
   * image is written as a `<picture>`, so browsers fetch a size and format that suits them.
   */
  image?: (mediaId: string) => ThemeImage | undefined
  /**
   * For the page builder: the page as it looks on one device, with that device's styles applied
   * directly and nothing hidden. Without it, every device's styles are written, and the screen's width
   * picks between them, as a website needs.
   */
  device?: Device
  /** The site, for a header or footer's title, menus and copyright line. */
  site?: RenderSite
  /**
   * Looks up a saved section kept in sync, by the id a `savedSection` element names, for its sections
   * as they are now. Without it, or for one that's gone, the element draws nothing.
   */
  sections?: (id: string) => AstDoc | undefined
  /** The post a post template is drawing. */
  post?: RenderPost
  /** The list a list template is drawing. */
  listing?: RenderListing
  /** Lists of posts that elements ask for, by `postListKey` of their settings. */
  lists?: Record<string, ThemeListItem[]>
  /**
   * Gives headings anchors, for a table of contents to link to, and reports each, in order, to
   * `onHeading`. Saved sections' headings are left out: they belong to more than one page.
   */
  headingIds?: boolean
  onHeading?: (heading: PostHeading) => void
  /**
   * Draws a plugin's block, `<plugin>:<name>`, from its settings: its HTML, '' for nothing, or null for
   * a block no active plugin draws, which keeps only its text. The renderer puts the HTML in a box of
   * its own, with the block's design, so styles, animations and hiding work as on any element.
   */
  blocks?: (type: string, attrs: Record<string, unknown>) => string | null
  /**
   * For the visual editor's canvas: names each element drawn, by the id this returns for its node,
   * written as `data-eid` on the element's own tag so the editor can tell which is which under the
   * pointer. Only letters, digits, `-` and `_` are written. A website never sets it.
   */
  mark?: (node: AstNode) => string | undefined
}

/**
 * Turns a stored document into HTML. This is the only path from content to markup, so it is written
 * as an allowlist: nothing in the document becomes a tag or attribute unless this file names it. Every
 * piece of text and every attribute value is escaped, which means a document can't inject markup,
 * whatever a client or plugin managed to put in it.
 */
const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}

export const escapeHtml = (text: string): string =>
  text.replace(/[&<>"']/g, (character) => ESCAPES[character] ?? character)

type Attrs = Record<string, unknown> | undefined

const stringAttr = (attrs: Attrs, name: string): string | undefined => {
  const value = attrs?.[name]
  return typeof value === 'string' && value !== '' ? value : undefined
}

const intAttr = (attrs: Attrs, name: string, min: number, max: number): number | undefined => {
  const value = attrs?.[name]
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
    ? value
    : undefined
}

/** `undefined` drops the attribute. Names are always literals from this file. */
function attributes(pairs: Record<string, string | number | undefined>): string {
  let html = ''
  for (const [name, value] of Object.entries(pairs)) {
    if (value !== undefined) html += ` ${name}="${escapeHtml(String(value))}"`
  }
  return html
}

/** A value from a fixed list, or undefined. Lists are literals, so a value can name a class safely. */
const choiceAttr = <T extends string>(
  attrs: Attrs,
  name: string,
  choices: readonly T[],
): T | undefined => {
  const value = attrs?.[name]
  return typeof value === 'string' && (choices as readonly string[]).includes(value)
    ? (value as T)
    : undefined
}

const classes = (...names: (string | false | undefined)[]): string | undefined => {
  const list = names.filter((name): name is string => !!name)
  return list.length > 0 ? list.join(' ') : undefined
}

/** `of-align-center` for a centred paragraph or heading. Start is the default, so it isn't written. */
const alignClass = (attrs: Attrs) => {
  const align = choiceAttr(attrs, 'align', alignments)
  return align && align !== 'start' ? `of-align-${align}` : undefined
}

const directionOf = (attrs: Attrs): string | undefined => {
  const dir = attrs?.['dir']
  return dir === 'ltr' || dir === 'rtl' || dir === 'auto' ? dir : undefined
}

const safeUrl = (attrs: Attrs, name: string): string | undefined => {
  const url = stringAttr(attrs, name)
  return url !== undefined && isSafeUrl(url) ? url : undefined
}

/** Images may only load over http(s) or a relative path. `mailto:` and `tel:` are never images. */
const safeImageUrl = (attrs: Attrs): string | undefined => {
  const url = safeUrl(attrs, 'src')
  return url !== undefined && !/^\s*(?:mailto|tel):/i.test(url) ? url : undefined
}

const SIMPLE_MARKS: Record<string, string> = {
  bold: 'strong',
  italic: 'em',
  strike: 's',
  underline: 'u',
  code: 'code',
  subscript: 'sub',
  superscript: 'sup',
  highlight: 'mark',
}

function wrapInMark(html: string, mark: AstMark): string {
  const tag = SIMPLE_MARKS[mark.type]
  if (tag) return `<${tag}>${html}</${tag}>`
  if (mark.type === 'link') {
    const href = safeUrl(mark.attrs, 'href')
    // An unsafe link keeps its text and loses the link.
    if (href === undefined) return html
    const opensNewTab = mark.attrs?.['target'] === '_blank'
    return `<a${attributes({
      href,
      target: opensNewTab ? '_blank' : undefined,
      // `noopener` stops the opened page controlling this one through `window.opener`.
      rel: opensNewTab ? 'noopener noreferrer' : undefined,
      title: stringAttr(mark.attrs, 'title'),
    })}>${html}</a>`
  }
  return html
}

const SIMPLE_BLOCKS: Record<string, string> = {
  paragraph: 'p',
  blockquote: 'blockquote',
  bulletList: 'ul',
  listItem: 'li',
  tableRow: 'tr',
}

const LANGUAGE_PATTERN = /^[a-zA-Z0-9_+#.-]{1,32}$/

/** The simple blocks an author can style. List items and table rows go with their list or table. */
const DESIGNABLE = new Set(['paragraph', 'blockquote', 'bulletList'])

/** Where a node is, for the few that mean something different by place. */
interface Context extends RenderOptions {
  /** The anchors given so far, so no two headings share one. */
  anchors?: Map<string, number>
  inSection?: boolean
  /** Inside a saved section, which can't hold another: that could loop. */
  inSaved?: boolean
}

/** A post's id, as a `savedSection` element names it. */
const POST_ID = /^[0-9A-HJKMNP-TV-Z]{26}$/

/** A saved section kept in sync: whatever its sections are now. */
function savedSectionHtml(node: AstNode, options: Context): string {
  if (options.inSaved || options.inSection) return ''
  const ref = stringAttr(node.attrs, 'ref')
  const saved = ref && POST_ID.test(ref) ? options.sections?.(ref) : undefined
  if (!saved || !Array.isArray(saved.content)) return ''
  return saved.content.map((child) => renderNode(child, { ...options, inSaved: true })).join('')
}

/** The saved sections a document shows, kept in sync, by id, for a caller to look them up at once. */
export function savedSectionIds(document: AstDoc): string[] {
  const ids = new Set<string>()
  const visit = (node: AstNode) => {
    if (node.type === 'savedSection') {
      const ref = stringAttr(node.attrs, 'ref')
      if (ref && POST_ID.test(ref)) ids.add(ref)
    }
    for (const child of node.content ?? []) visit(child)
  }
  for (const node of document.content) visit(node)
  return [...ids]
}

/** Sections, and saved sections, are the outermost layer of a designed page. */
const isSectionLevel = (node: AstNode) => node.type === 'section' || node.type === 'savedSection'

const children = (node: AstNode, options: Context): string =>
  (node.content ?? []).map((child) => renderNode(child, options)).join('')

/**
 * `sizes="auto"` lets the browser use the image's laid-out width, which only a lazy image has; the
 * rest assume it spans the screen. The content's width is the theme's business, so this can't know it.
 */
const CONTENT_IMAGE_SIZES = 'auto, 100vw'

/** An image, as a `<picture>` with the upload's resized copies when it has them. */
function imageHtml(
  attrs: Attrs,
  options: Context,
  overrides: { src?: string | undefined; mediaId?: string | undefined; decorative?: boolean } = {},
): string {
  const src = overrides.src ?? safeImageUrl(attrs)
  if (src === undefined) return ''
  const mediaId = overrides.mediaId ?? stringAttr(attrs, 'mediaId')
  const upload = mediaId ? options.image?.(mediaId) : undefined
  const sources = upload ? imageSources(upload) : []
  const img = `<img${attributes({
    src,
    // Always present, because a missing alt makes screen readers read out the file name.
    alt: overrides.decorative ? '' : (stringAttr(attrs, 'alt') ?? ''),
    title: overrides.decorative ? undefined : stringAttr(attrs, 'title'),
    width: overrides.decorative
      ? (upload?.width ?? undefined)
      : (intAttr(attrs, 'width', 1, 100_000) ?? upload?.width ?? undefined),
    height: overrides.decorative
      ? (upload?.height ?? undefined)
      : (intAttr(attrs, 'height', 1, 100_000) ?? upload?.height ?? undefined),
    loading: 'lazy',
    decoding: 'async',
  })}>`
  if (sources.length === 0) return img
  const sourceTags = sources
    .map(
      (source) =>
        `<source${attributes({ type: source.type, srcset: source.srcset, sizes: CONTENT_IMAGE_SIZES })}>`,
    )
    .join('')
  return `<picture>${sourceTags}${img}</picture>`
}

/** A background: a colour from the theme's palette, or one of the author's own, with readable text. */
function backgroundOf(attrs: Attrs): { className?: string; hex?: string } {
  const token = choiceAttr(attrs, 'background', colorTokens)
  if (token) return { className: `of-bg-${token}` }
  const hex = stringAttr(attrs, 'background')
  if (hex && HEX_COLOR.test(hex)) {
    // Only ever `#` and six hex digits, checked above, so nothing else can reach the style.
    return { className: `of-bg-custom of-on-${readsBestOn(hex)}`, hex: hex.toLowerCase() }
  }
  return {}
}

// ---------------------------------------------------------------------------------------------------
// An element's own styles
// ---------------------------------------------------------------------------------------------------

/**
 * A named step as the theme's token, or a length of one's own as it is. A length is only ever one that
 * passed the same strict pattern when it was stored and again when it was read, so it holds nothing
 * but digits, a point and a unit.
 */
const token =
  (prefix: string, keep: Record<string, string> = {}) =>
  (value: string) =>
    keep[value] ?? (LENGTH_PATTERN.test(value) ? value : `var(--of-${prefix}-${value})`)

/** A length, as it is. */
const lengthValue = (value: string) => value

/** A gradient as CSS, from an angle and two `#rrggbb` colours that were checked when it was stored. */
function gradientValue(value: string): string {
  const gradient = parseGradient(value)
  return gradient
    ? `linear-gradient(${gradient.angle}deg, ${gradient.from}, ${gradient.to})`
    : 'none'
}

/** A colour from the theme's palette, by its variable, or `#rrggbb`, already checked. */
const colorValue = (value: string) => (value.startsWith('#') ? value : `var(--of-color-${value})`)

/**
 * Each style as CSS: the short name its class and custom property go by in blocks.css, and what each
 * choice comes to. Spacing, sizes, corners, shadows and widths are theme tokens, so a theme can tune
 * the scale; the rest are plain CSS keywords. Every value here is a literal or a checked colour.
 */
export const DESIGN_CSS: Record<
  DesignProperty,
  { code: string; value: (choice: string) => string }
> = {
  marginTop: { code: 'mt', value: token('space', { none: '0' }) },
  marginBottom: { code: 'mb', value: token('space', { none: '0' }) },
  paddingTop: { code: 'pt', value: token('space', { none: '0' }) },
  paddingBottom: { code: 'pb', value: token('space', { none: '0' }) },
  paddingStart: { code: 'ps', value: token('space', { none: '0' }) },
  paddingEnd: { code: 'pe', value: token('space', { none: '0' }) },
  textColor: { code: 'tc', value: colorValue },
  background: { code: 'bg', value: colorValue },
  fontFamily: { code: 'ff', value: token('font') },
  fontSize: { code: 'fs', value: token('text') },
  fontWeight: {
    code: 'fw',
    value: (choice) =>
      ({ light: '300', normal: '400', medium: '500', semibold: '600', bold: '700', black: '900' })[
        choice
      ] ?? '400',
  },
  lineHeight: {
    code: 'lh',
    value: (choice) => ({ tight: '1.15', normal: '1.5', relaxed: '1.8' })[choice] ?? '1.5',
  },
  letterSpacing: {
    code: 'ls',
    value: (choice) =>
      ({ tight: '-0.02em', normal: '0', wide: '0.05em', wider: '0.12em' })[choice] ?? '0',
  },
  textCase: { code: 'tt', value: (choice) => choice },
  borderWidth: {
    code: 'bw',
    value: (choice) => ({ none: '0', thin: '1px', medium: '2px', thick: '4px' })[choice] ?? '0',
  },
  borderStyle: { code: 'bs', value: (choice) => choice },
  borderColor: { code: 'bc', value: colorValue },
  radius: { code: 'br', value: token('radius', { none: '0', full: '9999px' }) },
  shadow: { code: 'sh', value: token('shadow', { none: 'none' }) },
  maxWidth: { code: 'mw', value: token('measure', { none: 'none' }) },
  place: {
    code: 'pl',
    value: (choice) => ({ start: '0 auto', center: 'auto', end: 'auto 0' })[choice] ?? '0 auto',
  },
  width: { code: 'wd', value: lengthValue },
  minHeight: { code: 'mh', value: lengthValue },
  opacity: { code: 'op', value: (choice) => String(Number(choice) / 100) },
  gradient: { code: 'gr', value: gradientValue },
  cornerTopStart: { code: 'c1', value: token('radius', { none: '0', full: '9999px' }) },
  cornerTopEnd: { code: 'c2', value: token('radius', { none: '0', full: '9999px' }) },
  cornerBottomEnd: { code: 'c3', value: token('radius', { none: '0', full: '9999px' }) },
  cornerBottomStart: { code: 'c4', value: token('radius', { none: '0', full: '9999px' }) },
}

/** Text that reads on a background chosen without a text colour: the palette's pair, or by contrast. */
const textOn = (background: string) =>
  background.startsWith('#')
    ? readsBestOn(background) === 'light'
      ? '#ffffff'
      : '#111111'
    : `var(--of-color-on-${background})`

/** The suffix each device's classes and properties carry: none for desktop, which the rest start from. */
const LEVEL_SUFFIX = { base: '', tablet: '-t', phone: '-p' } as const

function addValues(
  values: DesignValues,
  suffix: string,
  classNames: string[],
  style: Record<string, string>,
) {
  for (const property of designPropertyNames) {
    const choice = values[property]
    if (choice === undefined) continue
    const { code, value } = DESIGN_CSS[property]
    classNames.push(`of-d-${code}${suffix}`)
    style[`--of-d-${code}${suffix}`] = value(choice)
    if (property === 'background') style[`--of-d-on${suffix}`] = textOn(choice)
  }
}

export interface DesignPresentation {
  classNames: string[]
  style: Record<string, string>
}

/**
 * An element's own styles, as classes and custom properties for blocks.css to apply. For a website,
 * each device's styles, which blocks.css picks between by the screen's width, and the devices it's
 * hidden on. For one device, as the page builder shows it, just what applies there.
 */
export function designPresentation(attrs: Attrs, device?: Device): DesignPresentation {
  const design = designOf(attrs)
  const classNames: string[] = []
  const style: Record<string, string> = {}
  if (!design) return { classNames, style }
  if (device) {
    addValues(resolveDesign(design, device), '', classNames, style)
    return { classNames, style }
  }
  for (const level of designLevels) {
    const values = design[level]
    if (values) addValues(values, LEVEL_SUFFIX[level], classNames, style)
  }
  if (design.whenHovered) {
    addValues(design.whenHovered, '-h', classNames, style)
    classNames.push('of-hv')
  }
  for (const hidden of design.hidden ?? []) classNames.push(`of-hide-${hidden}`)
  // Only on the site: the builder shows everything where it ends up.
  if (design.animation) classNames.push('of-anim', `of-anim--${design.animation}`)
  if (design.hover) classNames.push(`of-hover--${design.hover}`)
  return { classNames, style }
}

/** A block's own class and style, with its design added. */
function withDesign(
  attrs: Attrs,
  options: Context,
  own: { className?: string | undefined; style?: Record<string, string> } = {},
): { class: string | undefined; style: string | undefined } {
  const look = designPresentation(attrs, options.device)
  return {
    class: classes(own.className, ...look.classNames),
    style: styleText({ ...own.style, ...look.style }),
  }
}

/**
 * How a layout block looks, as data: its classes, CSS custom properties and other attributes. The
 * renderer writes these as HTML, and the page builder's canvas applies the same, so what the author
 * sees while building is what visitors get. Every value comes from a fixed list or a checked pattern.
 */
export interface Presentation {
  className: string
  /** CSS custom properties, such as `--of-bg`, with values already checked. */
  style: Record<string, string>
  id?: string
  dir?: string
}

export interface SectionPresentation extends Presentation {
  /** A background image, when the section has a safe one, with its upload's id for its copies. */
  background: { src: string; mediaId: string | undefined } | null
}

/** Adds an element's design to a block's own look. */
function addDesign<T extends Presentation>(look: T, attrs: Attrs, device: Device | undefined): T {
  const design = designPresentation(attrs, device)
  if (design.classNames.length === 0) return look
  return {
    ...look,
    className: [look.className, ...design.classNames].join(' '),
    style: { ...look.style, ...design.style },
  }
}

export function sectionPresentation(attrs: Attrs, device?: Device): SectionPresentation {
  const width = choiceAttr(attrs, 'width', sectionWidths) ?? 'contained'
  const padding = choiceAttr(attrs, 'padding', spacings) ?? 'medium'
  const height = choiceAttr(attrs, 'minHeight', sectionHeights)
  const align = choiceAttr(attrs, 'align', alignments)
  const anchor = stringAttr(attrs, 'anchor')
  const backgroundSrc = safeImageUrl({ src: attrs?.['backgroundSrc'] })
  const overlay = intAttr(attrs, 'overlay', 0, MAX_OVERLAY)
  const background = backgroundSrc ? {} : backgroundOf(attrs)
  const style: Record<string, string> = {}
  if (background.hex) style['--of-bg'] = background.hex
  if (backgroundSrc && overlay !== undefined) style['--of-overlay'] = String(overlay / 100)
  const dir = directionOf(attrs)
  return addDesign(
    {
      className: classes(
        'of-section',
        `of-section--${width}`,
        `of-pad-${padding}`,
        height && height !== 'auto' && `of-height-${height}`,
        align && align !== 'start' && `of-align-${align}`,
        backgroundSrc ? 'of-section--image of-on-light' : background.className,
      ) as string,
      style,
      ...(anchor && ANCHOR.test(anchor) ? { id: anchor } : {}),
      ...(dir ? { dir } : {}),
      background: backgroundSrc
        ? { src: backgroundSrc, mediaId: stringAttr(attrs, 'backgroundMediaId') }
        : null,
    },
    attrs,
    device,
  )
}

export function columnsPresentation(attrs: Attrs, device?: Device): Presentation {
  const gap = choiceAttr(attrs, 'gap', columnGaps) ?? 'medium'
  const stack = choiceAttr(attrs, 'stackOn', stackPoints) ?? 'phone'
  const valign = choiceAttr(attrs, 'verticalAlign', alignments)
  return addDesign(
    {
      className: classes(
        'of-columns',
        `of-gap-${gap}`,
        `of-stack-${stack}`,
        valign && valign !== 'start' && `of-valign-${valign}`,
      ) as string,
      style: {},
    },
    attrs,
    device,
  )
}

/** A column: an equal share of the row, or one of its own. */
export function columnPresentation(attrs: Attrs, device?: Device): Presentation {
  const width = intAttr(attrs, 'width', MIN_COLUMN_WIDTH, MAX_COLUMN_WIDTH)
  return addDesign(
    {
      // A class of its own for a column with a share, since a style attribute may now be a design's.
      className: width !== undefined ? 'of-column of-column--sized' : 'of-column',
      style: width !== undefined ? { '--of-col': `${width}%` } : {},
    },
    attrs,
    device,
  )
}

export function buttonsPresentation(attrs: Attrs, device?: Device): Presentation {
  const align = choiceAttr(attrs, 'align', alignments)
  return addDesign(
    {
      className: classes('of-buttons', align && align !== 'start' && `of-align-${align}`) as string,
      style: {},
    },
    attrs,
    device,
  )
}

export function galleryPresentation(attrs: Attrs, device?: Device): Presentation {
  const count = intAttr(attrs, 'columns', MIN_GALLERY_COLUMNS, MAX_GALLERY_COLUMNS) ?? 3
  const gap = choiceAttr(attrs, 'gap', columnGaps) ?? 'medium'
  return addDesign(
    { className: `of-gallery of-gap-${gap}`, style: { '--of-gallery-columns': String(count) } },
    attrs,
    device,
  )
}

const styleText = (style: Record<string, string>) => {
  const entries = Object.entries(style)
  return entries.length > 0
    ? entries.map(([name, value]) => `${name}:${value}`).join(';')
    : undefined
}

function sectionHtml(node: AstNode, options: Context): string {
  // A section within a section is just its content: sections are the page's outermost layer.
  if (options.inSection) return children(node, options)
  const look = sectionPresentation(node.attrs, options.device)
  const media = look.background
    ? `<div class="of-section__media" aria-hidden="true">${imageHtml(undefined, options, {
        src: look.background.src,
        mediaId: look.background.mediaId,
        decorative: true,
      })}</div>`
    : ''
  return `<section${attributes({
    id: look.id,
    class: look.className,
    style: styleText(look.style),
    dir: look.dir,
  })}>${media}<div class="of-section__inner">${children(node, { ...options, inSection: true })}</div></section>`
}

/** A column's markup. A width of its own, as a share of the row, or an equal share. */
function columnHtml(node: AstNode, options: Context): string {
  const look = columnPresentation(node.attrs, options.device)
  return `<div${attributes({ class: look.className, style: styleText(look.style) })}>${children(node, options)}</div>`
}

function columnsHtml(node: AstNode, options: Context): string {
  // Anything that isn't a column becomes one, so stray content keeps its place in the row.
  const columns = (node.content ?? [])
    .slice(0, MAX_COLUMNS)
    .map((child) =>
      child.type === 'column'
        ? marked(child, columnHtml(child, options), options)
        : `<div class="of-column">${renderNode(child, options)}</div>`,
    )
  if (columns.length === 0) return ''
  const look = columnsPresentation(node.attrs, options.device)
  return `<div${attributes({ class: look.className, style: styleText(look.style) })}>${columns.join('')}</div>`
}

function buttonHtml(node: AstNode, options: Context): string {
  const { attrs } = node
  const label = stringAttr(attrs, 'label')?.trim()
  if (!label) return ''
  const style = choiceAttr(attrs, 'style', buttonStyles) ?? 'primary'
  const size = choiceAttr(attrs, 'size', buttonSizes) ?? 'medium'
  const href = safeUrl(attrs, 'href')
  const look = withDesign(attrs, options, {
    className: `of-button of-button--${style} of-button--${size}`,
  })
  // A button not yet given a link still shows, so the page looks as designed.
  if (href === undefined) {
    return `<span${attributes({ class: look.class, style: look.style })}>${escapeHtml(label)}</span>`
  }
  const opensNewTab = attrs?.['newTab'] === true
  return `<a${attributes({
    class: look.class,
    style: look.style,
    href,
    target: opensNewTab ? '_blank' : undefined,
    rel: opensNewTab ? 'noopener noreferrer' : undefined,
  })}>${escapeHtml(label)}</a>`
}

function buttonsHtml(node: AstNode, options: Context): string {
  const buttons = (node.content ?? [])
    .filter((child) => child.type === 'button')
    .map((button) => marked(button, buttonHtml(button, options), options))
    .filter(Boolean)
  if (buttons.length === 0) return ''
  const look = buttonsPresentation(node.attrs, options.device)
  return `<div${attributes({ class: look.className, style: styleText(look.style) })}>${buttons.join('')}</div>`
}

function galleryHtml(node: AstNode, options: Context): string {
  // With a lightbox, each image links to itself at full size: a script shows it over the page, and
  // without one the link still opens the picture.
  const lightbox = node.attrs?.['lightbox'] === true
  const items = (node.content ?? [])
    .filter((child) => child.type === 'image')
    .map((image) => {
      const html = imageHtml(image.attrs, options)
      const full = safeImageUrl(image.attrs)
      if (!html || !full || !lightbox) return html
      return `<a${attributes({ class: 'of-gallery__open', href: full })}>${html}</a>`
    })
    .filter(Boolean)
    .map((image) => `<figure class="of-gallery__item">${image}</figure>`)
  if (items.length === 0) return ''
  const look = galleryPresentation(node.attrs, options.device)
  return `<div${attributes({
    class: look.className,
    style: styleText(look.style),
    'data-of-lightbox': lightbox ? '' : undefined,
  })}>${items.join('')}</div>`
}

/** A short label of plain text, as tabs, accordion items and sliders have, or the fallback. */
const itemLabel = (attrs: Attrs, fallback: string) =>
  stringAttr(attrs, 'label')?.trim().slice(0, MAX_ITEM_LABEL) || fallback

/**
 * Questions and answers, or any sections that open and close. Each is a `<details>`, so it works with
 * no script at all; with `single`, the site's script closes the others as one opens.
 */
function accordionHtml(node: AstNode, options: Context): string {
  const items = (node.content ?? [])
    .filter((child) => child.type === 'accordionItem')
    .slice(0, MAX_ACCORDION_ITEMS)
  if (items.length === 0) return ''
  const look = withDesign(node.attrs, options, { className: 'of-accordion' })
  const body = items
    .map((item) =>
      marked(
        item,
        `<details class="of-accordion__item"${item.attrs?.['open'] === true ? ' open' : ''}><summary class="of-accordion__summary">${escapeHtml(
          itemLabel(item.attrs, 'Details'),
        )}</summary><div class="of-accordion__body">${children(item, options)}</div></details>`,
        options,
      ),
    )
    .join('')
  return `<div${attributes({
    class: look.class,
    style: look.style,
    'data-of-single': node.attrs?.['single'] === true ? '' : undefined,
  })}>${body}</div>`
}

/**
 * Tabs, written as a heading and its content for each: readable as they are, and what a screen reader
 * or search engine gets. The site's script turns them into tabs, with the headings as the tab names.
 */
function tabsHtml(node: AstNode, options: Context): string {
  const tabs = (node.content ?? []).filter((child) => child.type === 'tab').slice(0, MAX_TABS)
  if (tabs.length === 0) return ''
  const level = intAttr(node.attrs, 'headingLevel', 2, 4) ?? 3
  const look = withDesign(node.attrs, options, { className: 'of-tabs' })
  const panels = tabs
    .map((tab, index) =>
      marked(
        tab,
        `<div class="of-tabs__panel"><h${level} class="of-tabs__label">${escapeHtml(
          itemLabel(tab.attrs, `Tab ${index + 1}`),
        )}</h${level}>${children(tab, options)}</div>`,
        options,
      ),
    )
    .join('')
  return `<div${attributes({ class: look.class, style: look.style, 'data-of-tabs': '' })}>${panels}</div>`
}

/**
 * Images one at a time, side by side in a row that scrolls and snaps to each. Swiping and scrolling
 * work without a script; the site's script adds buttons and says which slide is showing.
 */
function sliderHtml(node: AstNode, options: Context): string {
  const slides = (node.content ?? [])
    .filter((child) => child.type === 'image')
    .slice(0, MAX_SLIDES)
    .map((image) => imageHtml(image.attrs, options))
    .filter(Boolean)
  if (slides.length === 0) return ''
  const aspect = choiceAttr(node.attrs, 'aspect', sliderAspects) ?? 'wide'
  const look = withDesign(node.attrs, options, { className: `of-slider of-slider--${aspect}` })
  const total = slides.length
  return `<div${attributes({
    class: look.class,
    style: look.style,
    'data-of-slider': '',
    role: 'region',
    'aria-roledescription': 'carousel',
    'aria-label': itemLabel(node.attrs, 'Slides'),
  })}><div class="of-slider__track" tabindex="0">${slides
    .map(
      (slide, index) =>
        `<figure class="of-slider__slide" role="group" aria-roledescription="slide" aria-label="${index + 1} of ${total}">${slide}</figure>`,
    )
    .join('')}</div></div>`
}

/** One of the renderer's own icons, named for screen readers when the author gave it a name. */
function iconHtml(node: AstNode, options: Context): string {
  const name = node.attrs?.['name']
  if (!isIconName(name)) return ''
  const size = choiceAttr(node.attrs, 'size', iconSizes) ?? 'medium'
  const label = stringAttr(node.attrs, 'label')?.trim().slice(0, MAX_ITEM_LABEL)
  const look = withDesign(node.attrs, options, {
    className: classes('of-icon', `of-icon--${size}`, alignClass(node.attrs)),
  })
  return `<div${attributes({
    class: look.class,
    style: look.style,
    role: label ? 'img' : undefined,
    'aria-label': label || undefined,
    'aria-hidden': label ? undefined : 'true',
  })}>${iconSvg(name)}</div>`
}

// ---------------------------------------------------------------------------------------------------
// Widgets: a counter, a progress bar, a notice, a star rating and an icon box
// ---------------------------------------------------------------------------------------------------

/**
 * A number with what goes before and after it, and a label. It's written as plain digits, which read
 * right in every language; the site's script counts up to it, grouped for the page's language, as it
 * comes into view.
 */
function counterHtml(node: AstNode, options: Context): string {
  const { value, prefix, suffix, label } = counterOf(node.attrs)
  const look = withDesign(node.attrs, options, {
    className: classes('of-counter', alignClass(node.attrs)),
  })
  const number = `${escapeHtml(prefix)}<span${attributes({
    class: 'of-counter__value',
    'data-of-count': value,
  })}>${value}</span>${escapeHtml(suffix)}`
  return `<div${attributes({ class: look.class, style: look.style })}><p class="of-counter__number">${number}</p>${
    label ? `<p class="of-counter__label">${escapeHtml(label)}</p>` : ''
  }</div>`
}

const COUNTDOWN_UNITS = ['day', 'hour', 'minute', 'second'] as const

/**
 * A countdown. A page may be kept and served again for a while, so what's written is the moment itself,
 * which the page's script turns into a running count; without the script it simply says when. The
 * builder shows the four boxes empty, to be placed and styled.
 */
function countdownHtml(node: AstNode, options: Context): string {
  const { until, label, done } = countdownOf(node.attrs)
  const look = withDesign(node.attrs, options, {
    className: classes('of-countdown', alignClass(node.attrs)),
  })
  const heading = label ? `<p class="of-countdown__label">${escapeHtml(label)}</p>` : ''
  let body: string
  if (options.device) {
    body = `<div class="of-countdown__units">${COUNTDOWN_UNITS.map(
      (unit) =>
        `<span class="of-countdown__unit"><span class="of-countdown__value">–</span><span class="of-countdown__name">${unit}s</span></span>`,
    ).join('')}</div>`
  } else if (until) {
    const when = new Intl.DateTimeFormat('en-GB', {
      dateStyle: 'long',
      timeStyle: 'short',
      timeZone: 'UTC',
    }).format(new Date(until))
    body = `<p class="of-countdown__date"><time${attributes({ datetime: until })}>${escapeHtml(when)} UTC</time></p>${
      done ? `<p class="of-countdown__done" hidden>${escapeHtml(done)}</p>` : ''
    }`
  } else {
    return ''
  }
  return `<div${attributes({
    class: look.class,
    style: look.style,
    'data-of-countdown': options.device ? undefined : (until ?? undefined),
  })}>${heading}${body}</div>`
}

/** A labelled bar, its share also given as a number for screen readers. */
function progressHtml(node: AstNode, options: Context): string {
  const { label, percent } = progressOf(node.attrs)
  const look = withDesign(node.attrs, options, { className: 'of-progress' })
  return `<div${attributes({ class: look.class, style: look.style })}><div class="of-progress__head"><span>${escapeHtml(label)}</span><span>${percent}%</span></div><div${attributes(
    {
      class: 'of-progress__track',
      role: 'progressbar',
      'aria-label': label || undefined,
      'aria-valuemin': 0,
      'aria-valuemax': 100,
      'aria-valuenow': percent,
    },
  )}><span${attributes({ class: 'of-progress__bar', style: `--of-progress:${percent}%` })}></span></div></div>`
}

const NOTICE_ICONS = { info: 'info', success: 'check', warning: 'alert', danger: 'x' } as const

/** A highlighted message. A warning or danger is announced as a note, never as an alert. */
function noticeHtml(node: AstNode, options: Context): string {
  const { tone, title, text } = noticeOf(node.attrs)
  if (!title && !text) return ''
  const look = withDesign(node.attrs, options, {
    className: classes('of-notice', `of-notice--${tone}`),
  })
  return `<aside${attributes({ class: look.class, style: look.style, role: 'note' })}><span class="of-notice__icon" aria-hidden="true">${iconSvg(NOTICE_ICONS[tone])}</span><div class="of-notice__body">${
    title ? `<p class="of-notice__title">${escapeHtml(title)}</p>` : ''
  }${text ? `<p class="of-notice__text">${escapeHtml(text)}</p>` : ''}</div></aside>`
}

const STAR =
  '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M12 2.5l2.94 6.08 6.56.84-4.82 4.6 1.2 6.6L12 17.4l-5.88 3.22 1.2-6.6-4.82-4.6 6.56-.84z"/></svg>'

/** Stars out of five: a faint row with a full one over it, cut to the score. */
function ratingHtml(node: AstNode, options: Context): string {
  const { value, label } = ratingOf(node.attrs)
  const look = withDesign(node.attrs, options, {
    className: classes('of-rating', alignClass(node.attrs)),
  })
  const stars = STAR.repeat(MAX_RATING)
  const said = `${value} out of ${MAX_RATING}`
  return `<div${attributes({ class: look.class, style: look.style })}><span${attributes({
    class: 'of-rating__stars',
    role: 'img',
    'aria-label': said,
  })}><span class="of-rating__empty">${stars}</span><span${attributes({
    class: 'of-rating__full',
    style: `--of-rating:${(value / MAX_RATING) * 100}%`,
  })}>${stars}</span></span>${label ? `<span class="of-rating__label">${escapeHtml(label)}</span>` : ''}</div>`
}

/** An icon, a title and a few words, and a link when it leads somewhere. */
function iconBoxHtml(node: AstNode, options: Context): string {
  const { icon, title, text, href, linkLabel, layout } = iconBoxOf(node.attrs)
  const look = withDesign(node.attrs, options, {
    className: classes('of-icon-box', `of-icon-box--${layout}`, alignClass(node.attrs)),
  })
  const link = href
    ? `<a${attributes({ class: 'of-icon-box__link', href })}>${escapeHtml(linkLabel)}</a>`
    : ''
  return `<div${attributes({ class: look.class, style: look.style })}><span class="of-icon-box__icon" aria-hidden="true">${iconSvg(icon)}</span><div class="of-icon-box__body">${
    title ? `<h3 class="of-icon-box__title">${escapeHtml(title)}</h3>` : ''
  }${text ? `<p class="of-icon-box__text">${escapeHtml(text)}</p>` : ''}${link}</div></div>`
}

/** Links to the site's other places, each shown by its mark and named for screen readers. */
function socialHtml(node: AstNode, options: Context): string {
  const links = socialLinksOf(node.attrs?.['links'])
  if (links.length === 0) return ''
  const size = choiceAttr(node.attrs, 'size', iconSizes) ?? 'medium'
  const shape = choiceAttr(node.attrs, 'shape', socialShapes) ?? 'plain'
  const look = withDesign(node.attrs, options, {
    className: classes(
      'of-social',
      `of-social--${size}`,
      `of-social--${shape}`,
      alignClass(node.attrs),
    ),
  })
  const items = links
    .map(
      ({ network, url }) =>
        `<li><a${attributes({
          class: 'of-social__link',
          href: url,
          'aria-label': socialLabel(network),
          title: socialLabel(network),
          // "me" lets places such as Mastodon confirm the profile is the site's own.
          rel: network === 'email' ? undefined : 'me noopener',
        })}>${socialSvg(network)}</a></li>`,
    )
    .join('')
  return `<ul${attributes({ class: look.class, style: look.style })}>${items}</ul>`
}

/** A map of a place from OpenStreetMap, which sets no cookies, with a link to the full map. */
function mapHtml(node: AstNode, options: Context): string {
  const place = mapPlaceOf(node.attrs)
  if (!place) return ''
  const height = choiceAttr(node.attrs, 'height', mapHeights) ?? 'medium'
  const title = stringAttr(node.attrs, 'title')?.trim().slice(0, MAX_ITEM_LABEL)
  const look = withDesign(node.attrs, options, { className: `of-map of-map--${height}` })
  return `<figure${attributes({ class: look.class, style: look.style })}><iframe${attributes({
    src: mapEmbedUrl(place),
    title: title ? `Map of ${title}` : 'Map',
    loading: 'lazy',
    referrerpolicy: 'no-referrer',
  })}></iframe><figcaption class="of-map__caption">${title ? `${escapeHtml(title)} · ` : ''}<a${attributes(
    { href: mapLinkUrl(place) },
  )}>View a larger map</a></figcaption></figure>`
}

/** A sound or recording, with the browser's own player, loading nothing until it's played. */
function audioHtml(node: AstNode, options: Context): string {
  const src = safeImageUrl(node.attrs)
  if (src === undefined) return ''
  const title = stringAttr(node.attrs, 'title')?.trim().slice(0, MAX_ITEM_LABEL)
  const look = withDesign(node.attrs, options, { className: 'of-audio' })
  return `<figure${attributes({ class: look.class, style: look.style })}>${
    title ? `<figcaption class="of-audio__title">${escapeHtml(title)}</figcaption>` : ''
  }<audio${attributes({ controls: '', preload: 'metadata', src, 'aria-label': title || undefined })}></audio></figure>`
}

/**
 * Code of the site's own, such as a widget from another service. It runs in a frame given only its own,
 * unique origin: it can run scripts, open links and send forms, but it can't read the page around it,
 * its cookies or what the reader has signed in to, and it can't change the page. The page builder shows
 * the code instead of running it.
 */
function htmlElementHtml(node: AstNode, options: Context): string {
  const code = stringAttr(node.attrs, 'code')
  if (!code || code.trim() === '' || code.length > MAX_HTML_CODE) return ''
  const height = intAttr(node.attrs, 'height', MIN_HTML_HEIGHT, MAX_HTML_HEIGHT) ?? HTML_HEIGHT
  const title = stringAttr(node.attrs, 'title')?.trim().slice(0, MAX_ITEM_LABEL)
  if (options.device) {
    const look = withDesign(node.attrs, options, { className: 'of-html of-html--code' })
    return `<div${attributes({ class: look.class, style: look.style })}><pre>${escapeHtml(code)}</pre></div>`
  }
  const look = withDesign(node.attrs, options, {
    className: 'of-html',
    style: { '--of-html-height': `${height}px` },
  })
  return `<div${attributes({ class: look.class, style: look.style })}><iframe${attributes({
    srcdoc: code,
    sandbox:
      'allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-top-navigation-by-user-activation',
    title: title || 'Embedded content',
    loading: 'lazy',
    referrerpolicy: 'strict-origin-when-cross-origin',
  })}></iframe></div>`
}

function embedHtml(node: AstNode, options: Context): string {
  const provider = choiceAttr(node.attrs, 'provider', embedProviders)
  const id = stringAttr(node.attrs, 'id')
  if (!provider || !id) return ''
  const src = embedPlayerUrl({ provider, id })
  if (!src) return ''
  const fallbackTitle = provider === 'youtube' ? 'YouTube video' : 'Vimeo video'
  const look = withDesign(node.attrs, options, { className: 'of-embed' })
  return `<div${attributes({ class: look.class, style: look.style })}><iframe${attributes({
    src,
    title: stringAttr(node.attrs, 'title') ?? fallbackTitle,
    loading: 'lazy',
    allow: 'accelerometer; encrypted-media; gyroscope; picture-in-picture; fullscreen',
    allowfullscreen: '',
    referrerpolicy: 'strict-origin-when-cross-origin',
  })}></iframe></div>`
}

function siteTitleHtml(node: AstNode, options: Context): string {
  const site = options.site
  if (!site) return ''
  const tagline = node.attrs?.['tagline'] === true && site.tagline.trim() !== '' ? site.tagline : ''
  const look = withDesign(node.attrs, options, {
    className: classes('of-site-title', alignClass(node.attrs)),
  })
  return `<div${attributes({ class: look.class, style: look.style })}><a class="of-site-title__name" href="/" rel="home">${escapeHtml(site.title)}</a>${
    tagline ? `<p class="of-site-title__tagline">${escapeHtml(tagline)}</p>` : ''
  }</div>`
}

/** Menus nest at most this deep in settings; the bound here keeps bad data from going deeper. */
const MAX_MENU_DEPTH = 8

/** A menu's items as `<li>`s, children nested in lists of their own. */
function menuItemsHtml(
  items: readonly ThemeMenuItem[],
  path: string | undefined,
  depth: number,
): string {
  if (depth >= MAX_MENU_DEPTH || !Array.isArray(items)) return ''
  let html = ''
  for (const item of items) {
    const href = typeof item.href === 'string' && isSafeUrl(item.href) ? item.href : undefined
    const label = typeof item.label === 'string' ? item.label : ''
    const nested = menuItemsHtml(item.children, path, depth + 1)
    if (!href || !label) {
      // An item that can't be a link gives its place to its children, as the server does.
      html += nested
      continue
    }
    const newTab = item.openInNewTab === true
    html += `<li><a${attributes({
      href,
      'aria-current': path !== undefined && href === path ? 'page' : undefined,
      target: newTab ? '_blank' : undefined,
      rel: newTab ? 'noopener noreferrer' : undefined,
    })}>${escapeHtml(label)}</a>${nested ? `<ul class="of-menu__sub">${nested}</ul>` : ''}</li>`
  }
  return html
}

/** What a screen reader announces a menu as, when the author didn't name it. */
const menuLabel = (name: string) =>
  name === 'primary'
    ? 'Main'
    : `${name.charAt(0).toUpperCase()}${name.slice(1).replaceAll(/[-_]/g, ' ')}`

function siteMenuHtml(node: AstNode, options: Context): string {
  const site = options.site
  if (!site) return ''
  const { attrs } = node
  const requested = stringAttr(attrs, 'menu')
  const name = requested && identifierSchema.safeParse(requested).success ? requested : 'primary'
  const layout = choiceAttr(attrs, 'layout', menuLayouts) ?? 'row'
  const label = stringAttr(attrs, 'label')?.trim().slice(0, 100) || menuLabel(name)
  const items = Object.hasOwn(site.menus, name) ? (site.menus[name] ?? []) : []
  const entries = menuItemsHtml(items, site.path, 0)
  const list = entries ? `<ul>${entries}</ul>` : ''
  const look = withDesign(attrs, options, {
    className: classes(
      'of-menu',
      `of-menu--${layout}`,
      alignClass(attrs),
      !list && 'of-menu--empty',
    ),
  })
  if (!list) {
    // On the site an empty menu is nothing; in the builder it says what it's waiting for.
    if (!options.device) return ''
    return `<nav${attributes({ class: look.class, style: look.style, 'aria-label': label })}><span>The “${escapeHtml(name)}” menu has no links yet. Add them under Settings, Menus.</span></nav>`
  }
  return `<nav${attributes({ class: look.class, style: look.style, 'aria-label': label })}>${list}</nav>`
}

function copyrightHtml(node: AstNode, options: Context): string {
  const site = options.site
  if (!site) return ''
  const own = stringAttr(node.attrs, 'text')?.trim().slice(0, MAX_COPYRIGHT_TEXT) ?? ''
  const look = withDesign(node.attrs, options, {
    className: classes('of-copyright', alignClass(node.attrs)),
  })
  const text = `© ${site.year} ${site.title}${own ? ` ${own}` : ''}`
  return `<p${attributes({ class: look.class, style: look.style })}>${escapeHtml(text)}</p>`
}

const textOf = (node: AstNode): string =>
  node.type === 'text' ? (node.text ?? '') : (node.content ?? []).map(textOf).join('')

/** A heading's anchor, from its words, made unique on the page, and reported for a table of contents. */
function anchorFor(node: AstNode, level: number, options: Context): string | undefined {
  const anchors = options.anchors
  if (!anchors) return undefined
  const text = textOf(node).trim()
  const base =
    text
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60)
      .replace(/-+$/, '') || 'section'
  const seen = anchors.get(base) ?? 0
  anchors.set(base, seen + 1)
  const id = seen === 0 ? base : `${base}-${seen + 1}`
  if (seen > 0) anchors.set(id, 1)
  options.onHeading?.({ level, text, id })
  return id
}

/** About how long a post takes to read, in whole minutes, from its words. One at least. */
const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
}

/**
 * The words of rendered HTML as plain text, for searching: tags and their attributes go, so a search
 * never matches a class name or an address, characters written as entities come back, and runs of
 * space become one. A tag ends a word, so `<p>one</p><p>two</p>` is `one two`.
 */
export function searchTextOf(html: string): string {
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (entity, name: string) => {
      const lower = name.toLowerCase()
      if (lower.startsWith('#')) {
        const code = lower.startsWith('#x')
          ? Number.parseInt(lower.slice(2), 16)
          : Number.parseInt(lower.slice(1), 10)
        return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
          ? String.fromCodePoint(code)
          : ' '
      }
      return NAMED_ENTITIES[lower] ?? entity
    })
    .replace(/\s+/g, ' ')
    .trim()
}

export function readingMinutesOf(html: string): number {
  const words = html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&[#a-z0-9]+;/gi, ' ')
    .split(/\s+/)
    .filter((word) => /[\p{L}\p{N}]/u.test(word)).length
  return Math.max(1, Math.ceil(words / READING_WORDS_PER_MINUTE))
}

/** A picture of an upload, with its resized copies, as an image element draws one. */
const themeImageHtml = (image: ThemeImage, options: Context) =>
  imageHtml(
    { src: image.url, alt: image.alt, mediaId: 'shown' },
    { ...options, image: (id) => (id === 'shown' ? image : undefined) },
  )

const dateOf = (iso: string, options: Context) =>
  formatDate(iso, options.site?.locale ?? 'en', options.site?.timeZone ?? 'UTC')

function postTitleHtml(node: AstNode, options: Context): string {
  const post = options.post
  if (!post) return ''
  const level = intAttr(node.attrs, 'level', 1, 3) ?? 1
  const look = withDesign(node.attrs, options, {
    className: classes('of-post-title', alignClass(node.attrs)),
  })
  return `<h${level}${attributes({ class: look.class, style: look.style })}>${escapeHtml(post.title || 'Untitled')}</h${level}>`
}

/** The date, author and reading time, as chosen, in one line. */
function postMetaHtml(node: AstNode, options: Context): string {
  const post = options.post
  if (!post) return ''
  const { attrs } = node
  const shows = (name: string, otherwise: boolean) =>
    typeof attrs?.[name] === 'boolean' ? attrs[name] === true : otherwise
  const parts: string[] = []
  if (shows('date', true) && post.publishedAt) {
    parts.push(
      `<time${attributes({ datetime: post.publishedAt })}>${escapeHtml(dateOf(post.publishedAt, options))}</time>`,
    )
  }
  if (shows('updated', false) && post.updatedAt !== post.publishedAt) {
    parts.push(
      `<span>Updated <time${attributes({ datetime: post.updatedAt })}>${escapeHtml(dateOf(post.updatedAt, options))}</time></span>`,
    )
  }
  if (shows('author', true) && post.author) {
    parts.push(
      `<a${attributes({ href: post.author.path ?? undefined, rel: 'author' })}>${escapeHtml(post.author.name)}</a>`,
    )
  }
  if (shows('readingTime', true)) {
    parts.push(`<span>${post.readingMinutes} min read</span>`)
  }
  if (parts.length === 0) return ''
  const look = withDesign(attrs, options, { className: classes('of-post-meta', alignClass(attrs)) })
  return `<p${attributes({ class: look.class, style: look.style })}>${parts.join('<span class="of-post-meta__sep" aria-hidden="true">·</span>')}</p>`
}

function postImageHtml(node: AstNode, options: Context): string {
  const image = options.post?.featuredImage
  if (!image) return ''
  const picture = themeImageHtml(image, options)
  if (!picture) return ''
  const look = withDesign(node.attrs, options, { className: 'of-post-image' })
  return `<figure${attributes({ class: look.class, style: look.style })}>${picture}</figure>`
}

/** The post's own content, rendered and sanitised by the server when it was saved. */
function postContentHtml(node: AstNode, options: Context): string {
  const post = options.post
  if (!post) return ''
  const look = withDesign(node.attrs, options, { className: 'of-post-content' })
  return `<div${attributes({ class: look.class, style: look.style })}>${post.contentHtml}</div>`
}

function postTermsHtml(node: AstNode, options: Context): string {
  const post = options.post
  if (!post) return ''
  const wanted = stringAttr(node.attrs, 'taxonomy') ?? 'all'
  const terms = post.terms.filter((term) => wanted === 'all' || term.taxonomy === wanted)
  if (terms.length === 0) return ''
  const look = withDesign(node.attrs, options, {
    className: classes('of-post-terms', alignClass(node.attrs)),
  })
  const links = terms
    .map(
      (term) =>
        `<a${attributes({ class: 'of-post-terms__term', href: term.path, rel: 'tag' })}>${escapeHtml(term.name)}</a>`,
    )
    .join('')
  return `<p${attributes({ class: look.class, style: look.style })}>${links}</p>`
}

/** Links to the post's headings, when it has two or more. */
function tableOfContentsHtml(node: AstNode, options: Context): string {
  const post = options.post
  if (!post) return ''
  const deepest = intAttr(node.attrs, 'depth', 2, 4) ?? 3
  const headings = post.headings.filter((heading) => heading.level >= 2 && heading.level <= deepest)
  if (headings.length < 2) return ''
  const title = stringAttr(node.attrs, 'title')?.trim().slice(0, MAX_ITEM_LABEL) || 'Contents'
  const look = withDesign(node.attrs, options, { className: 'of-toc' })
  const items = headings
    .map(
      (heading) =>
        `<li${attributes({ class: `of-toc__item of-toc__item--${heading.level}` })}><a${attributes({ href: `#${heading.id}` })}>${escapeHtml(heading.text)}</a></li>`,
    )
    .join('')
  return `<nav${attributes({ class: look.class, style: look.style, 'aria-label': title })}><p class="of-toc__title">${escapeHtml(title)}</p><ul>${items}</ul></nav>`
}

const SHARE_LABELS: Record<ShareNetwork, string> = {
  x: 'X',
  facebook: 'Facebook',
  linkedin: 'LinkedIn',
  bluesky: 'Bluesky',
  whatsapp: 'WhatsApp',
  email: 'email',
}

/** Each place's own address for sharing a page, with the page's address and title. */
function shareUrl(network: ShareNetwork, url: string, title: string): string {
  const u = encodeURIComponent(url)
  const both = encodeURIComponent(`${title} ${url}`)
  switch (network) {
    case 'x':
      return `https://x.com/intent/post?url=${u}&text=${encodeURIComponent(title)}`
    case 'facebook':
      return `https://www.facebook.com/sharer/sharer.php?u=${u}`
    case 'linkedin':
      return `https://www.linkedin.com/sharing/share-offsite/?url=${u}`
    case 'bluesky':
      return `https://bsky.app/intent/compose?text=${both}`
    case 'whatsapp':
      return `https://wa.me/?text=${both}`
    case 'email':
      return `mailto:?subject=${encodeURIComponent(title)}&body=${u}`
  }
}

function shareLinksHtml(node: AstNode, options: Context): string {
  const post = options.post
  if (!post?.url) return ''
  const chosen = node.attrs?.['networks']
  const networks = Array.isArray(chosen)
    ? shareNetworks.filter((network) => chosen.includes(network))
    : [...shareNetworks]
  if (networks.length === 0) return ''
  const shape = choiceAttr(node.attrs, 'shape', socialShapes) ?? 'plain'
  const size = choiceAttr(node.attrs, 'size', iconSizes) ?? 'small'
  const look = withDesign(node.attrs, options, {
    className: classes(
      'of-social',
      'of-share',
      `of-social--${size}`,
      `of-social--${shape}`,
      alignClass(node.attrs),
    ),
  })
  const items = networks
    .map((network) => {
      const label = `Share on ${SHARE_LABELS[network]}`
      return `<li><a${attributes({
        class: 'of-social__link',
        href: shareUrl(network, post.url as string, post.title),
        'aria-label': network === 'email' ? 'Share by email' : label,
        title: network === 'email' ? 'Share by email' : label,
        target: network === 'email' ? undefined : '_blank',
        rel: network === 'email' ? undefined : 'noopener noreferrer',
      })}>${socialSvg(network)}</a></li>`
    })
    .join('')
  return `<ul${attributes({ class: look.class, style: look.style, 'aria-label': 'Share' })}>${items}</ul>`
}

function archiveTitleHtml(node: AstNode, options: Context): string {
  const listing = options.listing
  if (!listing) return ''
  const level = intAttr(node.attrs, 'level', 1, 3) ?? 1
  const look = withDesign(node.attrs, options, {
    className: classes('of-archive-title', alignClass(node.attrs)),
  })
  const later =
    listing.page > 1 ? `<span class="of-archive-title__page"> · Page ${listing.page}</span>` : ''
  return `<header${attributes({ class: look.class, style: look.style })}>${
    listing.kicker ? `<p class="of-archive-title__kicker">${escapeHtml(listing.kicker)}</p>` : ''
  }<h${level}>${escapeHtml(listing.title)}${later}</h${level}>${
    listing.description
      ? `<p class="of-archive-title__description">${escapeHtml(listing.description)}</p>`
      : ''
  }</header>`
}

function paginationHtml(node: AstNode, options: Context): string {
  const listing = options.listing
  if (!listing || listing.totalPages < 2) return ''
  const pages = pagination(listing)
  const look = withDesign(node.attrs, options, {
    className: classes('of-pagination', alignClass(node.attrs)),
  })
  const link = (href: string | null, label: string, rel: string) =>
    href
      ? `<a${attributes({ class: 'of-pagination__step', href, rel })}>${label}</a>`
      : `<span class="of-pagination__step" aria-disabled="true">${label}</span>`
  const items = pages.items
    .map((item) =>
      item.kind === 'gap'
        ? '<li><span class="of-pagination__gap">…</span></li>'
        : `<li><a${attributes({
            class: 'of-pagination__page',
            href: item.path,
            'aria-current': item.current ? 'page' : undefined,
          })}>${item.page}</a></li>`,
    )
    .join('')
  return `<nav${attributes({ class: look.class, style: look.style, 'aria-label': 'Pages' })}>${link(pages.previous, 'Newer', 'prev')}<ul>${items}</ul>${link(pages.next, 'Older', 'next')}</nav>`
}

/** Which list of posts an element shows, for the server to fetch it and the renderer to find it. */
export function postListKey(attrs: Record<string, unknown> | undefined): string {
  const source = choiceAttr(attrs, 'source', postListSources) ?? 'recent'
  const count = intAttr(attrs, 'count', 1, MAX_POST_LIST) ?? 3
  return source === 'listing' ? 'listing' : `${source}:${count}`
}

/** The post lists a document asks for, as their source and size, so they can be fetched at once. */
export function postListsOf(
  document: AstDoc,
): { key: string; source: 'recent' | 'related'; count: number }[] {
  const found = new Map<string, { key: string; source: 'recent' | 'related'; count: number }>()
  const visit = (node: AstNode) => {
    if (node.type === 'postList') {
      const key = postListKey(node.attrs)
      if (key !== 'listing') {
        const [source, count] = key.split(':') as ['recent' | 'related', string]
        found.set(key, { key, source, count: Number(count) })
      }
    }
    for (const child of node.content ?? []) visit(child)
  }
  for (const node of document.content) visit(node)
  return [...found.values()]
}

/** Posts as cards, in a grid or a list: a page's own list, the latest, or ones like this post. */
function postListHtml(node: AstNode, options: Context): string {
  const { attrs } = node
  const key = postListKey(attrs)
  const items = key === 'listing' ? options.listing?.items : options.lists?.[key]
  if (!items) return ''
  if (items.length === 0) {
    return key === 'listing'
      ? '<p class="of-posts__empty">Nothing has been published here yet.</p>'
      : ''
  }
  const layout = choiceAttr(attrs, 'layout', postListLayouts) ?? 'grid'
  const columns = intAttr(attrs, 'columns', 1, MAX_POST_LIST_COLUMNS) ?? 3
  const level = intAttr(attrs, 'headingLevel', 2, 4) ?? 3
  const shows = (name: string) => attrs?.[name] !== false
  const look = withDesign(attrs, options, {
    className: classes('of-posts', `of-posts--${layout}`),
  })
  const cards = items
    .map((item) => {
      const href = item.path ?? undefined
      const title = escapeHtml(item.title || 'Untitled')
      const image =
        shows('showImage') && item.featuredImage
          ? `<div class="of-post-card__image">${themeImageHtml(item.featuredImage, options)}</div>`
          : ''
      const date =
        shows('showDate') && item.publishedAt
          ? `<p class="of-post-card__meta"><time${attributes({ datetime: item.publishedAt })}>${escapeHtml(dateOf(item.publishedAt, options))}</time></p>`
          : ''
      const excerpt =
        shows('showExcerpt') && item.excerpt
          ? `<p class="of-post-card__excerpt">${escapeHtml(item.excerpt)}</p>`
          : ''
      return `<article class="of-post-card">${image}<h${level} class="of-post-card__title">${
        href ? `<a${attributes({ href })}>${title}</a>` : title
      }</h${level}>${date}${excerpt}</article>`
    })
    .join('')
  const style = layout === 'grid' ? `--of-posts-columns:${columns}` : undefined
  return `<div${attributes({
    class: look.class,
    style: [style, look.style].filter(Boolean).join(';') || undefined,
  })}>${cards}</div>`
}

/** A search box, sending readers to the site's search. */
function searchFormHtml(node: AstNode, options: Context): string {
  const label = stringAttr(node.attrs, 'label')?.trim().slice(0, 40) || 'Search'
  const placeholder = stringAttr(node.attrs, 'placeholder')?.trim().slice(0, MAX_ITEM_LABEL)
  const look = withDesign(node.attrs, options, { className: 'of-search' })
  return `<form${attributes({ class: look.class, style: look.style, role: 'search', action: '/search', method: 'get' })}><input${attributes(
    {
      class: 'of-search__input',
      type: 'search',
      name: 'q',
      'aria-label': 'Search the site',
      placeholder,
      maxlength: MAX_SEARCH_LENGTH,
      value: options.listing?.query ?? undefined,
    },
  )}><button class="of-search__button" type="submit">${escapeHtml(label)}</button></form>`
}

const FILE_ACCEPT = formFileTypes.join(',')
const AUTOCOMPLETE: Partial<Record<FormField['kind'], string>> = { email: 'email', phone: 'tel' }

/** One field of a form: its label, its control, a hint, and a place for a message about it. */
function formFieldHtml(field: FormField, prefix: string): string {
  const id = `${prefix}-${field.name}`
  const help = field.help
    ? `<p class="of-form__help" id="${id}-help">${escapeHtml(field.help)}</p>`
    : ''
  const error = `<p class="of-form__field-error" id="${id}-error" hidden></p>`
  const described = [field.help ? `${id}-help` : '', `${id}-error`].filter(Boolean).join(' ')
  const needed = field.required
    ? '<span class="of-form__required" aria-hidden="true"> *</span>'
    : ''
  const label = `${escapeHtml(field.label)}${needed}`
  const common = {
    id,
    name: field.name,
    required: field.required ? '' : undefined,
    'aria-describedby': described,
  }
  const wrap = (body: string, extra = '') =>
    `<div class="of-form__field of-form__field--${field.kind}${extra}">${body}${help}${error}</div>`

  switch (field.kind) {
    case 'textarea':
      return wrap(
        `<label class="of-form__label" for="${id}">${label}</label><textarea${attributes({
          ...common,
          rows: 5,
          maxlength: MAX_LONG_ANSWER,
          placeholder: field.placeholder || undefined,
        })}></textarea>`,
      )
    case 'select':
      return wrap(
        `<label class="of-form__label" for="${id}">${label}</label><select${attributes(common)}><option value="">Choose…</option>${field.options
          .map((option) => `<option${attributes({ value: option })}>${escapeHtml(option)}</option>`)
          .join('')}</select>`,
      )
    case 'radio':
    case 'checkboxes': {
      const type = field.kind === 'radio' ? 'radio' : 'checkbox'
      const choices = field.options
        .map(
          (option, index) =>
            `<label class="of-form__choice"><input${attributes({
              type,
              name: field.name,
              value: option,
              id: index === 0 ? id : undefined,
              // A set of checkboxes can't say "at least one" in HTML; the server does.
              required: field.required && type === 'radio' ? '' : undefined,
            })}> ${escapeHtml(option)}</label>`,
        )
        .join('')
      return `<fieldset${attributes({
        class: `of-form__field of-form__field--${field.kind} of-form__choices`,
        'aria-describedby': described,
      })}><legend class="of-form__label">${label}</legend>${choices}${help}${error}</fieldset>`
    }
    case 'checkbox':
      return wrap(
        `<label class="of-form__choice"><input${attributes({ ...common, type: 'checkbox', value: 'yes' })}> ${label}</label>`,
      )
    case 'file':
      return wrap(
        `<label class="of-form__label" for="${id}">${label}</label><input${attributes({
          ...common,
          type: 'file',
          accept: FILE_ACCEPT,
        })}>`,
      )
    default:
      return wrap(
        `<label class="of-form__label" for="${id}">${label}</label><input${attributes({
          ...common,
          type: field.kind === 'phone' ? 'tel' : field.kind,
          step: field.kind === 'number' ? 'any' : undefined,
          maxlength:
            field.kind === 'date' || field.kind === 'number' ? undefined : MAX_SHORT_ANSWER,
          placeholder: field.placeholder || undefined,
          autocomplete: AUTOCOMPLETE[field.kind],
        })}>`,
      )
  }
}

/**
 * A form, which posts to the site and works without a script: the server sends the reader back to the
 * page, at its "sent" note or its "something went wrong" one, which CSS shows when it's the target.
 * The site's script sends it in place instead, and shows a message by each answer that needs one.
 */
function formHtml(node: AstNode, options: Context): string {
  const form = formDefinitionOf(node)
  if (!form) return ''
  const id = `of-form-${form.id}`
  const look = withDesign(node.attrs, options, { className: 'of-form' })
  return `<form${attributes({
    class: look.class,
    style: look.style,
    id,
    method: 'post',
    action: '/api/forms/submit',
    enctype: 'multipart/form-data',
    'data-of-form': '',
  })}><input type="hidden" name="${FORM_ID_FIELD}" value="${form.id}"><div class="of-form__trap" aria-hidden="true"><label>Leave this empty <input type="text" name="${FORM_TRAP_FIELD}" tabindex="-1" autocomplete="off"></label></div>${form.fields
    .map((field) => formFieldHtml(field, id))
    .join(
      '',
    )}<p class="of-form__summary" role="alert" hidden></p><div class="of-form__actions"><button class="of-button of-button--primary of-button--medium" type="submit">${escapeHtml(form.submitLabel)}</button></div><p class="of-form__sent" id="${id}-sent" tabindex="-1" role="status">${escapeHtml(form.successMessage)}</p><p class="of-form__failed" id="${id}-failed" tabindex="-1" role="alert">Something in the form needs another look. Check each answer, then send it again.</p></form>`
}

const SAFE_MARK = /^[A-Za-z0-9_-]{1,64}$/
const FIRST_TAG = /^<([a-zA-Z][a-zA-Z0-9-]*)/

/** Names an element's own tag for the visual editor, when it asked for that. Otherwise as it was. */
function marked(node: AstNode, html: string, options: Context): string {
  if (!options.mark) return html
  const id = options.mark(node)
  const tag = id !== undefined && SAFE_MARK.test(id) ? FIRST_TAG.exec(html) : null
  return tag ? `<${tag[1]} data-eid="${id}"${html.slice(tag[0].length)}` : html
}

function renderNode(node: AstNode, options: Context): string {
  return marked(node, renderNodeBody(node, options), options)
}

function renderNodeBody(node: AstNode, options: Context): string {
  const { attrs } = node

  const simple = SIMPLE_BLOCKS[node.type]
  if (simple) {
    const className = node.type === 'paragraph' ? alignClass(attrs) : undefined
    // List items and table rows are parts of a block, styled with it, not on their own.
    const look = DESIGNABLE.has(node.type)
      ? withDesign(attrs, options, { className })
      : { class: className, style: undefined }
    return `<${simple}${attributes({ class: look.class, style: look.style, dir: directionOf(attrs) })}>${children(node, options)}</${simple}>`
  }

  switch (node.type) {
    case 'text':
      return (node.marks ?? []).reduce(wrapInMark, escapeHtml(node.text ?? ''))
    case 'heading': {
      const level = intAttr(attrs, 'level', 1, 6) ?? 2
      const look = withDesign(attrs, options, { className: alignClass(attrs) })
      const id = options.anchors && !options.inSaved ? anchorFor(node, level, options) : undefined
      return `<h${level}${attributes({ id, class: look.class, style: look.style, dir: directionOf(attrs) })}>${children(node, options)}</h${level}>`
    }
    case 'orderedList': {
      const start = intAttr(attrs, 'start', 0, Number.MAX_SAFE_INTEGER)
      const look = withDesign(attrs, options)
      return `<ol${attributes({
        class: look.class,
        style: look.style,
        start: start !== undefined && start !== 1 ? start : undefined,
        dir: directionOf(attrs),
      })}>${children(node, options)}</ol>`
    }
    case 'codeBlock': {
      const language = stringAttr(attrs, 'language')
      const safeLanguage = language && LANGUAGE_PATTERN.test(language) ? language : undefined
      // Code stays left-to-right even inside right-to-left articles.
      const look = withDesign(attrs, options)
      return `<pre${attributes({ class: look.class, style: look.style, dir: 'ltr' })}><code${attributes(
        {
          class: safeLanguage ? `language-${safeLanguage}` : undefined,
        },
      )}>${children(node, options)}</code></pre>`
    }
    case 'hardBreak':
      return '<br>'
    case 'horizontalRule': {
      const look = withDesign(attrs, options)
      return `<hr${attributes({ class: look.class, style: look.style })}>`
    }
    case 'image': {
      const image = imageHtml(attrs, options)
      if (!image || !designOf(attrs)) return image
      // In a box of its own, so corners, borders and shadows go round the picture, not the line.
      const look = withDesign(attrs, options, { className: 'of-image' })
      return `<div${attributes({ class: look.class, style: look.style })}>${image}</div>`
    }
    case 'section':
      return sectionHtml(node, options)
    case 'columns':
      return columnsHtml(node, options)
    case 'column':
      // Outside a row of columns, a column is simply its content.
      return children(node, options)
    case 'buttons':
      return buttonsHtml(node, options)
    case 'button': {
      const button = buttonHtml(node, options)
      return button ? `<div class="of-buttons">${button}</div>` : ''
    }
    case 'spacer': {
      const size = choiceAttr(attrs, 'size', spacerSizes) ?? 'medium'
      const look = withDesign(attrs, options, { className: `of-spacer of-spacer--${size}` })
      return `<div${attributes({ class: look.class, style: look.style, 'aria-hidden': 'true' })}></div>`
    }
    case 'gallery':
      return galleryHtml(node, options)
    case 'embed':
      return embedHtml(node, options)
    case 'html':
      return htmlElementHtml(node, options)
    case 'savedSection':
      return savedSectionHtml(node, options)
    case 'form':
      return formHtml(node, options)
    case 'formField': {
      // Only the builder draws a field on its own, to show it while it's set up.
      if (!options.device) return ''
      const form = formDefinitionOf({
        type: 'form',
        attrs: { formId: 'aaaaaaaaaaaaaaaa' },
        content: [node],
      })
      const field = form?.fields[0]
      return field ? formFieldHtml(field, 'of-field') : ''
    }
    case 'postTitle':
      return postTitleHtml(node, options)
    case 'postMeta':
      return postMetaHtml(node, options)
    case 'postImage':
      return postImageHtml(node, options)
    case 'postContent':
      return postContentHtml(node, options)
    case 'postTerms':
      return postTermsHtml(node, options)
    case 'tableOfContents':
      return tableOfContentsHtml(node, options)
    case 'shareLinks':
      return shareLinksHtml(node, options)
    case 'archiveTitle':
      return archiveTitleHtml(node, options)
    case 'pagination':
      return paginationHtml(node, options)
    case 'postList':
      return postListHtml(node, options)
    case 'searchForm':
      return searchFormHtml(node, options)
    case 'accordion':
      return accordionHtml(node, options)
    case 'tabs':
      return tabsHtml(node, options)
    case 'slider':
      return sliderHtml(node, options)
    case 'icon':
      return iconHtml(node, options)
    case 'socialLinks':
      return socialHtml(node, options)
    case 'counter':
      return counterHtml(node, options)
    case 'countdown':
      return countdownHtml(node, options)
    case 'progressBar':
      return progressHtml(node, options)
    case 'notice':
      return noticeHtml(node, options)
    case 'rating':
      return ratingHtml(node, options)
    case 'iconBox':
      return iconBoxHtml(node, options)
    case 'map':
      return mapHtml(node, options)
    case 'audio':
      return audioHtml(node, options)
    case 'accordionItem':
    case 'tab':
      // Away from their accordion or tabs, they're simply their content.
      return children(node, options)
    case 'siteTitle':
      return siteTitleHtml(node, options)
    case 'siteMenu':
      return siteMenuHtml(node, options)
    case 'copyright':
      return copyrightHtml(node, options)
    case 'table': {
      const look = withDesign(attrs, options)
      return `<table${attributes({ class: look.class, style: look.style })}><tbody>${children(node, options)}</tbody></table>`
    }
    case 'tableCell':
    case 'tableHeader': {
      const tag = node.type === 'tableHeader' ? 'th' : 'td'
      // A span of 1 is the default, so it isn't written out.
      return `<${tag}${attributes({
        colspan: intAttr(attrs, 'colspan', 2, 1000),
        rowspan: intAttr(attrs, 'rowspan', 2, 1000),
      })}>${children(node, options)}</${tag}>`
    }
    default: {
      if (options.blocks && isPluginBlockType(node.type)) {
        const inner = options.blocks(node.type, attrs ?? {})
        if (inner === '') return ''
        if (inner !== null) {
          const look = withDesign(attrs, options, {
            className: `of-block of-block--${node.type.replace(':', '--')}`,
          })
          return `<div${attributes({ class: look.class, style: look.style, 'data-block': node.type })}>${inner}</div>`
        }
      }
      // A node this renderer doesn't know, such as a disabled plugin's block. Its text is kept, and
      // none of its attributes can reach the page.
      return children(node, options)
    }
  }
}

/**
 * True for a page laid out in sections, as the page builder makes them. Themes give such pages the
 * whole width, since the sections decide their own.
 */
export const isDesigned = (document: AstDoc): boolean => document.content.some(isSectionLevel)

export function renderAst(document: AstDoc, given: RenderOptions = {}): string {
  // Ids on the page around the content that headings mustn't take.
  const options: Context = given.headingIds
    ? {
        ...given,
        anchors: new Map([
          ['content', 1],
          ['top', 1],
        ]),
      }
    : given
  if (!isDesigned(document)) {
    return document.content.map((node) => renderNode(node, options)).join('')
  }
  // On a designed page, anything between sections sits in a plain, readable-width band of its own.
  let html = ''
  let flow = ''
  const closeFlow = () => {
    if (flow) html += `<div class="of-flow">${flow}</div>`
    flow = ''
  }
  for (const node of document.content) {
    if (isSectionLevel(node)) {
      closeFlow()
      html += renderNode(node, options)
    } else {
      flow += renderNode(node, options)
    }
  }
  closeFlow()
  return html
}

/** Every `mediaId` the document's images carry, so a caller can look them up in one go. */
export function mediaIdsOf(document: AstDoc): string[] {
  const ids = new Set<string>()
  const visit = (node: AstNode) => {
    if (node.type === 'image') {
      const id = stringAttr(node.attrs, 'mediaId')
      if (id) ids.add(id)
    }
    if (node.type === 'section') {
      const id = stringAttr(node.attrs, 'backgroundMediaId')
      if (id) ids.add(id)
    }
    for (const child of node.content ?? []) visit(child)
  }
  for (const node of document.content) visit(node)
  return [...ids]
}
