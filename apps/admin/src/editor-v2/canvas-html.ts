import type { RenderOptions } from '@funa-cms/core-sdk/render'
import { renderAst } from '@funa-cms/core-sdk/render'
import { type AstNode, type Device, type PageModel, toAstDoc } from '@funa-cms/shared'
import { isSectionLevel } from '../builder/model'
import type { SiteStyles } from './site-styles'

/**
 * What the visual editor's canvas shows: the page drawn by the website's own renderer, with the
 * stylesheet the website uses for blocks, inside a frame of its own so that neither's styles reach the
 * other. The frame's document is built here, as plain text, so it can be tested without a browser.
 */

/** How wide the page is laid out for each device, as the website's breakpoints see it. */
export const DEVICE_WIDTHS: Record<Device, number | null> = {
  desktop: null,
  tablet: 768,
  phone: 375,
}

/** The marks the editor draws over the page: the outline of what's hovered, and of what's selected. */
export const OVERLAY_CSS = `
.ev-box {
  position: absolute;
  z-index: 2147483000;
  pointer-events: none;
  box-sizing: border-box;
}
.ev-hover { outline: 1px solid rgb(59 130 246 / 0.85); outline-offset: -1px; }
.ev-selected { outline: 2px solid rgb(37 99 235); outline-offset: -2px; background: rgb(59 130 246 / 0.04); }
.ev-label {
  position: absolute;
  inset-block-start: -1.4rem;
  inset-inline-start: -1px;
  padding: 0.1rem 0.45rem;
  border-radius: 0.25rem 0.25rem 0 0;
  background: rgb(37 99 235);
  color: #fff;
  font: 600 11px/1.4 system-ui, sans-serif;
  white-space: nowrap;
}
.ev-hover .ev-label { background: rgb(59 130 246 / 0.9); }
.ev-drop-line { position: absolute; z-index: 2147483001; pointer-events: none; border-radius: 2px; background: rgb(37 99 235); box-shadow: 0 0 0 1px rgb(255 255 255 / 0.6); }
.ev-drop-box { position: absolute; z-index: 2147483001; pointer-events: none; box-sizing: border-box; outline: 2px dashed rgb(37 99 235); outline-offset: -2px; background: rgb(59 130 246 / 0.1); }
[data-eid] { cursor: default; }
html { scroll-behavior: auto; }
a, button, input, select, textarea, summary { cursor: default; }
`

export interface CanvasShellOptions {
  /** The website's block stylesheet, as text. */
  blocksCss: string
  /** The theme's colours and fonts, as CSS custom properties and the page's own colours. */
  rootCss: string
  direction: 'ltr' | 'rtl'
  language: string
  /**
   * The live site's own stylesheets and body class, when they could be read. They replace the block
   * stylesheet and the theme's variables above, which are only the fallback, since the site's include
   * both and the theme's own rules besides.
   */
  site?: SiteStyles | null
}

/**
 * Nothing in the frame may run or send anything: the editor works it from outside. The renderer lets no
 * script or handler through in the first place; this holds even if something one day did.
 */
const CANVAS_POLICY = "script-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"

/** The frame's document, with an empty page in it, ready for `drawPage` to fill. */
export function canvasShell(options: CanvasShellOptions): string {
  const site = options.site
  const styles = site
    ? [
        ...site.links.map((href) => `<link rel="stylesheet" href="${href}">`),
        ...site.styles.map((css) => `<style>${css}</style>`),
      ].join('\n')
    : [`<style>${options.blocksCss}</style>`, `<style>${options.rootCss}</style>`].join('\n')
  return `<!doctype html>
<html lang="${options.language}" dir="${options.direction}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${CANVAS_POLICY}">
<meta name="viewport" content="width=device-width, initial-scale=1">
${styles}
<style>${OVERLAY_CSS}</style>
</head>
<body${site?.bodyClass ? ` class="${site.bodyClass}"` : ''}>
<main id="ev-page"></main>
<div id="ev-overlay"></div>
<div id="ev-drop"></div>
</body>
</html>`
}

