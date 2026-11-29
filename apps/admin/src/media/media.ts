import type { InferResponseType } from '@funa-cms/server/rpc'
import type { Actor, MediaKind } from '@funa-cms/shared'
import { useInfiniteQuery } from '@tanstack/react-query'
import { type AdminApi, ApiRequestError, call } from '../api'
import { hasCapability, type Me } from '../queries'

type Client = AdminApi['client']
export type MediaItem = InferResponseType<Client['api']['media'][':id']['$get'], 200>

export const kindLabels: Record<MediaKind, string> = {
  image: 'Images',
  video: 'Video',
  audio: 'Audio',
  document: 'Documents',
}

/** Anyone who can upload, and editors, may browse the library. Contributors can't. */
export const canBrowseMedia = (me: Pick<Me, 'capabilities'>) =>
  hasCapability(me, 'media.upload') || hasCapability(me, 'media.edit.any')

export const actorOf = (me: Pick<Me, 'id' | 'role'>): Actor => ({ id: me.id, role: me.role })

/** Bytes for people: 1.2 MB, 340 KB. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB']
  let value = bytes / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${value.toFixed(value < 10 ? 1 : 0)} ${units[unit]}`
}

interface Rendition {
  url: string
  width: number | null
  height: number | null
}

/**
 * The smallest WebP copy at least `width` wide, for thumbnails. WebP rather than AVIF because every
 * browser that runs the admin shows it. Falls back to the original, such as for a GIF.
 */
export function thumbnailOf(item: MediaItem, width = 320): Rendition {
  const webp = item.variants
    .filter((variant) => variant.format === 'webp')
    .sort((a, b) => a.width - b.width)
  const fit = webp.find((variant) => variant.width >= width) ?? webp.at(-1)
  return fit ? fit : { url: item.url, width: item.width, height: item.height }
}

/**
 * What a post should show: the largest WebP copy, which the default settings cap at 1920 pixels, so a
 * 40-megapixel original is never sent to readers. The original when there are no copies.
 */
export function imageForPost(item: MediaItem): Rendition {
  const largest = item.variants
    .filter((variant) => variant.format === 'webp')
    .sort((a, b) => b.width - a.width)[0]
  return largest ?? { url: item.url, width: item.width, height: item.height }
}

export interface MediaFilters {
  kind?: MediaKind | undefined
  search?: string | undefined
  mine?: boolean | undefined
}

const PAGE_SIZE = 30

export function useMediaList(api: AdminApi, me: Me | null | undefined, filters: MediaFilters) {
  return useInfiniteQuery({
    queryKey: ['media-list', filters.kind ?? null, filters.search ?? null, filters.mine ?? false],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      call(
        api.client.api.media.$get({
          query: {
            limit: String(PAGE_SIZE),
            ...(filters.kind ? { kind: filters.kind } : {}),
            ...(filters.search ? { search: filters.search } : {}),
            ...(filters.mine ? { uploadedBy: 'me' } : {}),
            ...(pageParam ? { cursor: pageParam } : {}),
          },
        }),
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    enabled: !!me && canBrowseMedia(me),
  })
}

/** Uploads one file. The typed client can't describe the multipart body, so this builds it. */
export async function uploadMedia(
  api: AdminApi,
  file: File,
  fields: { altText?: string } = {},
): Promise<MediaItem> {
  const form = new FormData()
  form.append('file', file, file.name)
  if (fields.altText) form.append('altText', fields.altText)
  const response = await api.request('/api/media', { method: 'POST', body: form })
  if (!response.ok) {
    let body: { error?: { code?: string; message?: string } } = {}
    try {
      body = (await response.json()) as typeof body
    } catch {
      // Described by its status below.
    }
    const message =
      response.status === 413 && body.error?.code === 'body_too_large'
        ? 'The file is too large'
        : (body.error?.message ?? 'The upload failed')
    throw new ApiRequestError(
      response.status,
      body.error?.code ?? `http_${response.status}`,
      message,
    )
  }
  return (await response.json()) as MediaItem
}
