/**
 * The live website's own look, borrowed for the canvas so that a page is drawn with the active theme's
 * real stylesheet, fonts and colours, exactly as visitors get it. The admin and the website share an
 * address, so the website's home page can be read, and what's in its head copied: its stylesheets and
 * its inline styles (the theme's colours and fonts), and the class its body carries, which the theme's
 * rules are written for. Only what's safe to copy is taken: stylesheets of the site's own, by a plain
 * path, and class names of letters, digits, hyphens and underscores.
 */
export interface SiteStyles {
  /** Paths of the site's stylesheets, such as `/_astro/themes.abc123.css`. */
  links: string[]
  /** The text of its inline styles. */
  styles: string[]
  /** The classes on its `<body>`. */
  bodyClass: string
}

// One slash, never two: `//host/x.css` is another website's.
const STYLESHEET_PATH = /^\/(?!\/)[A-Za-z0-9._\-/]+\.css(?:\?[A-Za-z0-9=&._-]*)?$/
const CLASS_LIST = /^[\w -]{0,200}$/

/** What to borrow from a page of the website, given as HTML. Null when there's no stylesheet to take. */
export function siteStylesOf(html: string, parse: (html: string) => Document): SiteStyles | null {
  const doc = parse(html)
  const links: string[] = []
  for (const link of doc.querySelectorAll('head link[rel~="stylesheet"]')) {
    const href = link.getAttribute('href') ?? ''
    if (STYLESHEET_PATH.test(href) && !links.includes(href)) links.push(href)
  }
  const styles: string[] = []
  for (const style of doc.querySelectorAll('head style')) {
    const text = style.textContent ?? ''
    // A style can't contain its own end tag when it was parsed, but this text goes into a new one.
    if (text.trim() !== '' && !/<\/style/i.test(text)) styles.push(text)
  }
  const bodyClass = doc.body?.getAttribute('class') ?? ''
  if (links.length === 0) return null
  return { links, styles, bodyClass: CLASS_LIST.test(bodyClass) ? bodyClass : '' }
}

/** Reads the website's home page and takes its look. Null when it can't be reached or has none. */
export async function fetchSiteStyles(
  fetchPage: (path: string) => Promise<Response> = (path) =>
    fetch(path, { credentials: 'same-origin' }),
  parse: (html: string) => Document = (html) => new DOMParser().parseFromString(html, 'text/html'),
): Promise<SiteStyles | null> {
  try {
    const response = await fetchPage('/')
    const type = response.headers.get('content-type') ?? ''
    if (!response.ok || !type.includes('text/html')) return null
    const html = await response.text()
    // The admin's own shell is HTML too: its body isn't a theme's.
    if (html.includes('id="root"') && !html.includes('<main')) return null
    return siteStylesOf(html, parse)
  } catch {
    return null
  }
}
