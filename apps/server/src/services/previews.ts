import type { Post, PreviewLink } from '@funa-cms/db'
import { type CommonQueries, commonQueries } from '@funa-cms/db/common'
import {
  type Actor,
  canEditPost,
  canReadPost,
  defaultThemeLayout,
  identifierSchema,
  MAX_PREVIEW_LINKS_PER_POST,
  PREVIEW_PARAM,
  PREVIEW_TOKEN,
  type PreviewLinkCreateInput,
  previewLinkCreateSchema,
  STYLE_PREVIEW_MINUTES,
  STYLE_PREVIEW_PARAM,
  type ThemeLayout,
  type ThemeStyleChoice,
  themeLayoutOf,
  themeStyleChoiceOf,
} from '@funa-cms/shared'
import { and, asc, count, eq, gt, lte } from 'drizzle-orm'
import { ApiError } from '../errors'
import type { Runtime } from '../runtime'

const DAY_MS = 24 * 60 * 60 * 1000

const notFound = () => new ApiError(404, 'post_not_found', 'Post not found')
const forbidden = () => new ApiError(403, 'forbidden', 'You do not have permission to do this')

const base64url = (bytes: Uint8Array): string => {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
}

const fromBase64url = (text: string): Uint8Array<ArrayBuffer> | null => {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) return null
  try {
    const binary = atob(text.replaceAll('-', '+').replaceAll('_', '/'))
    return Uint8Array.from(binary, (character) => character.charCodeAt(0))
  } catch {
    return null
  }
}

/** The address a preview link opens: the site's front address, carrying the token. */
export function previewUrl(siteUrl: string, token: string): string {
  const url = new URL('/', siteUrl)
  url.searchParams.set(PREVIEW_PARAM, token)
  return url.toString()
}

export interface PreviewLinkView {
  token: string
  url: string
  expiresAt: Date
  createdAt: Date
  createdBy: string | null
}

const viewOf = (siteUrl: string, link: PreviewLink): PreviewLinkView => ({
  token: link.token,
  url: previewUrl(siteUrl, link.token),
  expiresAt: link.expiresAt,
  createdAt: link.createdAt,
  createdBy: link.createdBy,
})

/** Sharing a draft is for those who can change it: it shows what isn't public yet. */
export async function editablePost(
  queries: CommonQueries,
  actor: Actor,
  postId: string,
): Promise<Post> {
  const [post] = await queries.db
    .select()
    .from(queries.schema.posts)
    .where(eq(queries.schema.posts.id, postId))
  if (!post || !canReadPost(actor, post)) throw notFound()
  if (!canEditPost(actor, post)) throw forbidden()
  return post
}

async function siteUrlOf({ db, schema }: CommonQueries, fallback: string): Promise<string> {
  const [row] = await db
    .select({ value: schema.settings.value })
    .from(schema.settings)
    .where(eq(schema.settings.key, 'site.general'))
  const url = (row?.value as { url?: unknown } | undefined)?.url
  return typeof url === 'string' && /^https?:\/\//.test(url) ? url : fallback
}

/** A post's links that still work, soonest to expire first. */
export async function listPreviewLinks(
  runtime: Runtime,
  actor: Actor,
  postId: string,
): Promise<PreviewLinkView[]> {
  const queries = commonQueries(runtime.handle)
  await editablePost(queries, actor, postId)
  const { db, schema } = queries
  const rows = await db
    .select()
    .from(schema.previewLinks)
    .where(
      and(eq(schema.previewLinks.postId, postId), gt(schema.previewLinks.expiresAt, new Date())),
    )
    .orderBy(asc(schema.previewLinks.expiresAt), asc(schema.previewLinks.token))
  const siteUrl = await siteUrlOf(queries, runtime.config.baseUrl)
  return rows.map((row) => viewOf(siteUrl, row))
}

export async function createPreviewLink(
  runtime: Runtime,
  actor: Actor,
  postId: string,
  input: PreviewLinkCreateInput,
): Promise<PreviewLinkView> {
  const { days } = previewLinkCreateSchema.parse(input)
  const queries = commonQueries(runtime.handle)
  await editablePost(queries, actor, postId)
  const { db, schema } = queries
  const now = new Date()
  // Links past their time are worth nothing, so they make room for new ones.
  await db
    .delete(schema.previewLinks)
    .where(and(eq(schema.previewLinks.postId, postId), lte(schema.previewLinks.expiresAt, now)))
  const [active] = await db
    .select({ total: count() })
    .from(schema.previewLinks)
    .where(eq(schema.previewLinks.postId, postId))
  if (Number(active?.total ?? 0) >= MAX_PREVIEW_LINKS_PER_POST) {
    throw new ApiError(
      409,
      'too_many_preview_links',
      `A post can have ${MAX_PREVIEW_LINKS_PER_POST} preview links at once. Stop sharing one first.`,
    )
  }
  const link: PreviewLink = {
    token: base64url(crypto.getRandomValues(new Uint8Array(32))),
    postId,
    createdBy: actor.id,
    expiresAt: new Date(now.getTime() + days * DAY_MS),
    createdAt: now,
  }
  await db.insert(schema.previewLinks).values(link)
  return viewOf(await siteUrlOf(queries, runtime.config.baseUrl), link)
}

