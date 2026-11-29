import { SaxesParser } from 'saxes'

/**
 * Reading the old site's export format, WXR: RSS 2.0 with the old site's own elements for everything RSS
 * doesn't have. The file is read as a stream, and each author, term and post is handed over as soon
 * as it closes, so a large export is never held in memory whole.
 */

export interface WxrSite {
  title: string
  link: string
  description: string
  language: string
  /** The site's address; attachments and links in content start with it. */
  baseSiteUrl: string
  baseBlogUrl: string
  wxrVersion: string
}

export interface WxrAuthor {
  id: number | null
  login: string
  email: string
  displayName: string
  firstName: string
  lastName: string
}

export interface WxrTerm {
  id: number | null
  /** The old site's taxonomy name: `category`, `post_tag`, `nav_menu`, or a plugin's own. */
  taxonomy: string
  slug: string
  name: string
  description: string
  /** The parent term's slug, as the old site writes it, rather than its id. */
  parentSlug: string | null
}

export interface WxrComment {
  id: number | null
  author: string
  authorEmail: string
  authorUrl: string
  authorIp: string
  /** Null when the old site wrote the empty `0000-00-00 00:00:00`. */
  dateGmt: Date | null
  /** The site's local time, used when the UTC date is missing. */
  date: string
  content: string
  /** `1`, `0` (held), `spam` or `trash`. */
  approved: string
  /** Empty for comments; `pingback` or `trackback` for those. */
  type: string
  parentId: number | null
  userId: number | null
  meta: Record<string, string[]>
}

export interface WxrItemTerm {
  taxonomy: string
  slug: string
  name: string
}

export interface WxrItem {
  id: number | null
  title: string
  link: string
  guid: string
  /** The author's login. */
  creator: string
  content: string
  excerpt: string
  date: string
  dateGmt: Date | null
  modifiedGmt: Date | null
  commentStatus: string
  /** The slug, still percent-encoded where the old site encoded it. */
  name: string
  /** `publish`, `draft`, `pending`, `private`, `future`, `trash` or `inherit` (attachments). */
  status: string
  parentId: number | null
  menuOrder: number
  /** `post`, `page`, `attachment`, `nav_menu_item`, or a plugin's own. */
  type: string
  password: string
  sticky: boolean
  attachmentUrl: string | null
  terms: WxrItemTerm[]
  /** Post meta. A key can repeat, so each has a list of values, as stored. */
  meta: Record<string, string[]>
  comments: WxrComment[]
}

export type WxrRecord =
  | { kind: 'site'; site: WxrSite }
  | { kind: 'author'; author: WxrAuthor }
  | { kind: 'term'; term: WxrTerm }
  | { kind: 'item'; item: WxrItem }

/** The file isn't a WXR export, or isn't well-formed XML. */
export class WxrError extends Error {
  override name = 'WxrError'
}

// ---------------------------------------------------------------------------------------------------
// A small tree for each record, built from the parser's events
// ---------------------------------------------------------------------------------------------------

interface Node {
  /** Namespace prefix by role (`wp`, `content`, `excerpt`, `dc`) and local name, such as `wp:post_id`. */
  key: string
  attrs: Record<string, string>
  text: string
  children: Node[]
}

/**
 * Elements are named by what their namespace is, not by the prefix a file happens to use. The old site's
 * namespace has carried versions 1.0, 1.1 and 1.2.
 */
function keyOf(uri: string, local: string): string {
  if (/^https?:\/\/[\w.-]+\/export\/1\.\d+\/excerpt\/$/.test(uri)) return `excerpt:${local}`
  if (/^https?:\/\/[\w.-]+\/export\/1\.\d+\/$/.test(uri)) return `wp:${local}`
  if (uri === 'http://purl.org/rss/1.0/modules/content/') return `content:${local}`
  if (uri === 'http://purl.org/dc/elements/1.1/') return `dc:${local}`
  return local
}

const child = (node: Node, key: string) => node.children.find((each) => each.key === key)
const text = (node: Node, key: string) => child(node, key)?.text.trim() ?? ''
const raw = (node: Node, key: string) => child(node, key)?.text ?? ''

/** An id from the export. Zero means none, as in `post_parent` for a top-level post. */
function id(value: string): number | null {
  if (!/^\d{1,18}$/.test(value)) return null
  const parsed = Number(value)
  return parsed > 0 && Number.isSafeInteger(parsed) ? parsed : null
}

