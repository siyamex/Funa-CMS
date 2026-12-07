import { renderAst } from '@funa-cms/core-sdk/render'
import {
  type AstDoc,
  type AstNode,
  astDocSchema,
  cleanDesign,
  devices,
  editorVersionOf,
  isPluginBlockType,
  listingElementTypes,
  postElementTypes,
  problemsOf,
  siteElementTypes,
  toAstDoc,
  toPageModel,
} from '@funa-cms/shared'

/**
 * Whether a stored page opens in the new visual editor and comes back as it was. It's read-only: it
 * converts the page in memory and compares, and writes nothing.
 *
 * - `converted`: the page goes into the new editor's model and comes back identical, and draws the
 *   same HTML on the website and on every device.
 * - `partial`: the same, but something in it the editor will keep as it is and can't offer settings
 *   for, such as an element nothing draws any more, or a style value the website already ignores.
 * - `failed`: it doesn't convert, doesn't come back identical, or doesn't draw the same.
 */
export type CheckStatus = 'converted' | 'partial' | 'failed'

export interface PageCheck {
  status: CheckStatus
  /** Which editor last saved it: 1 before the new one, 2 after. */
  editor: 1 | 2
  /** How many elements the page has, not counting the words inside them. */
  nodes: number
  /** What makes it partial, or what failed. */
  notes: string[]
  /** Plugin blocks it holds, kept as they are whether or not their plugin is on. */
  pluginBlocks: string[]
  /** Whether it uses the richer styles: lengths, gradients, opacity, corners or hover styles. */
  usesRichStyles: boolean
}

/** The elements the page builder and the text editor make, which the editor has settings for. */
const KNOWN_TYPES: ReadonlySet<string> = new Set([
  'doc',
  'text',
  'hardBreak',
  'listItem',
  'tableRow',
  'tableCell',
  'tableHeader',
  'section',
  'columns',
  'column',
  'button',
  'formField',
  'tab',
  'accordionItem',
  'savedSection',
  'postList',
  'heading',
  'paragraph',
  'bulletList',
  'orderedList',
  'blockquote',
  'codeBlock',
  'horizontalRule',
  'table',
  'image',
  'buttons',
  'spacer',
  'gallery',
  'embed',
  'tabs',
  'accordion',
  'slider',
  'icon',
  'socialLinks',
  'counter',
  'progressBar',
  'countdown',
  'notice',
  'rating',
  'iconBox',
  'map',
  'audio',
  'html',
  'searchForm',
  'form',
  ...siteElementTypes,
  ...postElementTypes,
  ...listingElementTypes,
])

/** The style properties that only the richer styles use. */
const RICH_PROPERTIES = new Set([
  'width',
  'minHeight',
  'opacity',
  'gradient',
  'cornerTopStart',
  'cornerTopEnd',
  'cornerBottomStart',
  'cornerBottomEnd',
])
const LENGTH_VALUE = /^(?:\d{1,4}(?:\.\d)?(?:px|rem|em|%|vw|vh))$/

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(sortKeys(a)) === JSON.stringify(sortKeys(b))
}

/** The same value with every object's keys in order, so storage that reorders keys isn't a difference. */
function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys)
  if (!isRecord(value)) return value
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, sortKeys(value[key])]),
  )
}

function walk(node: AstNode, visit: (node: AstNode) => void) {
  visit(node)
  for (const child of node.content ?? []) walk(child, visit)
}

/** Whether a stored `design` holds anything the richer styles add, or a style the site would drop. */
function designNotes(design: unknown): { rich: boolean; dropped: boolean } {
  if (!isRecord(design)) return { rich: false, dropped: design !== undefined }
  const clean = cleanDesign(design)
  let rich = false
  const scan = (values: unknown) => {
    if (!isRecord(values)) return
    for (const [property, value] of Object.entries(values)) {
      if (RICH_PROPERTIES.has(property)) rich = true
      else if (typeof value === 'string' && LENGTH_VALUE.test(value)) rich = true
    }
  }
  for (const level of ['base', 'tablet', 'phone']) scan(design[level])
  if (isRecord(design['whenHovered'])) rich = true
  return { rich, dropped: !sameJson(clean ?? {}, stripUnused(design)) && clean !== null }
}

/** A design as the site would keep it, for comparing with what's stored. */
const stripUnused = (design: Record<string, unknown>): unknown => {
  const kept: Record<string, unknown> = {}
  for (const key of ['base', 'tablet', 'phone', 'hidden', 'animation', 'hover', 'whenHovered']) {
    if (design[key] !== undefined) kept[key] = design[key]
  }
  return kept
}

