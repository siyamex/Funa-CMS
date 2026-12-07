import type { AstDoc } from '@funa-cms/shared'

/**
 * A site preset as data: the kinds of content it adds, their fields, how they're grouped, and what a
 * new site starts with. The server half and the admin half are both made from this, so they can't
 * disagree.
 */

export const languages = ['en', 'dv'] as const
export type Language = (typeof languages)[number]
export const LANGUAGE_NAMES: Record<Language, string> = { en: 'English', dv: 'ދިވެހި (Dhivehi)' }
export type Words = Record<Language, string>

export const isLanguage = (value: unknown): value is Language =>
  (languages as readonly unknown[]).includes(value)

export interface PresetField {
  /** The key in the post's `meta`. */
  key: string
  label: Words
  kind: 'text' | 'date' | 'datetime' | 'email' | 'phone'
}

export interface PresetType {
  slug: string
  singular: Words
  plural: Words
  fields: readonly PresetField[]
  taxonomies: readonly string[]
  /** False for a type that takes no documents. */
  documents?: boolean
  /** A set of pictures, shown as a gallery. */
  photos?: boolean
  /** The archive's order, if not newest first. */
  order?: { by: 'title' } | { by: 'upcoming'; key: string; until?: string }
  /** A date field that lists show in place of the publishing date. */
  listDate?: string
}

export interface PresetTaxonomy {
  slug: string
  name: Words
  hierarchical: boolean
  postTypes: readonly string[]
  terms: readonly { slug: string; name: Words }[]
}

export interface PresetPage {
  slug: string
  title: Words
  /** Paragraphs to begin with, for the owner to replace. */
  body: readonly Words[]
}

export interface PresetShape {
  slug: string
  name: string
  version: string
  /** Raised when the starter gains something new. */
  starterVersion: number
  tagline: Words
  types: readonly PresetType[]
  taxonomies: readonly PresetTaxonomy[]
  pages: readonly PresetPage[]
  /** The main menu: a page of the starter, the list of one of its types, or of one of its terms. */
  menu: readonly ({ page: string } | { type: string } | { taxonomy: string; term: string })[]
  /** A name a writer may put on a post in place of the account's. */
  byline?: { key: string }
  /** The term that marks a post as breaking news. */
  alerts?: { taxonomy: string; term: string; withinHours: number }
}

/** The key in `meta` holding a post's documents. */
export const FILES_KEY = 'attachments'
export const MAX_FILES = 20
export const FILES_LABEL: Words = { en: 'Documents', dv: 'ލިޔެކިޔުންތައް' }

export interface PresetFile {
  url: string
  name: string
}

/** The key in `meta` holding a gallery's pictures. */
export const PHOTOS_KEY = 'photos'
export const MAX_PHOTOS = 100

export interface PresetPhoto {
  url: string
  alt: string
  /** A smaller copy for the grid. */
  thumb?: string | undefined
}

export const paragraphs = (body: readonly string[]): AstDoc => ({
  type: 'doc',
  content: body.map((text) => ({ type: 'paragraph', content: [{ type: 'text', text }] })),
})
