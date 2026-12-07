import { z } from 'zod'
import { astDocSchema } from './ast'
import { pageCssSchema } from './code'
import {
  containsNullCharacter,
  dateTimeSchema,
  identifierSchema,
  idSchema,
  localeSchema,
  safeUrlSchema,
  slugSchema,
  textDirectionSchema,
  textSchema,
} from './common'

export const postStatuses = ['draft', 'pending', 'published', 'scheduled', 'archived'] as const
export type PostStatus = (typeof postStatuses)[number]
export const postStatusSchema = z.enum(postStatuses)

/** Statuses that are meaningless without a publication time. Enforced by a DB CHECK as well. */
export const datedPostStatuses = ['published', 'scheduled'] as const satisfies readonly PostStatus[]

export const builtInPostTypes = ['post', 'page'] as const

/** Post types are open-ended, because plugins can register their own (`portfolio`, `event`). */
export const postTypeSchema = identifierSchema
export type PostType = z.infer<typeof postTypeSchema>

export const seoMetaSchema = z.strictObject({
  title: z.string().max(200).optional(),
  description: z.string().max(500).optional(),
  canonicalUrl: safeUrlSchema.optional(),
  noIndex: z.boolean().optional(),
  ogImageId: idSchema.optional(),
})
export type SeoMeta = z.infer<typeof seoMetaSchema>

/**
 * The shape shared by every post type. Unknown keys pass through here, and plugins tighten them by
 * registering a schema for their post type (Phase 2).
 */
export const postMetaSchema = z.looseObject({
  seo: seoMetaSchema.optional(),
  /** The page's own CSS, after the site's. Only those who hold `code.manage` may change it. */
  css: pageCssSchema.optional(),
})
export type PostMeta = z.infer<typeof postMetaSchema>

/** The per-field rules behind the post schemas, for callers validating a subset of a post. */
export const postFields = {
  type: postTypeSchema,
  slug: slugSchema,
  title: textSchema.trim().max(500),
  excerpt: textSchema.max(5000).nullable(),
  contentAst: astDocSchema,
  status: postStatusSchema,
  featuredImageId: idSchema.nullable(),
  parentId: idSchema.nullable(),
  locale: localeSchema.nullable(),
  direction: textDirectionSchema.nullable(),
  publishedAt: dateTimeSchema.nullable(),
  commentsEnabled: z.boolean(),
}

function requirePublishedAt(
  post: { status?: PostStatus | undefined; publishedAt?: Date | null | undefined },
  ctx: z.RefinementCtx,
): void {
  const dated = post.status === 'published' || post.status === 'scheduled'
  if (dated && !post.publishedAt) {
    ctx.addIssue({
      code: 'custom',
      path: ['publishedAt'],
      message: `A ${post.status} post needs a publication time`,
    })
  }
}

/**
 * Builds the write schemas for a post type. Pass a plugin's meta schema to validate `posts.meta`
 * for that type. `update` is a partial patch that requires `version` for optimistic locking.
 * Its status/date rule only sees fields in the patch, so the service layer re-checks the merged row
 * and the database CHECK is the final guard.
 */
export function createPostSchemas<TMeta extends z.ZodType<Record<string, unknown>>>(
  metaSchema: TMeta,
) {
  const create = z
    .strictObject({
      ...postFields,
      excerpt: postFields.excerpt.default(null),
      status: postFields.status.default('draft'),
      featuredImageId: postFields.featuredImageId.default(null),
      parentId: postFields.parentId.default(null),
      locale: postFields.locale.default(null),
      direction: postFields.direction.default(null),
      publishedAt: postFields.publishedAt.default(null),
      commentsEnabled: postFields.commentsEnabled.default(true),
      meta: metaSchema,
    })
    .superRefine(requirePublishedAt)

  const update = z
    .strictObject({
      ...postFields,
      // A patch without `meta` leaves it as it is. The meta schema fills in a missing value, even when
      // optional, which would wipe a post's search settings and CSS on every other change.
      meta: z.union([z.undefined(), metaSchema]),
    })
    .omit({ type: true })
    .partial()
    .extend({ version: z.number().int().positive() })
    .superRefine(requirePublishedAt)

  return { create, update }
}

export const { create: postCreateSchema, update: postUpdateSchema } = createPostSchemas(
  postMetaSchema.default({}) as unknown as z.ZodType<PostMeta>,
)
export type PostCreateInput = z.output<typeof postCreateSchema>
export type PostUpdateInput = z.output<typeof postUpdateSchema>

export const commentStatuses = ['pending', 'approved', 'spam', 'trash'] as const
export type CommentStatus = (typeof commentStatuses)[number]
export const commentStatusSchema = z.enum(commentStatuses)

const httpUrlSchema = z.url({ protocol: /^https?$/ }).max(2048)

