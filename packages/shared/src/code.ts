import { z } from 'zod'
import type { AstDoc, AstNode } from './ast'

/**
 * The site's own code: CSS for the whole site or one page, and HTML elements that run whatever they
 * hold. Code can change or run anything on a page, so only those who hold `code.manage` may add or
 * change it; anyone else who can edit the page may still move it or take it away.
 */

/** The whole site's CSS, set under Theme, Custom CSS. */
export const MAX_SITE_CSS = 50_000
/** One page's CSS, kept in its settings. */
export const MAX_PAGE_CSS = 20_000
/** What one HTML element holds. */
export const MAX_HTML_CODE = 50_000

/** An HTML element's height, in pixels: its code runs in a frame, which can't size itself. */
export const MIN_HTML_HEIGHT = 40
export const MAX_HTML_HEIGHT = 2000
export const DEFAULT_HTML_HEIGHT = 300

export const HTML_ELEMENT_TYPE = 'html'

export const siteCssSchema = z.strictObject({ css: z.string().max(MAX_SITE_CSS) })
export type SiteCss = z.output<typeof siteCssSchema>

export const pageCssSchema = z.string().max(MAX_PAGE_CSS)

/**
 * CSS ready to go inside a `<style>` element. The only way out of one is `</style`, so every `<` is
 * written as CSS's own escape for it, which means the same in a string or a selector, and nothing
 * outside one, where `<` has no meaning in CSS anyway.
 */
export function cssForStyleElement(css: string): string {
  return css.replace(/</g, '\\3c ')
}

/** A page's own CSS, from its settings, or `''`. */
export function pageCssOf(meta: unknown): string {
  if (typeof meta !== 'object' || meta === null) return ''
  const css = (meta as Record<string, unknown>)['css']
  return typeof css === 'string' ? css : ''
}

/** The code each HTML element on a page holds, in order, wherever it sits. */
export function htmlCodesOf(document: AstDoc | null | undefined): string[] {
  const codes: string[] = []
  if (!document || !Array.isArray(document.content)) return codes
  const stack: AstNode[] = [...document.content].reverse()
  while (stack.length > 0) {
    const node = stack.pop()
    if (!node || typeof node !== 'object') continue
    if (node.type === HTML_ELEMENT_TYPE) {
      const code = node.attrs?.['code']
      if (typeof code === 'string' && code.trim() !== '') codes.push(code)
    }
    if (Array.isArray(node.content)) {
      for (let index = node.content.length - 1; index >= 0; index -= 1) {
        const child = node.content[index]
        if (child) stack.push(child)
      }
    }
  }
  return codes
}

interface WithCode {
  meta: unknown
  contentAst: AstDoc | null | undefined
}

/**
 * Whether saving `next` over `previous` adds or changes code: the page has CSS it didn't, or an HTML
 * element holds code the page didn't have before. Moving, copying within the page or taking away what
 * was there already is none of these. A new post has nothing before it.
 */
export function addsCode(previous: WithCode | null, next: WithCode): boolean {
  const css = pageCssOf(next.meta).trim()
  // Taking the CSS away is allowed; anything else that differs is new code.
  if (css !== '' && css !== pageCssOf(previous?.meta).trim()) return true
  const before = new Set(htmlCodesOf(previous?.contentAst))
  return htmlCodesOf(next.contentAst).some((code) => !before.has(code))
}
