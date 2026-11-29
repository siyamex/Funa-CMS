/**
 * Videos a page can show from another site. Each is stored as its provider and the video's id, never
 * as an address, so the page only ever loads the provider's own player, from a fixed address.
 */
export const embedProviders = ['youtube', 'vimeo'] as const
export type EmbedProvider = (typeof embedProviders)[number]

export interface EmbedRef {
  provider: EmbedProvider
  id: string
}

const ID_PATTERNS: Record<EmbedProvider, RegExp> = {
  youtube: /^[A-Za-z0-9_-]{11}$/,
  vimeo: /^\d{1,12}$/,
}

export const isEmbedId = (provider: EmbedProvider, id: string): boolean =>
  ID_PATTERNS[provider].test(id)

/**
 * The player for a video, from the provider's privacy-respecting address: YouTube's that sets no
 * cookies until it's played, and Vimeo's with tracking off. Null for an id that isn't valid.
 */
export function embedPlayerUrl({ provider, id }: EmbedRef): string | null {
  if (!isEmbedId(provider, id)) return null
  return provider === 'youtube'
    ? `https://www.youtube-nocookie.com/embed/${id}`
    : `https://player.vimeo.com/video/${id}?dnt=1`
}

/**
 * The video an address shows, from any of the forms people paste: `youtube.com/watch?v=`, `youtu.be/`,
 * `/embed/`, `/shorts/`, `vimeo.com/123` and `player.vimeo.com/video/123`. Null for anything else.
 */
export function embedFromUrl(address: string): EmbedRef | null {
  let url: URL
  try {
    url = new URL(address.trim())
  } catch {
    return null
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
  const host = url.hostname.toLowerCase().replace(/^(?:www\.|m\.)/, '')
  const parts = url.pathname.split('/').filter(Boolean)
  const found = (provider: EmbedProvider, id: string | undefined | null): EmbedRef | null =>
    id && isEmbedId(provider, id) ? { provider, id } : null

  if (host === 'youtu.be') return found('youtube', parts[0])
  if (host === 'youtube.com' || host === 'youtube-nocookie.com' || host === 'music.youtube.com') {
    if (parts[0] === 'watch') return found('youtube', url.searchParams.get('v'))
    if (parts[0] === 'embed' || parts[0] === 'shorts' || parts[0] === 'live' || parts[0] === 'v') {
      return found('youtube', parts[1])
    }
    return null
  }
  if (host === 'vimeo.com')
    return found(
      'vimeo',
      parts.find((part) => /^\d+$/.test(part)),
    )
  if (host === 'player.vimeo.com' && parts[0] === 'video') return found('vimeo', parts[1])
  return null
}