/** Checks one stored page. Never throws: a page that can't be read is a failed one. */
export function checkPage(stored: unknown): PageCheck {
  const failed = (notes: string[]): PageCheck => ({
    status: 'failed',
    editor: 1,
    nodes: 0,
    notes,
    pluginBlocks: [],
    usesRichStyles: false,
  })
  const parsed = astDocSchema.safeParse(stored)
  if (!parsed.success) {
    return failed([`It isn't a valid page: ${parsed.error.issues[0]?.message ?? 'unreadable'}`])
  }
  const doc: AstDoc = parsed.data
  const notes: string[] = []
  const pluginBlocks = new Set<string>()
  const unknown = new Set<string>()
  let usesRichStyles = false
  let droppedStyles = 0
  let nodes = 0
  for (const node of doc.content) {
    walk(node, (each) => {
      if (each.type !== 'text') nodes += 1
      if (!KNOWN_TYPES.has(each.type)) {
        if (isPluginBlockType(each.type)) pluginBlocks.add(each.type)
        else unknown.add(each.type)
      }
      if (each.attrs && 'design' in each.attrs) {
        const found = designNotes(each.attrs['design'])
        if (found.rich) usesRichStyles = true
        if (
          found.dropped ||
          (!isRecord(each.attrs['design']) && each.attrs['design'] !== undefined)
        ) {
          droppedStyles += 1
        }
      }
    })
  }
  const base = {
    editor: editorVersionOf(doc),
    nodes,
    pluginBlocks: [...pluginBlocks],
    usesRichStyles,
  }

  try {
    const model = toPageModel(doc)
    const problems = problemsOf(model)
    if (problems.length > 0) return { ...base, status: 'failed', notes: problems }
    const back = toAstDoc(model)
    if (!sameJson(back, doc)) {
      return {
        ...base,
        status: 'failed',
        notes: ['It doesn’t come back from the editor unchanged'],
      }
    }
    if (renderAst(back) !== renderAst(doc)) {
      return { ...base, status: 'failed', notes: ['It draws differently after the editor'] }
    }
    for (const device of devices) {
      if (renderAst(back, { device }) !== renderAst(doc, { device })) {
        return { ...base, status: 'failed', notes: [`It draws differently on ${device}`] }
      }
    }
  } catch (error) {
    return {
      ...base,
      status: 'failed',
      notes: [`It can't be converted: ${error instanceof Error ? error.message : String(error)}`],
    }
  }

  if (unknown.size > 0) {
    notes.push(`Elements nothing draws: ${[...unknown].sort().join(', ')}. Kept as they are.`)
  }
  if (droppedStyles > 0) {
    notes.push(
      `${droppedStyles} element${droppedStyles === 1 ? ' has' : 's have'} a style the website already ignores. Kept as it is.`,
    )
  }
  return { ...base, status: notes.length > 0 ? 'partial' : 'converted', notes }
}

export interface CheckedPage {
  id: string
  type: string
  slug: string
  title: string
  status: string
  /** Laid out in sections with the page builder, rather than only written. */
  built: boolean
  check: PageCheck
}

export interface CheckSummary {
  total: number
  converted: number
  partial: number
  failed: number
  /** Pages the new editor already saved. */
  savedByNewEditor: number
  /** Pages built with the page builder: those with sections. */
  built: number
  usingRichStyles: number
}

/** The counts for a set of checked pages. */
export function summarize(pages: readonly CheckedPage[]): CheckSummary {
  const summary: CheckSummary = {
    total: pages.length,
    converted: 0,
    partial: 0,
    failed: 0,
    savedByNewEditor: 0,
    built: 0,
    usingRichStyles: 0,
  }
  for (const { check, built } of pages) {
    summary[check.status] += 1
    if (built) summary.built += 1
    if (check.editor === 2) summary.savedByNewEditor += 1
    if (check.usesRichStyles) summary.usingRichStyles += 1
  }
  return summary
}

/** Whether a stored page is laid out in sections, as the page builder makes them. */
export const isBuilt = (stored: unknown): boolean =>
  isRecord(stored) &&
  Array.isArray(stored['content']) &&
  stored['content'].some(
    (node) => isRecord(node) && (node['type'] === 'section' || node['type'] === 'savedSection'),
  )
