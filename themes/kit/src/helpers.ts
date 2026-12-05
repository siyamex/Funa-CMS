/**
 * Small pieces the kit's components share: a site's initials for its mark, and a steady colour and
 * pattern for a post without a picture, worked out from its title so the same post always looks the
 * same, and neighbouring posts look different.
 */

/** Up to two letters for a mark: the first of the first two words, or the first two of one word. */
export function initialsOf(text: string): string {
  const words = text
    .trim()
    .split(/[\s\-_.]+/u)
    .filter((word) => /[\p{L}\p{N}]/u.test(word))
  const letters = (word: string) => [...word].filter((char) => /[\p{L}\p{N}]/u.test(char))
  if (words.length === 0) return '·'
  if (words.length === 1)
    return (
      letters(words[0] ?? '')
        .slice(0, 2)
        .join('')
        .toUpperCase() || '·'
    )
  return words
    .slice(0, 2)
    .map((word) => letters(word)[0] ?? '')
    .join('')
    .toUpperCase()
}

/** A number from a string that's the same every time for the same string (FNV-1a). */
export function hashOf(text: string): number {
  let hash = 0x811c9dc5
  for (const char of text) {
    hash ^= char.codePointAt(0) ?? 0
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

/** The patterns a cover without a picture can wear. */
export const coverPatterns = ['aurora', 'rings', 'grid', 'waves', 'stripes', 'dots'] as const
export type CoverPattern = (typeof coverPatterns)[number]

/** A cover's look: a pattern, and an angle and hue shift that set it apart from its neighbours. */
export function coverLook(seed: string): { pattern: CoverPattern; turn: number; shift: number } {
  const hash = hashOf(seed)
  return {
    pattern: coverPatterns[hash % coverPatterns.length] as CoverPattern,
    turn: (hash >>> 4) % 360,
    shift: ((hash >>> 12) % 120) - 60,
  }
}

/** "5 min read", for a card or a post's details. */
export const readingLabel = (minutes: number): string => `${Math.max(1, minutes)} min read`

/** A post's address on the web, for sharing. */
export function absoluteUrl(siteUrl: string, path: string): string {
  return `${siteUrl.replace(/\/+$/, '')}${path.startsWith('/') ? path : `/${path}`}`
}

/**
 * A menu link whose label or address matches, searched through nested items too, for a theme's call
 * to action: the site's Contact page, say. Null when the site has no such link.
 */
export function findMenuLink(
  items: readonly { label: string; href: string; children: readonly unknown[] }[],
  pattern: RegExp,
): { label: string; href: string } | null {
  for (const item of items) {
    if (pattern.test(item.label) || pattern.test(item.href)) {
      return { label: item.label, href: item.href }
    }
    const inner = findMenuLink(
      item.children as { label: string; href: string; children: readonly unknown[] }[],
      pattern,
    )
    if (inner) return inner
  }
  return null
}

/** Posts grouped by their main category, in the order categories first appear, for sectioned fronts. */
export function byCategory<T extends { category: { name: string; path: string } | null }>(
  items: readonly T[],
): { name: string; path: string; items: T[] }[] {
  const groups = new Map<string, { name: string; path: string; items: T[] }>()
  for (const item of items) {
    if (!item.category) continue
    const group = groups.get(item.category.path) ?? { ...item.category, items: [] }
    group.items.push(item)
    groups.set(item.category.path, group)
  }
  return [...groups.values()]
}