/** A theme's look as the rules for the frame's `:root`: variables, then the page's colours and font. */
export function rootCssOf(look: Record<string, unknown>): string {
  const variables: string[] = []
  const page: string[] = []
  for (const [name, value] of Object.entries(look)) {
    if (typeof value !== 'string' && typeof value !== 'number') continue
    // Only plain values: nothing that could close a rule or start another.
    const text = String(value)
    if (/[{};<>]/.test(text) || text.includes('/*')) continue
    if (name.startsWith('--')) variables.push(`${name}:${text}`)
    else if (name === 'background') page.push(`background:${text}`)
    else if (name === 'color') page.push(`color:${text}`)
    else if (name === 'fontFamily') page.push(`font-family:${text}`)
  }
  return `:root{${variables.join(';')}}body{margin:0;${page.join(';')}}`
}

export interface DrawnPage {
  html: string
  /** The editor's node for each element drawn, by `data-eid`, is in the HTML; this is the reverse. */
  count: number
}

/**
 * The page's HTML as the canvas shows it for a device: the website's renderer, with every element
 * marked by its editor id. Nothing is hidden, so an element hidden on a device can still be edited.
 */
export function drawPage(
  model: PageModel,
  device: Device,
  extra: Omit<RenderOptions, 'device' | 'mark'> = {},
): DrawnPage {
  const named = new Map<AstNode, string>()
  const doc = toAstDoc(model, named)
  let count = 0
  const html = renderAst(doc, {
    ...extra,
    device,
    mark: (node) => {
      const id = named.get(node)
      if (id) count += 1
      return id
    },
  })
  return { html, count }
}

/** One top-level section as the canvas draws it. */
export interface DrawnSection {
  id: string
  html: string
}

/**
 * The page drawn one top-level section at a time, so that a change can redraw only the section it's in.
 * Null when the page isn't only sections (loose text between them is drawn in a band of its own, which
 * only the whole page can lay out), and then the whole page is drawn as before.
 */
export function drawSections(
  model: PageModel,
  device: Device,
  extra: Omit<RenderOptions, 'device' | 'mark'> = {},
  only?: ReadonlySet<string>,
): DrawnSection[] | null {
  const root = model.nodes[model.rootId]
  if (!root || root.children.length === 0) return null
  if (root.children.some((id) => !isSectionLevel(model.nodes[id]?.type ?? ''))) return null
  const named = new Map<AstNode, string>()
  const doc = toAstDoc(model, named)
  const sections: DrawnSection[] = []
  doc.content.forEach((node, index) => {
    const id = root.children[index] as string
    if (only && !only.has(id)) {
      sections.push({ id, html: '' })
      return
    }
    const html = renderAst(
      { type: 'doc', ...(doc.attrs ? { attrs: doc.attrs } : {}), content: [node] },
      { ...extra, device, mark: (each) => named.get(each) },
    )
    sections.push({ id, html })
  })
  return sections
}

/**
 * Which top-level sections differ between two versions of a page, or null when more than sections
 * changed (their order, a loose element, the page itself) and the whole page should be drawn again.
 * Edits are made on shared structure, so an untouched element is the very same object as before.
 */
export function changedSections(previous: PageModel, next: PageModel): string[] | null {
  const before = previous.nodes[previous.rootId]
  const after = next.nodes[next.rootId]
  // An edit to the page itself, such as its own settings, makes it a new object.
  if (!before || !after || before !== after) return null
  if (before.children.length !== after.children.length) return null
  if (before.children.some((id, index) => id !== after.children[index])) return null
  const changed: string[] = []
  for (const id of after.children) {
    if (!sameSubtree(previous, next, id)) changed.push(id)
  }
  return changed
}

function sameSubtree(previous: PageModel, next: PageModel, id: string): boolean {
  const stack = [id]
  while (stack.length > 0) {
    const at = stack.pop() as string
    const node = next.nodes[at]
    // A node that was edited is a new object; one that wasn't is the same object, but what's under it
    // is separate nodes that may have been.
    if (!node || previous.nodes[at] !== node) return false
    stack.push(...node.children)
  }
  return true
}
