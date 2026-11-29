/**
 * The page builder's interactive elements: tabs, accordions, a slider, icons, social links, maps and
 * audio. As with the layout blocks, every setting is a name from a short list or a value checked here,
 * so the renderer can draw them without trusting what a document says.
 */

/** Tabs, accordion items and slides each have a short label of plain text. */
export const MAX_ITEM_LABEL = 120
export const MAX_TABS = 12
export const MAX_ACCORDION_ITEMS = 50
export const MAX_SLIDES = 30
export const MAX_SOCIAL_LINKS = 20

/** The heading level of each tab's label, for when the tabs can't show as tabs. */
export const tabHeadingLevels = [2, 3, 4] as const

/** A slide's shape: wide (16:9), standard (4:3), square, or each image as it is. */
export const sliderAspects = ['wide', 'standard', 'square', 'natural'] as const
export type SliderAspect = (typeof sliderAspects)[number]

export const iconSizes = ['small', 'medium', 'large', 'xlarge'] as const
export type IconSize = (typeof iconSizes)[number]

/** The icons the renderer can draw, from its own set, by name. */
export const iconNames = [
  'check',
  'x',
  'plus',
  'minus',
  'arrow-right',
  'arrow-left',
  'chevron-right',
  'star',
  'heart',
  'sparkle',
  'award',
  'phone',
  'mail',
  'chat',
  'map-pin',
  'globe',
  'home',
  'clock',
  'calendar',
  'user',
  'users',
  'info',
  'alert',
  'search',
  'lock',
  'shield',
  'sun',
  'moon',
  'leaf',
  'coffee',
  'gift',
  'camera',
  'music',
  'play',
  'download',
  'link',
  'cart',
  'truck',
] as const
export type IconName = (typeof iconNames)[number]

export const isIconName = (value: unknown): value is IconName =>
  typeof value === 'string' && (iconNames as readonly string[]).includes(value)

/** The places a social link can point, each drawn with its own mark. */
export const socialNetworks = [
  { id: 'facebook', label: 'Facebook' },
  { id: 'instagram', label: 'Instagram' },
  { id: 'x', label: 'X' },
  { id: 'linkedin', label: 'LinkedIn' },
  { id: 'youtube', label: 'YouTube' },
  { id: 'tiktok', label: 'TikTok' },
  { id: 'github', label: 'GitHub' },
  { id: 'mastodon', label: 'Mastodon' },
  { id: 'bluesky', label: 'Bluesky' },
  { id: 'threads', label: 'Threads' },
  { id: 'pinterest', label: 'Pinterest' },
  { id: 'whatsapp', label: 'WhatsApp' },
  { id: 'telegram', label: 'Telegram' },
  { id: 'email', label: 'Email' },
  { id: 'rss', label: 'RSS feed' },
  { id: 'website', label: 'Website' },
] as const
export type SocialNetwork = (typeof socialNetworks)[number]['id']

export const isSocialNetwork = (value: unknown): value is SocialNetwork =>
  typeof value === 'string' && socialNetworks.some((network) => network.id === value)

export const socialLabel = (network: SocialNetwork): string =>
  socialNetworks.find((each) => each.id === network)?.label ?? network

/** How social links show: their marks alone, or each in a circle. */
export const socialShapes = ['plain', 'circle'] as const

// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are the target here.
const CONTROL = /[\u0000-\u001f\u007f-\u009f\s]/

/**
 * Whether a social link's address can be used: a web address for every network but email, which takes
 * `mailto:`, and a feed may also be a path on the site, such as `/feed`.
 */
export function isSocialUrl(network: SocialNetwork, url: string): boolean {
  if (url.length === 0 || url.length > 2048 || CONTROL.test(url)) return false
  if (network === 'email') return /^mailto:[^@\s]+@[^@\s]+$/i.test(url)
  if (network === 'rss' && /^\/(?!\/)/.test(url)) return true
  try {
    const parsed = new URL(url)
    return (parsed.protocol === 'https:' || parsed.protocol === 'http:') && parsed.hostname !== ''
  } catch {
    return false
  }
}

/** The links of a social links element that can be drawn, in order, at most the limit. */
export function socialLinksOf(value: unknown): { network: SocialNetwork; url: string }[] {
  if (!Array.isArray(value)) return []
  const links: { network: SocialNetwork; url: string }[] = []
  for (const item of value) {
    if (links.length >= MAX_SOCIAL_LINKS) break
    if (typeof item !== 'object' || item === null) continue
    const { network, url } = item as { network?: unknown; url?: unknown }
    if (isSocialNetwork(network) && typeof url === 'string' && isSocialUrl(network, url.trim())) {
      links.push({ network, url: url.trim() })
    }
  }
  return links
}

