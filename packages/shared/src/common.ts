import { ulid } from 'ulid'
import { z } from 'zod'

/**
 * Primary keys are ULIDs: portable across SQLite and Postgres, safe to generate at the edge
 * without a database round trip, and time-sortable so inserts stay append-mostly in B-tree indexes.
 */
export const newId = (): string => ulid()

export const idSchema = z.ulid()

/**
 * Postgres refuses the null character in text and JSON, while SQLite stores it, so it would otherwise
 * save on one engine and crash on another. It never belongs in content anyway.
 */
export const textSchema = z.string().refine((value) => !value.includes('\0'), {
  error: 'Must not contain null characters',
})

/** Iterative, so it can safely look at input too deep for anything recursive. */
export function exceedsJsonDepth(root: unknown, limit: number): boolean {
  const stack: { value: unknown; depth: number }[] = [{ value: root, depth: 1 }]
  while (stack.length > 0) {
    const entry = stack.pop()
    if (!entry || typeof entry.value !== 'object' || entry.value === null) continue
    if (entry.depth > limit) return true
    for (const child of Object.values(entry.value)) {
      stack.push({ value: child, depth: entry.depth + 1 })
    }
  }
  return false
}

/** The same rule for arbitrary JSON. Iterative, so deep input can't overflow the stack. */
export function containsNullCharacter(root: unknown): boolean {
  const stack: unknown[] = [root]
  while (stack.length > 0) {
    const value = stack.pop()
    if (typeof value === 'string') {
      if (value.includes('\0')) return true
    } else if (typeof value === 'object' && value !== null) {
      if (Array.isArray(value)) {
        // A loop rather than spreading, because a huge array can exceed the argument limit.
        for (const item of value) stack.push(item)
      } else {
        for (const [key, child] of Object.entries(value)) {
          if (key.includes('\0')) return true
          stack.push(child)
        }
      }
    }
  }
  return false
}

export const textDirections = ['ltr', 'rtl'] as const
export type TextDirection = (typeof textDirections)[number]
export const textDirectionSchema = z.enum(textDirections)

/** BCP 47 language tag such as `en`, `ar-EG` or `zh-Hant-TW`. */
export const localeSchema = z
  .string()
  .min(2)
  .max(35)
  .regex(/^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/, 'Must be a BCP 47 language tag')

/**
 * Accepts a `Date` or an ISO 8601 string with an offset, and always yields a `Date`.
 * `z.coerce.date()` is avoided on purpose because it turns `null` into 1970-01-01.
 */
export const dateTimeSchema = z.union([
  z.date(),
  z.iso.datetime({ offset: true }).transform((value) => new Date(value)),
])

export const MAX_SLUG_LENGTH = 200

/**
 * Slugs are Unicode-aware so that Arabic, Hebrew, Bengali and CJK sites get native URLs.
 * Combining marks (`\p{M}`) are required for scripts such as Arabic and Devanagari.
 */
const SLUG_PATTERN = /^[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:-[\p{L}\p{M}\p{N}]+)*$/u

export const slugSchema = z
  .string()
  .max(MAX_SLUG_LENGTH)
  .regex(SLUG_PATTERN, 'Must contain only letters, numbers and single hyphens')
  .refine((value) => value === value.normalize('NFC'), 'Must be NFC normalized')
  .refine((value) => value === value.toLowerCase(), 'Must be lowercase')

/** Machine identifiers: post types, taxonomy keys, plugin and theme names. */
export const identifierSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*$/, 'Must be a lowercase identifier')

/**
 * Converts free text into a valid slug. Returns an empty string when nothing usable remains
 * (for example a title made only of punctuation), so the caller must supply a fallback.
 */
export function slugify(input: string): string {
  const slug = input
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, '-')
    .replace(/^[-\p{M}]+/u, '')
    .replace(/-+$/, '')
  if (slug.length <= MAX_SLUG_LENGTH) return slug

  // The limit counts UTF-16 units. Walk by code point so a surrogate pair is never split.
  let trimmed = ''
  for (const character of slug) {
    if (trimmed.length + character.length > MAX_SLUG_LENGTH) break
    trimmed += character
  }
  return trimmed.replace(/-+$/, '')
}

const SAFE_URL_SCHEMES = new Set(['http', 'https', 'mailto', 'tel'])

/**
 * True for http(s), mailto and tel URLs and for relative references. Browsers strip ASCII control
 * characters and whitespace when parsing a scheme, so `java\tscript:` must be treated as
 * `javascript:`. They are removed here before the scheme is compared.
 */
export function isSafeUrl(value: string): boolean {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are the target here.
  const compact = value.replace(/[\u0000- \u007f-\u009f]/g, '')
  const scheme = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(compact)?.[1]
  return scheme === undefined || SAFE_URL_SCHEMES.has(scheme.toLowerCase())
}

export const safeUrlSchema = z
  .string()
  .min(1)
  .max(2048)
  .refine(isSafeUrl, 'URL scheme is not allowed')