/** Fields a visitor submits. Signed-in authors have their name and email taken from the account. */
export const commentCreateSchema = z.strictObject({
  postId: idSchema,
  parentId: idSchema.nullable().default(null),
  content: textSchema.trim().min(1).max(10_000),
  authorName: textSchema.trim().min(1).max(100).optional(),
  authorEmail: z.email().max(254).optional(),
  authorUrl: httpUrlSchema.optional(),
  /** A trap for bots: people never see this field, so anything in it means a script filled the form. */
  website: z.string().max(2048).optional(),
})

export const commentUpdateSchema = z
  .strictObject({
    status: commentStatusSchema,
    content: textSchema.trim().min(1).max(10_000),
  })
  .partial()
  .refine((value) => value.status !== undefined || value.content !== undefined, {
    error: 'Nothing to update',
  })
export type CommentUpdateInput = z.output<typeof commentUpdateSchema>
export type CommentCreateInput = z.output<typeof commentCreateSchema>

export const taxonomySchema = z.strictObject({
  slug: identifierSchema,
  name: textSchema.trim().min(1).max(100),
  description: textSchema.max(1000).nullable().default(null),
  hierarchical: z.boolean().default(false),
  postTypes: z.array(postTypeSchema).min(1).max(100),
})
export type TaxonomyInput = z.output<typeof taxonomySchema>

/** The slug can't change, because themes and URLs refer to it. */
export const taxonomyUpdateSchema = z
  .strictObject({
    name: textSchema.trim().min(1).max(100),
    description: textSchema.max(1000).nullable(),
    hierarchical: z.boolean(),
    postTypes: z.array(postTypeSchema).min(1).max(100),
  })
  .partial()
export type TaxonomyUpdateInput = z.output<typeof taxonomyUpdateSchema>

export const termMetaSchema = z
  .record(z.string(), z.unknown())
  .refine((value) => !containsNullCharacter(value), { error: 'Must not contain null characters' })
export type TermMeta = z.infer<typeof termMetaSchema>

const termFields = {
  parentId: idSchema.nullable(),
  slug: slugSchema,
  name: textSchema.trim().min(1).max(200),
  description: textSchema.max(5000).nullable(),
  meta: termMetaSchema,
}

/** The slug is optional, and is made from the name when left out. */
export const termCreateSchema = z.strictObject({
  ...termFields,
  parentId: termFields.parentId.default(null),
  slug: termFields.slug.optional(),
  description: termFields.description.default(null),
  meta: termFields.meta.default({}),
})
export type TermCreateInput = z.output<typeof termCreateSchema>

export const termUpdateSchema = z.strictObject(termFields).partial()
export type TermUpdateInput = z.output<typeof termUpdateSchema>

/** A statement per term on D1, which limits how many values one query can bind. */
export const MAX_TERMS_PER_POST = 50

export const postTermsSchema = z.strictObject({
  termIds: z
    .array(idSchema)
    .max(MAX_TERMS_PER_POST)
    .refine((ids) => new Set(ids).size === ids.length, { error: 'Terms must not repeat' }),
})

/** What an import can bring in, each remembered so running it again doesn't make copies. */
export const importKinds = ['user', 'term', 'post', 'comment', 'media', 'menu'] as const
export type ImportKind = (typeof importKinds)[number]

/** What an old address can lead to. Redirects name the thing, so they follow it if its address changes. */
export const redirectTargets = ['post', 'term', 'author', 'media'] as const
export type RedirectTarget = (typeof redirectTargets)[number]

// ---------------------------------------------------------------------------------------------------
// Unpublished changes to a live page, and who is editing it
// ---------------------------------------------------------------------------------------------------

/** How long an edit lock lasts without being renewed, so one left by a closed laptop frees itself. */
export const EDIT_LOCK_SECONDS = 60

/** What's sent to keep unpublished changes to a page: the page, and the version it was made from. */
export const postDraftSchema = z.strictObject({
  contentAst: astDocSchema,
  title: textSchema.trim().max(500).optional(),
  baseVersion: z.number().int().min(0),
})
export type PostDraftInput = z.infer<typeof postDraftSchema>

/** Asking for a page's edit lock: `take` takes it from whoever has it. */
export const editLockSchema = z.strictObject({ take: z.boolean().optional() })
export type EditLockInput = z.infer<typeof editLockSchema>

/** What the visual editor tells the server when something in it fails, for the server's log. */
export const editorErrorSchema = z.strictObject({
  /** Whether the editor stopped, or something in it failed and it carried on. */
  kind: z.enum(['stopped', 'failed']),
  message: z.string().max(500),
  stack: z.string().max(4000).optional(),
  postId: z.string().max(40).optional(),
})
export type EditorError = z.infer<typeof editorErrorSchema>