// ---------------------------------------------------------------------------------------------------
// Maps
// ---------------------------------------------------------------------------------------------------

export const mapHeights = ['small', 'medium', 'large'] as const
export const MIN_MAP_ZOOM = 2
export const MAX_MAP_ZOOM = 19
export const DEFAULT_MAP_ZOOM = 15
/** Beyond this the map's projection runs out. */
const MAX_LATITUDE = 85

export interface MapPlace {
  lat: number
  lon: number
  zoom: number
}

const inRange = (value: number, min: number, max: number) =>
  Number.isFinite(value) && value >= min && value <= max

/** A place a map element can show, from its settings, or null when they aren't one. */
export function mapPlaceOf(attrs: Record<string, unknown> | undefined): MapPlace | null {
  const lat = attrs?.['lat']
  const lon = attrs?.['lon']
  const zoom = attrs?.['zoom']
  if (typeof lat !== 'number' || typeof lon !== 'number') return null
  if (!inRange(lat, -MAX_LATITUDE, MAX_LATITUDE) || !inRange(lon, -180, 180)) return null
  const level =
    typeof zoom === 'number' && Number.isInteger(zoom) && inRange(zoom, MIN_MAP_ZOOM, MAX_MAP_ZOOM)
      ? zoom
      : DEFAULT_MAP_ZOOM
  return { lat, lon, zoom: level }
}

const coordinate = (value: number) => String(Math.round(value * 100_000) / 100_000)

/**
 * A place from what an author pastes: coordinates such as `51.5072, -0.1276`, or a link to the place
 * on OpenStreetMap or Google Maps. Null when there's no place in it.
 */
export function parseMapPlace(text: string): MapPlace | null {
  const value = text.trim()
  const place = (lat: string, lon: string, zoom?: string) => {
    const result = mapPlaceOf({
      lat: Number(lat),
      lon: Number(lon),
      ...(zoom === undefined ? {} : { zoom: Math.round(Number(zoom)) }),
    })
    return result
  }
  const number = '(-?\\d{1,3}(?:\\.\\d+)?)'
  const plain = new RegExp(`^${number}\\s*[,\\s]\\s*${number}$`).exec(value)
  if (plain) return place(plain[1] as string, plain[2] as string)
  // OpenStreetMap: #map=15/51.5072/-0.1276, or ?mlat=…&mlon=…
  const osm = new RegExp(`[#&]map=(\\d{1,2}(?:\\.\\d+)?)/${number}/${number}`).exec(value)
  if (osm) return place(osm[2] as string, osm[3] as string, osm[1])
  const marker = new RegExp(`[?&]mlat=${number}&mlon=${number}`).exec(value)
  if (marker) return place(marker[1] as string, marker[2] as string)
  // Google Maps: /@51.5072,-0.1276,15z, or ?q=51.5072,-0.1276
  const google = new RegExp(`@${number},${number}(?:,(\\d{1,2}(?:\\.\\d+)?)z)?`).exec(value)
  if (google) return place(google[1] as string, google[2] as string, google[3])
  const query = new RegExp(`[?&](?:q|query|ll)=${number}(?:,|%2C)${number}`, 'i').exec(value)
  if (query) return place(query[1] as string, query[2] as string)
  return null
}

/**
 * OpenStreetMap's embeddable map around a place, with a marker on it. The area is worked out from the
 * zoom level for a map about 800 by 400 pixels; the map itself fills whatever space it's given.
 */
export function mapEmbedUrl({ lat, lon, zoom }: MapPlace): string {
  const degreesPerPixel = 360 / (256 * 2 ** zoom)
  const lonSpan = 800 * degreesPerPixel
  const latSpan = 400 * degreesPerPixel * Math.cos((lat * Math.PI) / 180)
  const box = [lon - lonSpan / 2, lat - latSpan / 2, lon + lonSpan / 2, lat + latSpan / 2]
    .map(coordinate)
    .join(',')
  const params = new URLSearchParams({
    bbox: box,
    layer: 'mapnik',
    marker: `${coordinate(lat)},${coordinate(lon)}`,
  })
  return `https://www.openstreetmap.org/export/embed.html?${params}`
}

/** The same place on OpenStreetMap's own site, for a link to the full map. */
export function mapLinkUrl({ lat, lon, zoom }: MapPlace): string {
  const at = `${coordinate(lat)}/${coordinate(lon)}`
  return `https://www.openstreetmap.org/?mlat=${coordinate(lat)}&mlon=${coordinate(lon)}#map=${zoom}/${at}`
}

/** Where maps come from, for the admin's content security policy. */
export const MAP_ORIGIN = 'https://www.openstreetmap.org'
