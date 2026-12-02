import type { Comment, Media, Post } from '@funa-cms/db/schema'
import {
  type Actor,
  astDocSchema,
  type CommentStatus,
  commentStatusSchema,
  type PostMeta,
  type PostStatus,
  postFields,
  postMetaSchema,
  safeUrlSchema,
  textSchema,
} from '@funa-cms/shared'
import { z } from 'zod'
import type { ContentRegistry } from './content-registry'

/** The parts of a post a `post:beforeSave` filter may change. */
export function postContentDraftSchema(meta: z.ZodType<PostMeta> = postMetaSchema) {
  return z.strictObject({
    slug: postFields.slug,
    title: postFields.title,
    excerpt: postFields.excerpt,
    contentAst: postFields.contentAst,
    featuredImageId: postFields.featuredImageId,
    locale: postFields.locale,
    direction: postFields.direction,
    meta,
  })
}
export type PostContentDraft = z.output<ReturnType<typeof postContentDraftSchema>>

/** What a comment:beforeSave filter sees and may change, such as marking a comment as spam. */
export const commentDraftSchema = z.strictObject({
  content: textSchema.trim().min(1).max(10_000),
  authorName: textSchema.trim().min(1).max(100),
  authorEmail: z.email().max(254).nullable(),
  authorUrl: z
    .url({ protocol: /^https?$/ })
    .max(2048)
    .nullable(),
  status: commentStatusSchema,
})
export type CommentDraft = z.output<typeof commentDraftSchema>

/**
 * What a media:beforeUpload filter sees and may change, such as requiring alt text. It runs before
 * anything is stored, so throwing `HookAbortError` refuses the upload at no cost.
 */
export const mediaUploadDraftSchema = z.strictObject({
  filename: textSchema.trim().min(1).max(255),
  altText: textSchema.max(1000).nullable(),
  caption: textSchema.max(5000).nullable(),
})
export type MediaUploadDraft = z.output<typeof mediaUploadDraftSchema>

export interface MediaUploadContext {
  /** Decided from the file's contents, never from what the browser claimed. */
  mimeType: string
  size: number
  /** Null for anything that isn't an image, or when dimensions couldn't be read. */
  width: number | null
  height: number | null
  actor: Actor | null
}

export interface CommentSaveContext {
  postId: string
  /** Null for a guest. */
  actor: Actor | null
  ipAddress: string | null
  userAgent: string | null
}

const metaTagText = z.string().max(5000)

export const metaTagSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('title'), text: metaTagText }),
  z.strictObject({
    kind: z.literal('meta'),
    attribute: z.enum(['name', 'property']),
    key: z.string().min(1).max(200),
    content: metaTagText,
  }),
  z.strictObject({
    kind: z.literal('link'),
    rel: z.string().min(1).max(100),
    href: safeUrlSchema,
    hreflang: z.string().max(35).optional(),
    type: z.string().max(127).optional(),
  }),
  z.strictObject({ kind: z.literal('jsonld'), data: z.record(z.string(), z.unknown()) }),
])
export type MetaTag = z.output<typeof metaTagSchema>

export interface FilterHook<TValue, TContext = undefined> {
  value: TValue
  context: TContext
}

export interface PostSaveContext {
  postType: string
  /** Null when the post is being created. */
  postId: string | null
  /** The status this save will result in. */
  status: PostStatus
  /** Null when the system is acting, such as the scheduler or an importer. */
  actor: Actor | null
  previous: Post | null
}

export interface PostRenderContext {
  post: Post
}

export interface SeoContext {
  /** Null on pages that are not a single post, such as archives. */
  post: Post | null
  /** The page's address, absolute. */
  url: string
  locale: string
  /** What the page is: `home`, `post`, `term`, `author`, `archive` or `notFound`. */
  route: string
}

/**
 * Every filter hook. Plugins add their own through declaration merging:
 *
 *   declare module '@funa-cms/core-sdk' {
 *     interface FilterHooks {
 *       'forms:beforeSubmit': FilterHook<FormValues, { formId: string }>
 *     }
 *   }
 *
 * `post:beforeSave` deliberately excludes `type`, `status` and `publishedAt`, so a plugin cannot move
 * a contributor's draft to published and sidestep role checks.
 */
export interface FilterHooks {
  'post:beforeSave': FilterHook<PostContentDraft, PostSaveContext>
  'post:beforeRender': FilterHook<Post['contentAst'], PostRenderContext>
  'post:afterRender': FilterHook<string, PostRenderContext>
  'seo:metaTags': FilterHook<MetaTag[], SeoContext>
  'comment:beforeSave': FilterHook<CommentDraft, CommentSaveContext>
  'media:beforeUpload': FilterHook<MediaUploadDraft, MediaUploadContext>
}

export interface PostEvent {
  post: Post
  /** The row as it was before this change. Null for a newly created post. */
  previous: Post | null
  actor: Actor | null
}

export interface MediaEvent {
  media: Media
  actor: Actor | null
}

/** Every action hook, keyed by name with its payload. Also open to declaration merging. */
export interface ActionHooks {
  'post:onSave': PostEvent
  'post:onPublish': PostEvent
  /** A post entered the review queue. */
  'post:onSubmit': PostEvent
  'post:onUnpublish': PostEvent
  'post:onDelete': { post: Post; actor: Actor | null }
  'media:onUpload': MediaEvent
  'media:onDelete': MediaEvent
  'settings:onChange': { key: string; value: unknown; previous: unknown; actor: Actor | null }
  'comment:onCreate': { comment: Comment; actor: Actor | null }
  'comment:onStatusChange': {
    comment: Comment
    previousStatus: CommentStatus
    actor: Actor | null
  }
}

/**
 * Runtime checks for the core filters, so a plugin returning malformed data is caught and blamed at
 * its own callback, before the value reaches the next plugin or the database.
 */
export function createCoreValidators(content: ContentRegistry) {
  return {
    'post:beforeSave': (context: PostSaveContext) =>
      postContentDraftSchema(content.metaSchemaFor(context.postType)),
    'post:beforeRender': () => astDocSchema,
    'post:afterRender': () => z.string(),
    'seo:metaTags': () => z.array(metaTagSchema),
    'comment:beforeSave': () => commentDraftSchema,
    'media:beforeUpload': () => mediaUploadDraftSchema,
  }
}

/** Every core filter hook's name, at runtime, for checking what an uploaded plugin says it uses. */
export const coreFilterHookNames = [
  'post:beforeSave',
  'post:beforeRender',
  'post:afterRender',
  'seo:metaTags',
  'comment:beforeSave',
  'media:beforeUpload',
] as const satisfies readonly (keyof FilterHooks)[]

/** Every core action hook's name, at runtime. */
export const coreActionHookNames = [
  'post:onSave',
  'post:onPublish',
  'post:onSubmit',
  'post:onUnpublish',
  'post:onDelete',
  'media:onUpload',
  'media:onDelete',
  'settings:onChange',
  'comment:onCreate',
  'comment:onStatusChange',
] as const satisfies readonly (keyof ActionHooks)[]
