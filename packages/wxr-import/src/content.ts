import { type AstDoc, type AstMark, type AstNode, isSafeUrl } from '@funa-cms/shared'
import type { ChildNode, Element } from 'domhandler'
import { parseDocument } from 'htmlparser2'

/**
 * Exported content, as HTML, into the document model the editor and renderer share. Block editor
 * content arrives as HTML between block comments; classic content is HTML in which blank lines are
 * paragraphs and single line breaks are `<br>`s, which the old site itself only adds when it shows the
 * page. The result follows the editor's rules: images and other blocks never sit inside a paragraph,
 * list items start with a paragraph, and table cells and quotes hold blocks.
 */

export interface ConvertOptions {
  /**
   * Treat blank lines as paragraphs and line breaks as `<br>`, as blogs do for classic content.
   * Detected when not given: content without block comments is classic.
   */
  autop?: boolean
  /**
   * The images in a `[gallery]`: the ones named, or for `null` the ones attached to the post, in
   * order. Without it, or when it finds none, the shortcode stays as text.
   */
  gallery?: (ids: readonly number[] | null) => readonly GalleryImage[]
}

export interface GalleryImage {
  src: string
  alt: string
  caption: string
  attachmentId: number | null
}

export interface ContentImage {
  src: string
  /** From the `wp-image-123` class the old site puts on images from its library. */
  attachmentId: number | null
}

export interface ConvertedContent {
  doc: AstDoc
  /** Every image, in document order, so the media step can bring them into the library. */
  images: ContentImage[]
  /** What couldn't come across as it was, each said once. */
  warnings: string[]
}

type Marks = readonly AstMark[]

interface Context {
  /** Inside `<pre>`: whitespace is kept as is. */
  pre: boolean
  autop: boolean
  dir: string | undefined
}

/** Elements whose content is never shown, or can't be safely carried into a post. */
const DROPPED = new Set([
  'script',
  'style',
  'noscript',
  'template',
  'head',
  'title',
  'meta',
  'link',
  'base',
  'object',
  'embed',
  'applet',
  'form',
  'input',
  'select',
  'option',
  'textarea',
  'svg',
  'math',
  'canvas',
  'map',
  'area',
])

const MARK_TAGS: Record<string, string> = {
  strong: 'bold',
  b: 'bold',
  em: 'italic',
  i: 'italic',
  u: 'underline',
  ins: 'underline',
  s: 'strike',
  del: 'strike',
  strike: 'strike',
  code: 'code',
  kbd: 'code',
  samp: 'code',
  tt: 'code',
  sub: 'subscript',
  sup: 'superscript',
  mark: 'highlight',
}

const HEADINGS: Record<string, number> = { h1: 2, h2: 2, h3: 3, h4: 4, h5: 5, h6: 6 }

