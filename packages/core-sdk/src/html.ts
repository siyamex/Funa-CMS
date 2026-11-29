/**
 * Writing HTML safely from a plugin's block. Everything put into an `html` template is escaped, unless
 * it's already HTML made by `html` or passed through `raw`, so a block's settings can't add markup of
 * their own:
 *
 *   render: ({ title, items }) =>
 *     html`<h3>${title}</h3><ul>${items.map((item) => html`<li>${item}</li>`)}</ul>`
 */

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}

const escapeText = (text: string) =>
  text.replace(/[&<>"']/g, (character) => ESCAPES[character] ?? '')

/** HTML that is already safe to put on the page as it is. */
export class SafeHtml {
  constructor(readonly value: string) {}
  toString(): string {
    return this.value
  }
}

/** Trusts a string as HTML. Only for HTML the plugin wrote itself, never for anything a person typed. */
export const raw = (value: string): SafeHtml => new SafeHtml(value)

function piece(value: unknown): string {
  if (value instanceof SafeHtml) return value.value
  if (value === null || value === undefined || value === false) return ''
  if (Array.isArray(value)) return value.map(piece).join('')
  return escapeText(String(value))
}

/** An HTML template whose values are escaped, and whose nested `html` pieces aren't escaped twice. */
export function html(strings: TemplateStringsArray, ...values: unknown[]): SafeHtml {
  let out = strings[0] ?? ''
  for (let index = 0; index < values.length; index += 1) {
    out += piece(values[index]) + (strings[index + 1] ?? '')
  }
  return new SafeHtml(out)
}