/** Stops a link at once. A link that's already gone, or isn't this post's, is a 404. */
export async function deletePreviewLink(
  runtime: Runtime,
  actor: Actor,
  postId: string,
  token: string,
): Promise<void> {
  const queries = commonQueries(runtime.handle)
  await editablePost(queries, actor, postId)
  const { db, schema } = queries
  const [found] = await db
    .select({ token: schema.previewLinks.token })
    .from(schema.previewLinks)
    .where(and(eq(schema.previewLinks.token, token), eq(schema.previewLinks.postId, postId)))
  if (!found)
    throw new ApiError(404, 'preview_link_not_found', 'This preview link has already stopped')
  await db.delete(schema.previewLinks).where(eq(schema.previewLinks.token, token))
}

/** The post a preview link shows, or null for a link that's malformed, stopped or expired. */
export async function postForPreview(queries: CommonQueries, token: string): Promise<Post | null> {
  if (!PREVIEW_TOKEN.test(token)) return null
  const { db, schema } = queries
  const [row] = await db
    .select({ post: schema.posts })
    .from(schema.previewLinks)
    .innerJoin(schema.posts, eq(schema.posts.id, schema.previewLinks.postId))
    .where(and(eq(schema.previewLinks.token, token), gt(schema.previewLinks.expiresAt, new Date())))
  return row?.post ?? null
}

// ---------------------------------------------------------------------------------------------------
// A look tried out on the Theme page: a theme and its style, signed so only the admin can make one
// ---------------------------------------------------------------------------------------------------

export interface StylePreview {
  slug: string
  options: ThemeStyleChoice
  /** How the theme's pages are arranged, as the theme editor has them, saved or not. */
  layout: ThemeLayout
}

/** Room for a page's worth of sections in the address, with its signature. */
const MAX_STYLE_TOKEN = 8192

/** Kept apart from anything else signed with the same secret. */
const STYLE_PURPOSE = 'funa-cms:style-preview:v1'

const encoder = new TextEncoder()

const hmacKey = (secret: string) =>
  crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
    'verify',
  ])

/** A token for `?style-preview=`, good for a short while, carrying the look to show. */
export async function signStylePreview(
  runtime: Runtime,
  look: Omit<StylePreview, 'layout'> & { layout?: ThemeLayout },
  now = Date.now(),
): Promise<{ token: string; param: string; expiresAt: Date }> {
  const expiresAt = new Date(now + STYLE_PREVIEW_MINUTES * 60_000)
  const payload = base64url(
    encoder.encode(
      JSON.stringify({
        t: look.slug,
        o: themeStyleChoiceOf(look.options),
        l: look.layout ?? defaultThemeLayout,
        e: expiresAt.getTime(),
      }),
    ),
  )
  const key = await hmacKey(runtime.config.authSecret)
  const signature = new Uint8Array(
    await crypto.subtle.sign('HMAC', key, encoder.encode(`${STYLE_PURPOSE}.${payload}`)),
  )
  return { token: `${payload}.${base64url(signature)}`, param: STYLE_PREVIEW_PARAM, expiresAt }
}

/** The look a token carries, or null for one that's forged, damaged or past its time. */
export async function verifyStylePreview(
  runtime: Runtime,
  token: string,
  now = Date.now(),
): Promise<StylePreview | null> {
  if (token.length > MAX_STYLE_TOKEN) return null
  const [payload, signatureText, extra] = token.split('.')
  if (!payload || !signatureText || extra !== undefined) return null
  const signature = fromBase64url(signatureText)
  if (!signature) return null
  const key = await hmacKey(runtime.config.authSecret)
  // `verify` compares in constant time.
  const valid = await crypto.subtle.verify(
    'HMAC',
    key,
    signature,
    encoder.encode(`${STYLE_PURPOSE}.${payload}`),
  )
  if (!valid) return null
  const bytes = fromBase64url(payload)
  if (!bytes) return null
  let data: unknown
  try {
    data = JSON.parse(new TextDecoder().decode(bytes))
  } catch {
    return null
  }
  const { t, o, l, e } = (data ?? {}) as { t?: unknown; o?: unknown; l?: unknown; e?: unknown }
  if (typeof e !== 'number' || e <= now) return null
  if (typeof t !== 'string' || !identifierSchema.safeParse(t).success) return null
  return { slug: t, options: themeStyleChoiceOf(o), layout: themeLayoutOf({ layout: l }) }
}
