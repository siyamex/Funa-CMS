import type { AstDoc, PostStatus } from '@funa-cms/shared'
import { slugify } from '@funa-cms/shared'
import type { Post } from '../queries'

/** Everything the editor lets someone change in the post itself. Terms and author save separately. */
export interface DraftFields {
  title: string
  slug: string
  excerpt: string | null
  contentAst: AstDoc
  featuredImageId: string | null
  parentId: string | null
  commentsEnabled: boolean
  locale: string | null
  direction: 'ltr' | 'rtl' | null
  meta: Record<string, unknown>
}

export const DRAFT_FIELDS = [
  'title',
  'slug',
  'excerpt',
  'contentAst',
  'featuredImageId',
  'parentId',
  'commentsEnabled',
  'locale',
  'direction',
  'meta',
] as const satisfies readonly (keyof DraftFields)[]

export const emptyDraft = (): DraftFields => ({
  title: '',
  slug: '',
  excerpt: null,
  contentAst: { type: 'doc', content: [] },
  featuredImageId: null,
  parentId: null,
  commentsEnabled: true,
  locale: null,
  direction: null,
  meta: {},
})

export function draftOf(post: Post): DraftFields {
  return {
    title: post.title,
    slug: post.slug,
    excerpt: post.excerpt,
    contentAst: post.contentAst as AstDoc,
    featuredImageId: post.featuredImageId,
    parentId: post.parentId,
    commentsEnabled: post.commentsEnabled,
    locale: post.locale,
    direction: post.direction,
    meta: (post.meta ?? {}) as Record<string, unknown>,
  }
}

/**
 * JSON with keys sorted, so two equal values always compare equal. Postgres stores JSON with its keys
 * reordered, so the server can echo a document back in a different order than it was sent.
 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) => {
    if (item && typeof item === 'object' && !Array.isArray(item)) {
      return Object.fromEntries(
        Object.entries(item as Record<string, unknown>).sort(([a], [b]) =>
          a < b ? -1 : a > b ? 1 : 0,
        ),
      )
    }
    return item
  })
}

export const sameValue = (a: unknown, b: unknown) => canonicalJson(a) === canonicalJson(b)

/** The fields that differ between two drafts, for a save that sends only what changed. */
export function changedFields(from: DraftFields, to: DraftFields): Partial<DraftFields> {
  const changes: Partial<DraftFields> = {}
  for (const field of DRAFT_FIELDS) {
    if (!sameValue(from[field], to[field])) (changes as Record<string, unknown>)[field] = to[field]
  }
  return changes
}

/** Whether the post has anything worth saving yet, so opening "New post" doesn't create empty drafts. */
export const hasContent = (draft: DraftFields) =>
  draft.title.trim() !== '' ||
  draft.contentAst.content.some(
    (node) => node.type !== 'paragraph' || (node.content?.length ?? 0) > 0,
  )

/** A slug from the title, or a random one for an untitled draft. Slugs are required and unique. */
export function slugFromTitle(title: string, fallbackSeed: string): string {
  return slugify(title) || `draft-${fallbackSeed.toLowerCase().slice(-8)}`
}

/** Statuses whose content visitors can see, or will at a set time. Their edits wait for a click. */
export const isLiveStatus = (status: PostStatus) => status === 'published' || status === 'scheduled'
