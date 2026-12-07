import type { MetaTag } from '@funa-cms/core-sdk'
import type { Post } from '@funa-cms/db'
import type { CommonQueries } from '@funa-cms/db/common'
import { pagedPath, type SettingsValue } from '@funa-cms/shared'
import { eq } from 'drizzle-orm'
import type { Runtime } from '../runtime'
import { publicImage } from './media'
import type { SiteImage, SiteRoute } from './site'

/** About what search results show before cutting a description off. */
const DESCRIPTION_LENGTH = 160
/** The width social sites ask for in shared links' images. */
const SOCIAL_IMAGE_WIDTH = 1200

/**
 * The site's public origin, from its address setting. Addresses here always start at the root, which is
 * where the server answers them, so any path in the setting is left out.
 */
export function siteOrigin(siteUrl: string): string {
  try {
    return new URL(siteUrl).origin
  } catch {
    return 'http://localhost'
  }
}

export const absoluteUrl = (origin: string, path: string): string =>
  /^https?:\/\//i.test(path) ? path : `${origin}${path.startsWith('/') ? '' : '/'}${path}`

const ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&nbsp;': ' ',
}

/** The words of a piece of HTML, for a description when the post has no excerpt. */
export function textOf(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(?:amp|lt|gt|quot|#39|nbsp);/g, (entity) => ENTITIES[entity] ?? entity)
    .replace(/\s+/g, ' ')
    .trim()
}

/** Cut at a word near `length`, with an ellipsis when anything was cut. */
export function summarize(text: string, length = DESCRIPTION_LENGTH): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (clean.length <= length) return clean
  const cut = clean.slice(0, length - 1)
  const space = cut.lastIndexOf(' ')
  return `${(space > length / 2 ? cut.slice(0, space) : cut).replace(/[\s.,;:!?-]+$/, '')}…`
}

/** OpenGraph writes locales as `language_TERRITORY`, such as `fr_CA`, where the web uses `fr-CA`. */
export function openGraphLocale(locale: string): string {
  const [language = 'en', ...rest] = locale.split(/[-_]/)
  const region = rest.find((part) => /^[A-Za-z]{2}$|^\d{3}$/.test(part))
  return region ? `${language.toLowerCase()}_${region.toUpperCase()}` : language.toLowerCase()
}

/**
 * The copy of an image to show in shared links: a format every social site reads (not AVIF), as close
 * to 1200 pixels wide as there is, else the original.
 */
export function socialImage(image: SiteImage): {
  url: string
  width: number | null
  height: number | null
} {
  const usable = image.variants.filter(
    (variant) => variant.format !== 'avif' && variant.width >= 600,
  )
  const best = usable.sort(
    (a, b) => Math.abs(a.width - SOCIAL_IMAGE_WIDTH) - Math.abs(b.width - SOCIAL_IMAGE_WIDTH),
  )[0]
  return best
    ? { url: best.url, width: best.width, height: best.height }
    : { url: image.url, width: image.width, height: image.height }
}

const meta = (attribute: 'name' | 'property', key: string, content: string): MetaTag => ({
  kind: 'meta',
  attribute,
  key,
  content,
})

/** The feed for a listing's address: `/feed` for the whole site, `/category/news/feed` for a term. */
export const feedPathFor = (basePath: string): string =>
  basePath === '/' ? '/feed' : `${basePath.replace(/\/+$/, '')}/feed`

interface HeadInput {
  runtime: Runtime
  queries: CommonQueries
  site: SettingsValue<'site.general'>
  route: SiteRoute
  /** The address asked for, for pages that aren't anywhere else, such as a 404. */
  path: string
  /** The site's icon, for browser tabs, bookmarks and home screens. */
  icon?: { url: string; type: string } | null
}

/**
 * Everything for a page's `<head>`, before plugins see it. Plugins change it through `seo:metaTags`,
 * whose output is checked against the tag schema before it reaches the theme.
 */