/** `2025-03-15 10:30:00` as UTC, or null for the old site's empty date and anything malformed. */
export function wxrDate(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(value.trim())
  if (!match) return null
  const [, year, month, day, hour, minute, second] = match.map(Number) as number[]
  if (!year) return null
  const date = new Date(Date.UTC(year, (month ?? 1) - 1, day, hour, minute, second))
  // Rejects dates such as February 30th, which Date would roll over into March.
  return date.getUTCMonth() === (month ?? 1) - 1 && date.getUTCDate() === day ? date : null
}

function metaOf(node: Node, entryKey: string, keyKey: string, valueKey: string) {
  const meta: Record<string, string[]> = {}
  for (const entry of node.children) {
    if (entry.key !== entryKey) continue
    const key = text(entry, keyKey)
    if (!key) continue
    const list = meta[key] ?? []
    list.push(raw(entry, valueKey))
    meta[key] = list
  }
  return meta
}

function toAuthor(node: Node): WxrAuthor {
  return {
    id: id(text(node, 'wp:author_id')),
    login: text(node, 'wp:author_login'),
    email: text(node, 'wp:author_email'),
    displayName: text(node, 'wp:author_display_name'),
    firstName: text(node, 'wp:author_first_name'),
    lastName: text(node, 'wp:author_last_name'),
  }
}

function toTerm(node: Node): WxrTerm {
  const parent = (key: string) => text(node, key) || null
  switch (node.key) {
    case 'wp:category':
      return {
        id: id(text(node, 'wp:term_id')),
        taxonomy: 'category',
        slug: text(node, 'wp:category_nicename'),
        name: text(node, 'wp:cat_name'),
        description: text(node, 'wp:category_description'),
        parentSlug: parent('wp:category_parent'),
      }
    case 'wp:tag':
      return {
        id: id(text(node, 'wp:term_id')),
        taxonomy: 'post_tag',
        slug: text(node, 'wp:tag_slug'),
        name: text(node, 'wp:tag_name'),
        description: text(node, 'wp:tag_description'),
        parentSlug: null,
      }
    default:
      return {
        id: id(text(node, 'wp:term_id')),
        taxonomy: text(node, 'wp:term_taxonomy'),
        slug: text(node, 'wp:term_slug'),
        name: text(node, 'wp:term_name'),
        description: text(node, 'wp:term_description'),
        parentSlug: parent('wp:term_parent'),
      }
  }
}

function toComment(node: Node): WxrComment {
  return {
    id: id(text(node, 'wp:comment_id')),
    author: text(node, 'wp:comment_author'),
    authorEmail: text(node, 'wp:comment_author_email'),
    authorUrl: text(node, 'wp:comment_author_url'),
    authorIp: text(node, 'wp:comment_author_IP'),
    dateGmt: wxrDate(text(node, 'wp:comment_date_gmt')),
    date: text(node, 'wp:comment_date'),
    content: raw(node, 'wp:comment_content'),
    approved: text(node, 'wp:comment_approved'),
    type: text(node, 'wp:comment_type'),
    parentId: id(text(node, 'wp:comment_parent')),
    userId: id(text(node, 'wp:comment_user_id')),
    meta: metaOf(node, 'wp:commentmeta', 'wp:meta_key', 'wp:meta_value'),
  }
}

function toItem(node: Node): WxrItem {
  const attachmentUrl = text(node, 'wp:attachment_url')
  return {
    id: id(text(node, 'wp:post_id')),
    title: text(node, 'title'),
    link: text(node, 'link'),
    guid: text(node, 'guid'),
    creator: text(node, 'dc:creator'),
    content: raw(node, 'content:encoded'),
    excerpt: raw(node, 'excerpt:encoded'),
    date: text(node, 'wp:post_date'),
    dateGmt: wxrDate(text(node, 'wp:post_date_gmt')),
    modifiedGmt: wxrDate(text(node, 'wp:post_modified_gmt')),
    commentStatus: text(node, 'wp:comment_status'),
    name: text(node, 'wp:post_name'),
    status: text(node, 'wp:status'),
    parentId: id(text(node, 'wp:post_parent')),
    menuOrder: Number.parseInt(text(node, 'wp:menu_order'), 10) || 0,
    type: text(node, 'wp:post_type'),
    password: text(node, 'wp:post_password'),
    sticky: text(node, 'wp:is_sticky') === '1',
    attachmentUrl: attachmentUrl || null,
    terms: node.children
      .filter((each) => each.key === 'category' && each.attrs['domain'])
      .map((each) => ({
        taxonomy: each.attrs['domain'] as string,
        slug: each.attrs['nicename'] ?? '',
        name: each.text.trim(),
      })),
    meta: metaOf(node, 'wp:postmeta', 'wp:meta_key', 'wp:meta_value'),
    comments: node.children.filter((each) => each.key === 'wp:comment').map(toComment),
  }
}