const LANGUAGE = /(?:^|\s)(?:language|lang)-([A-Za-z0-9_+#.-]{1,32})(?:\s|$)/

const isElement = (node: ChildNode): node is Element =>
  node.type === 'tag' || node.type === 'script' || node.type === 'style'

const directionOf = (element: Element, inherited: string | undefined) => {
  const dir = element.attribs['dir']?.toLowerCase()
  return dir === 'ltr' || dir === 'rtl' ? dir : inherited
}

const positiveInt = (value: string | undefined, max: number): number | undefined => {
  if (!value || !/^\d{1,6}$/.test(value.trim())) return undefined
  const parsed = Number(value.trim())
  return parsed >= 1 && parsed <= max ? parsed : undefined
}

const sameMarks = (a: Marks | undefined, b: Marks | undefined) =>
  JSON.stringify(a ?? []) === JSON.stringify(b ?? [])

/** The text of an element as the browser would show it in `<pre>`: tags gone, `<br>` as a line break. */
function rawText(nodes: readonly ChildNode[]): string {
  let out = ''
  for (const node of nodes) {
    if (node.type === 'text') out += node.data
    else if (isElement(node)) out += node.name === 'br' ? '\n' : rawText(node.children)
  }
  return out
}

class Converter {
  readonly images: ContentImage[] = []
  readonly warnings = new Set<string>()

  constructor(private readonly autop: boolean) {}

  /** The block content of `nodes`. Inline content between blocks is gathered into paragraphs. */
  blocks(nodes: readonly ChildNode[], context: Context): AstNode[] {
    const builder = new BlockBuilder()
    this.walk(nodes, builder, [], context)
    builder.flush()
    return builder.blocks
  }

  private walk(nodes: readonly ChildNode[], builder: BlockBuilder, marks: Marks, context: Context) {
    for (const node of nodes) {
      if (node.type === 'text') this.text(node.data, builder, marks, context)
      else if (isElement(node)) this.element(node, builder, marks, context)
      // Comments, including block markers and `<!--more-->`, carry nothing to show.
    }
  }

  private text(data: string, builder: BlockBuilder, marks: Marks, context: Context) {
    if (context.pre) {
      builder.text(data, marks, context.dir)
      return
    }
    if (!context.autop) {
      builder.text(data.replace(/[\t\n\f\r ]+/g, ' '), marks, context.dir)
      return
    }
    // Classic content: a blank line ends a paragraph, a single line break is a `<br>`.
    const paragraphs = data.split(/[\t\f\r ]*\n[\t\f\r ]*\n\s*/)
    paragraphs.forEach((paragraph, index) => {
      if (index > 0) builder.flush()
      const lines = paragraph.split(/[\t\f\r ]*\n[\t\f\r ]*/)
      lines.forEach((line, lineIndex) => {
        if (lineIndex > 0) builder.hardBreak(marks, context.dir)
        builder.text(line.replace(/[\t\f\r ]+/g, ' '), marks, context.dir)
      })
    })
  }

  private element(element: Element, builder: BlockBuilder, marks: Marks, context: Context) {
    const name = element.name.toLowerCase()
    const dir = directionOf(element, context.dir)
    const inner: Context = { ...context, dir }

    if (DROPPED.has(name)) {
      if (name === 'script' || name === 'style')
        this.warnings.add('Scripts and styles were removed.')
      else if (name === 'form' || name === 'input' || name === 'select' || name === 'textarea') {
        this.warnings.add('Forms were removed.')
      } else if (
        name !== 'meta' &&
        name !== 'link' &&
        name !== 'base' &&
        name !== 'head' &&
        name !== 'title'
      ) {
        this.warnings.add(`<${name}> elements were removed.`)
      }
      return
    }

    const mark = MARK_TAGS[name]
    if (mark) {
      this.walk(element.children, builder, withMark(marks, { type: mark }), inner)
      return
    }

    switch (name) {
      case 'br':
        builder.hardBreak(marks, dir)
        return
      case 'a': {
        const href = element.attribs['href']?.trim()
        if (!href || !isSafeUrl(href)) {
          if (href)
            this.warnings.add('Links to unsafe addresses kept their text and lost the link.')
          this.walk(element.children, builder, marks, inner)
          return
        }
        const attrs: Record<string, unknown> = { href }
        if (element.attribs['target'] === '_blank') attrs['target'] = '_blank'
        if (element.attribs['title']) attrs['title'] = element.attribs['title']
        this.walk(element.children, builder, withMark(marks, { type: 'link', attrs }), inner)
        return
      }
      case 'img':
        this.image(element, builder, marks)
        return
      case 'p':
        builder.flush()
        this.walk(element.children, builder, marks, inner)
        builder.flush()
        return
      case 'h1':
      case 'h2':
      case 'h3':
      case 'h4':
      case 'h5':
      case 'h6': {
        builder.flush()
        const heading = new BlockBuilder()
        this.walk(element.children, heading, marks, inner)
        heading.flush()
        // A heading holds text only, so anything else inside it follows it instead.
        for (const block of heading.blocks) {
          if (block.type === 'paragraph') {
            if (block.content?.length) {
              builder.push({
                type: 'heading',
                attrs: { level: HEADINGS[name] as number, ...(dir ? { dir } : {}) },
                content: block.content,
              })
            }
          } else builder.push(block)
        }
        return
      }
      case 'ul':
      case 'ol':
        builder.flush()
        builder.push(this.list(element, inner))
        return
      case 'blockquote': {
        builder.flush()
        const content = this.blocks(element.children, inner)
        if (content.length)
          builder.push({ type: 'blockquote', ...(dir ? { attrs: { dir } } : {}), content })
        return
      }
      case 'pre': {
        builder.flush()
        const code = rawText(element.children).replace(/^\n/, '').replace(/\n$/, '')
        const nested = element.children.find(
          (node): node is Element => isElement(node) && node.name === 'code',
        )
        const language =
          LANGUAGE.exec(element.attribs['class'] ?? '')?.[1] ??
          LANGUAGE.exec(nested?.attribs['class'] ?? '')?.[1]
        builder.push({
          type: 'codeBlock',
          ...(language ? { attrs: { language } } : {}),
          ...(code ? { content: [{ type: 'text', text: code }] } : {}),
        })
        return
      }
      case 'hr':
        builder.flush()
        builder.push({ type: 'horizontalRule' })
        return
      case 'table':
        builder.flush()
        this.table(element, builder, inner)
        return
      case 'figure':
        builder.flush()
        this.walk(element.children, builder, marks, inner)
        builder.flush()
        return
      case 'figcaption':
      case 'caption':
        builder.flush()
        this.walk(element.children, builder, withMark(marks, { type: 'italic' }), inner)
        builder.flush()
        return
      case 'iframe':
      case 'video':
      case 'audio': {
        builder.flush()
        const source =
          element.attribs['src'] ??
          element.children
            .filter((node): node is Element => isElement(node) && node.name === 'source')
            .map((node) => node.attribs['src'])
            .find(Boolean)
        if (source && /^https?:\/\//i.test(source.trim())) {
          const url = source.trim()
          builder.text(url, [{ type: 'link', attrs: { href: url } }], dir)
          builder.flush()
          this.warnings.add('Embedded videos, audio and frames became links to them.')
        } else {
          this.warnings.add('Embedded videos, audio and frames without an address were removed.')
        }
        return
      }
      default:
        // Blocks such as div, section or dl hold content of their own; inline wrappers such as span
        // are passed through. Either way their content is kept and the element itself is not.
        if (BLOCK_CONTAINERS.has(name)) {
          builder.flush()
          this.walk(element.children, builder, marks, inner)
          builder.flush()
        } else {
          this.walk(element.children, builder, marks, inner)
        }
    }
  }

  private image(element: Element, builder: BlockBuilder, marks: Marks) {
    const src = element.attribs['src']?.trim() ?? ''
    if (!src || /^data:/i.test(src) || !isSafeUrl(src)) {
      this.warnings.add(
        /^data:/i.test(src)
          ? 'Images embedded as data were removed.'
          : 'Images without a usable address were removed.',
      )
      return
    }
    if (marks.some((mark) => mark.type === 'link')) {
      this.warnings.add('Images that were links lost the link: images can’t be links here.')
    }
    const attachment = /(?:^|\s)wp-image-(\d+)(?:\s|$)/.exec(element.attribs['class'] ?? '')?.[1]
    const attachmentId = attachment ? Number(attachment) : null
    this.images.push({
      src,
      attachmentId: Number.isSafeInteger(attachmentId) ? attachmentId : null,
    })
    const width = positiveInt(element.attribs['width'], 100_000)
    const height = positiveInt(element.attribs['height'], 100_000)
    // Images stand on their own, so a paragraph they sat in is split around them.
    builder.flush()
    builder.push({
      type: 'image',
      attrs: {
        src,
        alt: element.attribs['alt'] ?? '',
        ...(element.attribs['title'] ? { title: element.attribs['title'] } : {}),
        ...(width ? { width } : {}),
        ...(height ? { height } : {}),
      },
    })
  }

  private list(element: Element, context: Context): AstNode {
    const ordered = element.name === 'ol'
    const items: AstNode[] = []
    let stray: ChildNode[] = []
    const addItem = (nodes: readonly ChildNode[], itemContext: Context) => {
      const content = this.blocks(nodes, itemContext)
      // The editor's list items start with a paragraph.
      if (content[0]?.type !== 'paragraph') content.unshift({ type: 'paragraph' })
      items.push({ type: 'listItem', content })
    }
    const flushStray = () => {
      if (stray.some((node) => node.type !== 'text' || node.data.trim() !== ''))
        addItem(stray, context)
      stray = []
    }
    for (const node of element.children) {
      if (isElement(node) && node.name === 'li') {
        flushStray()
        addItem(node.children, { ...context, dir: directionOf(node, context.dir) })
      } else {
        stray.push(node)
      }
    }
    flushStray()
    if (items.length === 0) items.push({ type: 'listItem', content: [{ type: 'paragraph' }] })
    const start = ordered
      ? positiveInt(element.attribs['start'], Number.MAX_SAFE_INTEGER)
      : undefined
    const attrs = {
      ...(start !== undefined && start !== 1 ? { start } : {}),
      ...(context.dir ? { dir: context.dir } : {}),
    }
    return {
      type: ordered ? 'orderedList' : 'bulletList',
      ...(Object.keys(attrs).length ? { attrs } : {}),
      content: items,
    }
  }

  private table(element: Element, builder: BlockBuilder, context: Context) {
    const rows: AstNode[] = []
    const captions: Element[] = []
    const visit = (nodes: readonly ChildNode[]) => {
      for (const node of nodes) {
        if (!isElement(node)) continue
        if (node.name === 'tr') {
          const cells: AstNode[] = []
          for (const cell of node.children) {
            if (!isElement(cell) || (cell.name !== 'td' && cell.name !== 'th')) continue
            const content = this.blocks(cell.children, context)
            const colspan = positiveInt(cell.attribs['colspan'], 1000)
            const rowspan = positiveInt(cell.attribs['rowspan'], 1000)
            cells.push({
              type: cell.name === 'th' ? 'tableHeader' : 'tableCell',
              ...(colspan || rowspan
                ? { attrs: { colspan: colspan ?? 1, rowspan: rowspan ?? 1 } }
                : {}),
              content: content.length ? content : [{ type: 'paragraph' }],
            })
          }
          if (cells.length) rows.push({ type: 'tableRow', content: cells })
        } else if (node.name === 'caption') {
          captions.push(node)
        } else if (node.name === 'thead' || node.name === 'tbody' || node.name === 'tfoot') {
          visit(node.children)
        }
      }
    }
    visit(element.children)
    if (rows.length) builder.push({ type: 'table', content: rows })
    for (const caption of captions) this.element(caption, builder, [], context)
  }
}

const BLOCK_CONTAINERS = new Set([
  'div',
  'section',
  'article',
  'header',
  'footer',
  'main',
  'aside',
  'nav',
  'address',
  'center',
  'details',
  'summary',
  'dl',
  'dt',
  'dd',
  'li',
  'hgroup',
  'fieldset',
  'legend',
  'body',
  'html',
])

/** A mark added to a set. `code` excludes every other mark, as it does in the editor. */
function withMark(marks: Marks, mark: AstMark): Marks {
  if (marks.some((each) => each.type === 'code')) return marks
  if (mark.type === 'code') return [mark]
  return [...marks.filter((each) => each.type !== mark.type), mark]
}

/** Collects blocks, gathering inline content into a paragraph until something ends it. */
class BlockBuilder {
  readonly blocks: AstNode[] = []
  private inline: AstNode[] = []
  private dir: string | undefined

  push(block: AstNode) {
    this.flush()
    this.blocks.push(block)
  }

  text(value: string, marks: Marks, dir: string | undefined) {
    if (value === '') return
    if (this.inline.length === 0) this.dir = dir
    const last = this.inline.at(-1)
    // Whitespace collapses across elements, as in a browser.
    const previous = last?.type === 'text' ? (last.text ?? '') : ''
    const next =
      previous.endsWith(' ') || last?.type === 'hardBreak' || this.inline.length === 0
        ? value.replace(/^ +/, '')
        : value
    if (next === '') return
    if (last?.type === 'text' && sameMarks(last.marks, marks)) {
      last.text = `${previous}${next}`
      return
    }
    this.inline.push({ type: 'text', text: next, ...(marks.length ? { marks: [...marks] } : {}) })
  }

  hardBreak(_marks: Marks, dir: string | undefined) {
    if (this.inline.length === 0) this.dir = dir
    const last = this.inline.at(-1)
    if (last?.type === 'text' && last.text) last.text = last.text.replace(/ +$/, '')
    if (last?.type === 'text' && !last.text) this.inline.pop()
    this.inline.push({ type: 'hardBreak' })
  }

  /** Ends the current paragraph. One with nothing to show, such as `&nbsp;` alone, is dropped. */
  flush() {
    const content = this.inline
    this.inline = []
    while (content[0]?.type === 'hardBreak') content.shift()
    while (content.at(-1)?.type === 'hardBreak') content.pop()
    const last = content.at(-1)
    if (last?.type === 'text') {
      last.text = (last.text ?? '').replace(/[  ]+$/, '')
      if (!last.text) content.pop()
    }
    while (content.at(-1)?.type === 'hardBreak') content.pop()
    const visible = content.some(
      (node) => node.type === 'text' && (node.text ?? '').replace(/[\s ]/g, '') !== '',
    )
    if (!visible) return
    const lone = content.length === 1 ? content[0] : undefined
    // A bare address on a line of its own is how blogs embed things. It becomes a link.
    if (lone?.type === 'text' && !lone.marks && /^https?:\/\/\S+$/.test(lone.text ?? '')) {
      lone.marks = [{ type: 'link', attrs: { href: lone.text } }]
    }
    this.blocks.push({
      type: 'paragraph',
      ...(this.dir ? { attrs: { dir: this.dir } } : {}),
      content,
    })
  }
}

// ---------------------------------------------------------------------------------------------------
// Shortcodes
// ---------------------------------------------------------------------------------------------------

const attributeOf = (attributes: string, name: string): string | undefined => {
  const match = new RegExp(
    `(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"']+))`,
    'i',
  ).exec(attributes)
  return match ? (match[1] ?? match[2] ?? match[3]) : undefined
}

const escapeHtml = (value: string) =>
  value.replace(
    /[&<>"]/g,
    (character) =>
      `&${({ '&': 'amp', '<': 'lt', '>': 'gt', '"': 'quot' } as const)[character as '&']};`,
  )

const idList = (value: string | undefined) =>
  (value ?? '')
    .split(',')
    .map((each) => Number(each.trim()))
    .filter((each) => Number.isSafeInteger(each) && each > 0)

/** `[gallery]` as one figure per image. Galleries sit side by side on the old site; here they stack. */
function galleryHtml(
  attributes: string,
  gallery: NonNullable<ConvertOptions['gallery']>,
): string | null {
  const named = idList(attributeOf(attributes, 'ids') ?? attributeOf(attributes, 'include'))
  const excluded = new Set(idList(attributeOf(attributes, 'exclude')))
  const images = gallery(named.length > 0 ? named : null).filter(
    (image) => image.attachmentId === null || !excluded.has(image.attachmentId),
  )
  if (images.length === 0) return null
  return images
    .map((image) => {
      const id = image.attachmentId === null ? '' : ` class="wp-image-${image.attachmentId}"`
      const caption = image.caption ? `<figcaption>${escapeHtml(image.caption)}</figcaption>` : ''
      return `<figure><img${id} src="${escapeHtml(image.src)}" alt="${escapeHtml(image.alt)}">${caption}</figure>`
    })
    .join('')
}

/** Shortcodes the old site itself registers, which become something here. Others are kept as text. */
function expandShortcodes(html: string, warnings: Set<string>, options: ConvertOptions): string {
  const { gallery } = options
  let out = html
    .replace(/\[gallery([^\]]*)\]/gi, (match, attributes: string) => {
      const expanded = gallery ? galleryHtml(attributes, gallery) : null
      if (expanded === null) return match
      warnings.add('Galleries became their images, one after another.')
      return expanded
    })
    // [caption]<img …> The caption[/caption]: an image and its caption.
    .replace(
      /\[caption([^\]]*)\]([\s\S]*?)\[\/caption\]/gi,
      (_match, attributes: string, inner: string) => {
        const image = /(<a\b[^>]*>\s*)?<img\b[^>]*>(\s*<\/a>)?/i.exec(inner)?.[0] ?? ''
        const caption = attributeOf(attributes, 'caption') ?? inner.replace(image, '').trim()
        return `<figure>${image}<figcaption>${caption}</figcaption></figure>`
      },
    )
    // [embed]https://…[/embed]: a link.
    .replace(/\[embed[^\]]*\]\s*(https?:\/\/[^\s[<]+)\s*\[\/embed\]/gi, (_match, url: string) => {
      warnings.add('Embedded videos, audio and frames became links to them.')
      return `<p><a href="${escapeHtml(url)}">${escapeHtml(url)}</a></p>`
    })
    // [video src="…"] and [audio mp3="…"]: a link to the file.
    .replace(
      /\[(video|audio)([^\]]*)\](?:[\s\S]*?\[\/\1\])?/gi,
      (match, _kind: string, attributes: string) => {
        const url = ['src', 'mp4', 'webm', 'ogv', 'mp3', 'm4a', 'ogg', 'wav']
          .map((name) => attributeOf(attributes, name))
          .find((value) => value && /^https?:\/\//i.test(value))
        if (!url) return match
        warnings.add('Embedded videos, audio and frames became links to them.')
        return `<p><a href="${escapeHtml(url)}">${escapeHtml(url)}</a></p>`
      },
    )
  const left = new Set<string>()
  for (const match of out.matchAll(/\[([a-z][a-z0-9_-]*)(?=[\s\]/])[^\]]*\]/gi)) {
    const name = (match[1] as string).toLowerCase()
    if (name !== 'caption' && name !== 'embed') left.add(name)
  }
  for (const name of [...left].sort()) {
    warnings.add(`The [${name}] shortcode can’t be converted, so it was kept as text.`)
  }
  out = out.replace(/\r\n?/g, '\n')
  return out
}