export async function headFor({
  runtime,
  queries,
  site,
  route,
  path,
  icon = null,
}: HeadInput): Promise<MetaTag[]> {
  if (route.kind === 'redirect') return []
  const origin = siteOrigin(site.url)
  const titled = (title: string) => `${title} – ${site.title}`
  const tags: MetaTag[] = []
  let title = site.title
  let ogTitle = site.title
  let description = ''
  let canonical: string | null = absoluteUrl(origin, path)
  let noIndex = site.discourageSearchEngines
  let ogType = 'website'
  let image: ReturnType<typeof socialImage> & { alt: string } = {
    url: '',
    width: null,
    height: null,
    alt: '',
  }
  let post: Post | null = null
  const extra: MetaTag[] = []
  const feeds = ['/feed']

  switch (route.kind) {
    case 'home': {
      const { page } = route.listing
      title =
        page > 1
          ? titled(`Page ${page}`)
          : site.tagline
            ? `${site.title} – ${site.tagline}`
            : site.title
      description = site.tagline
      canonical = absoluteUrl(origin, pagedPath('/', page))
      extra.push({
        kind: 'jsonld',
        data: {
          '@context': 'https://schema.org',
          '@type': 'WebSite',
          name: site.title,
          url: `${origin}/`,
          ...(site.tagline ? { description: site.tagline } : {}),
        },
      })
      break
    }
    case 'search': {
      // Results change all the time and any words can be searched for, so they stay out of search
      // engines.
      const name = route.query ? `Search results for “${route.query}”` : 'Search'
      ogTitle = name
      title = titled(route.listing.page > 1 ? `${name}, page ${route.listing.page}` : name)
      canonical = null
      noIndex = true
      break
    }
    case 'term':
    case 'author':
    case 'archive': {
      const name =
        route.kind === 'term'
          ? route.term.name
          : route.kind === 'author'
            ? route.author.name
            : route.postType.plural
      const { page, basePath } = route.listing
      ogTitle = name
      title = titled(page > 1 ? `${name}, page ${page}` : name)
      description = route.kind === 'term' ? (route.term.description ?? '') : ''
      canonical = absoluteUrl(origin, pagedPath(basePath, page))
      if (route.kind !== 'archive') feeds.push(feedPathFor(basePath))
      break
    }
    case 'post': {
      const { post: sitePost } = route
      const [row] = await queries.db
        .select()
        .from(queries.schema.posts)
        .where(eq(queries.schema.posts.id, sitePost.id))
      post = row ?? null
      const seo = sitePost.seo
      const name = sitePost.title || 'Untitled'
      ogTitle = seo?.title || name
      title = seo?.title || titled(name)
      description = seo?.description || sitePost.excerpt || summarize(textOf(sitePost.contentHtml))
      // Only a web address or a path can be canonical; anything else falls back to the post's own.
      const chosenCanonical =
        seo?.canonicalUrl && /^(?:https?:\/\/|\/(?!\/))/i.test(seo.canonicalUrl)
          ? seo.canonicalUrl
          : null
      canonical = absoluteUrl(origin, chosenCanonical ?? sitePost.path ?? path)
      if (seo?.noIndex) noIndex = true
      ogType = sitePost.type === 'post' ? 'article' : 'website'

      // A chosen sharing image, else the featured image.
      const ogImageId = (post?.meta as { seo?: { ogImageId?: string } } | null)?.seo?.ogImageId
      const [chosen] = ogImageId
        ? await queries.db
            .select()
            .from(queries.schema.media)
            .where(eq(queries.schema.media.id, ogImageId))
        : []
      const picture = publicImage(runtime.config, chosen) ?? sitePost.featuredImage
      if (picture) image = { ...socialImage(picture), alt: picture.alt }

      if (sitePost.type === 'post') {
        if (sitePost.publishedAt) {
          extra.push(meta('property', 'article:published_time', sitePost.publishedAt.toISOString()))
        }
        extra.push(meta('property', 'article:modified_time', sitePost.updatedAt.toISOString()))
        for (const term of sitePost.terms) {
          extra.push(
            meta(
              'property',
              term.taxonomy === 'category' ? 'article:section' : 'article:tag',
              term.name,
            ),
          )
        }
      }
      extra.push({
        kind: 'jsonld',
        data: {
          '@context': 'https://schema.org',
          '@type': sitePost.type === 'post' ? 'BlogPosting' : 'WebPage',
          headline: ogTitle,
          url: canonical,
          mainEntityOfPage: canonical,
          ...(description ? { description } : {}),
          ...(sitePost.publishedAt ? { datePublished: sitePost.publishedAt.toISOString() } : {}),
          dateModified: sitePost.updatedAt.toISOString(),
          ...(sitePost.author
            ? {
                author: {
                  '@type': 'Person',
                  name: sitePost.author.name,
                  ...(sitePost.author.path
                    ? { url: absoluteUrl(origin, sitePost.author.path) }
                    : {}),
                },
              }
            : {}),
          ...(image.url ? { image: absoluteUrl(origin, image.url) } : {}),
          inLanguage: sitePost.locale ?? site.locale,
        },
      })
      break
    }
    case 'notFound': {
      title = titled('Page not found')
      ogTitle = 'Page not found'
      // A 404 has no address of its own to point search engines at.
      canonical = null
      noIndex = true
      break
    }
  }

  tags.push({ kind: 'title', text: title })
  if (description) tags.push(meta('name', 'description', description))
  if (noIndex) {
    tags.push(
      meta('name', 'robots', site.discourageSearchEngines ? 'noindex, nofollow' : 'noindex'),
    )
  }
  if (canonical) tags.push({ kind: 'link', rel: 'canonical', href: canonical })
  if (icon) {
    tags.push({ kind: 'link', rel: 'icon', href: icon.url, type: icon.type })
    // Phones' home screens take PNG or JPEG only.
    if (icon.type === 'image/png' || icon.type === 'image/jpeg') {
      tags.push({ kind: 'link', rel: 'apple-touch-icon', href: icon.url })
    }
  }

  tags.push(meta('property', 'og:site_name', site.title))
  tags.push(meta('property', 'og:title', ogTitle))
  tags.push(meta('property', 'og:type', ogType))
  if (canonical) tags.push(meta('property', 'og:url', canonical))
  if (description) tags.push(meta('property', 'og:description', description))
  tags.push(meta('property', 'og:locale', openGraphLocale(site.locale)))
  if (image.url) {
    tags.push(meta('property', 'og:image', absoluteUrl(origin, image.url)))
    if (image.width) tags.push(meta('property', 'og:image:width', String(image.width)))
    if (image.height) tags.push(meta('property', 'og:image:height', String(image.height)))
    if (image.alt) tags.push(meta('property', 'og:image:alt', image.alt))
  }
  tags.push(meta('name', 'twitter:card', image.url ? 'summary_large_image' : 'summary'))
  for (const feed of feeds) {
    tags.push({
      kind: 'link',
      rel: 'alternate',
      type: 'application/rss+xml',
      href: absoluteUrl(origin, feed),
    })
  }
  tags.push(...extra)

  return runtime.hooks.applyFilters('seo:metaTags', tags, {
    post,
    url: canonical ?? absoluteUrl(origin, path),
    locale: site.locale,
    route: route.kind,
  })
}