// ---------------------------------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------------------------------

const RECORDS = new Set(['item', 'wp:author', 'wp:category', 'wp:tag', 'wp:term'])

const SITE_FIELDS: Record<string, keyof WxrSite> = {
  title: 'title',
  link: 'link',
  description: 'description',
  language: 'language',
  'wp:base_site_url': 'baseSiteUrl',
  'wp:base_blog_url': 'baseBlogUrl',
  'wp:wxr_version': 'wxrVersion',
}

type Source = string | ReadableStream<Uint8Array> | AsyncIterable<string>

async function* chunksOf(source: Source): AsyncGenerator<string> {
  if (typeof source === 'string') {
    yield source
    return
  }
  if (source instanceof ReadableStream) {
    // `stream: true` keeps a character split across two chunks whole.
    const decoder = new TextDecoder('utf-8')
    const reader = source.getReader()
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        const decoded = decoder.decode(value, { stream: true })
        if (decoded) yield decoded
      }
    } finally {
      reader.releaseLock()
    }
    const rest = decoder.decode()
    if (rest) yield rest
    return
  }
  yield* source as AsyncIterable<string>
}

/**
 * Reads a WXR file, yielding the site's details first, then each author, term and post in the order
 * the file has them. Throws `WxrError` for a file that isn't a WXR export or isn't well-formed.
 */
export async function* readWxr(source: Source): AsyncGenerator<WxrRecord> {
  const parser = new SaxesParser({ xmlns: true, position: true })
  const ready: WxrRecord[] = []
  const stack: Node[] = []
  const site: WxrSite = {
    title: '',
    link: '',
    description: '',
    language: '',
    baseSiteUrl: '',
    baseBlogUrl: '',
    wxrVersion: '',
  }
  let siteSent = false
  let sawWxr = false
  let failure: Error | null = null
  /** The record being built: the element at this depth under `channel`. */
  let recordDepth = -1

  const sendSite = () => {
    if (siteSent) return
    siteSent = true
    ready.push({ kind: 'site', site: { ...site } })
  }

  parser.on('error', (error) => {
    failure ??= new WxrError(`The export isn't well-formed XML: ${error.message}`)
  })
  parser.on('opentag', (tag) => {
    const key = keyOf(tag.uri, tag.local)
    if (key.startsWith('wp:')) sawWxr = true
    const attrs: Record<string, string> = {}
    for (const attribute of Object.values(tag.attributes)) attrs[attribute.local] = attribute.value
    const node: Node = { key, attrs, text: '', children: [] }
    // rss > channel > record: records start at depth 2.
    if (recordDepth === -1 && stack.length === 2 && RECORDS.has(key)) recordDepth = 2
    if (recordDepth !== -1 && stack.length > recordDepth)
      stack[stack.length - 1]?.children.push(node)
    stack.push(node)
  })
  const addText = (value: string) => {
    const top = stack.at(-1)
    if (top) top.text += value
  }
  parser.on('text', addText)
  parser.on('cdata', addText)
  parser.on('closetag', () => {
    const node = stack.pop()
    if (!node) return
    if (stack.length === 2 && recordDepth === -1 && node.key in SITE_FIELDS) {
      site[SITE_FIELDS[node.key] as keyof WxrSite] = node.text.trim()
      return
    }
    if (stack.length !== recordDepth) return
    recordDepth = -1
    sendSite()
    if (node.key === 'item') ready.push({ kind: 'item', item: toItem(node) })
    else if (node.key === 'wp:author') ready.push({ kind: 'author', author: toAuthor(node) })
    else ready.push({ kind: 'term', term: toTerm(node) })
  })

  const check = () => {
    if (failure) throw failure
  }
  for await (const chunk of chunksOf(source)) {
    try {
      parser.write(chunk)
    } catch (error) {
      failure ??= new WxrError(`The export isn't well-formed XML: ${(error as Error).message}`)
    }
    check()
    if (ready.length > 0 && !sawWxr) {
      throw new WxrError('This isn’t a WXR export: it has none of the format’s elements.')
    }
    yield* ready.splice(0)
  }
  try {
    parser.close()
  } catch (error) {
    failure ??= new WxrError(`The export isn't well-formed XML: ${(error as Error).message}`)
  }
  check()
  if (!sawWxr) {
    throw new WxrError('This isn’t a WXR export: it has none of the format’s elements.')
  }
  sendSite()
  yield* ready.splice(0)
}
