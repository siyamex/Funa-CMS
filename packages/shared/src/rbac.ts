import { z } from 'zod'
import type { PostStatus } from './content'

export const roles = ['super_admin', 'editor', 'author', 'contributor', 'subscriber'] as const
export type Role = (typeof roles)[number]
export const roleSchema = z.enum(roles)

/** The role given to new sign-ups. Least privilege, so open registration grants nothing. */
export const DEFAULT_ROLE: Role = 'subscriber'

export const capabilities = [
  'post.create',
  'post.read.any',
  'post.edit.own',
  'post.edit.any',
  'post.publish',
  'post.delete.own',
  'post.delete.any',
  'media.upload',
  'media.edit.own',
  'media.edit.any',
  'media.delete.own',
  'media.delete.any',
  'taxonomy.assign',
  'taxonomy.manage',
  'comment.moderate',
  'user.read',
  'user.manage',
  'settings.manage',
  'theme.manage',
  'plugin.manage',
  'import.run',
  /** Downloading the whole site: every post, draft or not, and the email addresses of who wrote them. */
  'site.export',
  /** Reading and handling what's sent with the site's forms, which holds people's details. */
  'form.manage',
  /**
   * Adding the site's own code: CSS for the site or a page, and HTML elements, which run whatever they
   * hold. Code can change anything a page shows, so only super admins have it.
   */
  'code.manage',
] as const
export type Capability = (typeof capabilities)[number]

const contributorCapabilities: readonly Capability[] = [
  'post.create',
  'post.edit.own',
  'post.delete.own',
  'taxonomy.assign',
]

const authorCapabilities: readonly Capability[] = [
  ...contributorCapabilities,
  'post.publish',
  'media.upload',
  'media.edit.own',
  'media.delete.own',
]

const editorCapabilities: readonly Capability[] = [
  ...authorCapabilities,
  'post.read.any',
  'post.edit.any',
  'post.delete.any',
  'media.edit.any',
  'media.delete.any',
  'taxonomy.manage',
  'comment.moderate',
  'user.read',
  'form.manage',
]

const roleCapabilities: Record<Role, ReadonlySet<Capability>> = {
  super_admin: new Set(capabilities),
  editor: new Set(editorCapabilities),
  author: new Set(authorCapabilities),
  contributor: new Set(contributorCapabilities),
  subscriber: new Set(),
}

export function can(role: Role, capability: Capability): boolean {
  return roleCapabilities[role].has(capability)
}

export interface Actor {
  id: string
  role: Role
}

export interface PostAccessTarget {
  authorId: string
  status: PostStatus
}

/** Contributors keep access while a post awaits review, and lose it once an editor moves it on. */
function contributorLocked(actor: Actor, post: PostAccessTarget): boolean {
  return actor.role === 'contributor' && post.status !== 'draft' && post.status !== 'pending'
}

export function canReadPost(actor: Actor, post: PostAccessTarget): boolean {
  if (post.status === 'published') return true
  return can(actor.role, 'post.read.any') || post.authorId === actor.id
}

export function canEditPost(actor: Actor, post: PostAccessTarget): boolean {
  if (can(actor.role, 'post.edit.any')) return true
  if (post.authorId !== actor.id || !can(actor.role, 'post.edit.own')) return false
  return !contributorLocked(actor, post)
}

export function canDeletePost(actor: Actor, post: PostAccessTarget): boolean {
  if (can(actor.role, 'post.delete.any')) return true
  if (post.authorId !== actor.id || !can(actor.role, 'post.delete.own')) return false
  return !contributorLocked(actor, post)
}

/**
 * Applies to any move into `published` or `scheduled`. The actor must also be able to edit the
 * post, so an author cannot publish a colleague's draft.
 */
export function canPublishPost(actor: Actor, post: PostAccessTarget): boolean {
  return can(actor.role, 'post.publish') && canEditPost(actor, post)
}

export interface MediaAccessTarget {
  uploadedBy: string | null
}

export function canEditMedia(actor: Actor, media: MediaAccessTarget): boolean {
  if (can(actor.role, 'media.edit.any')) return true
  return can(actor.role, 'media.edit.own') && media.uploadedBy === actor.id
}

export function canDeleteMedia(actor: Actor, media: MediaAccessTarget): boolean {
  if (can(actor.role, 'media.delete.any')) return true
  return can(actor.role, 'media.delete.own') && media.uploadedBy === actor.id
}