/** Converts a post's content. Never throws on odd HTML: browsers' rules decide what it means. */
export function convertContent(html: string, options: ConvertOptions = {}): ConvertedContent {
  const autop = options.autop ?? !/<!--\s*wp:/.test(html)
  const warnings = new Set<string>()
  const expanded = expandShortcodes(html, warnings, options)
  const document = parseDocument(expanded, {
    decodeEntities: true,
    lowerCaseTags: true,
    lowerCaseAttributeNames: true,
  })
  const converter = new Converter(autop)
  const content = converter.blocks(document.children, { pre: false, autop, dir: undefined })
  for (const warning of converter.warnings) warnings.add(warning)
  return { doc: { type: 'doc', content }, images: converter.images, warnings: [...warnings] }
}

/** For an excerpt or a comment: plain text, keeping paragraphs as blank lines. */
export function plainText(html: string): string {
  const document = parseDocument(html.replace(/\r\n?/g, '\n'), { decodeEntities: true })
  const parts: string[] = []
  const walk = (nodes: readonly ChildNode[]) => {
    for (const node of nodes) {
      if (node.type === 'text') parts.push(node.data)
      else if (isElement(node)) {
        if (DROPPED.has(node.name)) continue
        if (node.name === 'br') parts.push('\n')
        else if (
          node.name === 'p' ||
          node.name === 'div' ||
          node.name === 'blockquote' ||
          node.name === 'li'
        ) {
          parts.push('\n\n')
          walk(node.children)
          parts.push('\n\n')
        } else walk(node.children)
      }
    }
  }
  walk(document.children)
  return parts
    .join('')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
