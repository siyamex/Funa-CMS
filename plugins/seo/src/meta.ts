import type { MetaTag } from '@funa-cms/core-sdk'
import type { SeoOptions } from './options'

/** What the filter is told about the page, as the `seo:metaTags` hook gives it. */
export interface PageContext {
  post: { title: string; meta: Record<string, unknown> } | null
  url: string
  route: string
}

const findMeta = (tags: readonly MetaTag[], key: string) =>
  tags.find(
    (tag): tag is Extract<MetaTag, { kind: 'meta' }> => tag.kind === 'meta' && tag.key === key,
  )

const meta = (attribute: 'name' | 'property', key: string, content: string): MetaTag => ({
  kind: 'meta',
  attribute,
  key,
  content,
})

/** An address made absolute on the page's own site, as sharing cards need. */
function absolute(address: string, pageUrl: string): string | null {
  if (address === '') return null
  try {
    return new URL(address, pageUrl).toString()
  } catch {
    return null
  }
}

/** The page's own name, taken from the title core wrote, which ends with ` – ` and the site's name. */
function pageName(title: string, siteName: string): string | null {
  const suffix = ` – ${siteName}`
  if (title.endsWith(suffix) && title.length > suffix.length) return title.slice(0, -suffix.length)
  return null
}

/**
 * The head of a page with the SEO plugin's settings applied: titles in the chosen style, a picture for
 * sharing where the page has none, the site's X handle, verification codes, who's behind the site on
 * the home page, and the lists search engines are asked to leave out. Titles a post set for itself are
 * left exactly as written.
 */
export function applySeo(
  tags: readonly MetaTag[],
  context: PageContext,
  options: SeoOptions,
): MetaTag[] {
  let next = [...tags]
  const siteName = findMeta(next, 'og:site_name')?.content ?? ''
  const own = context.post?.meta['seo']
  const ownTitle =
    own && typeof own === 'object' && typeof (own as { title?: unknown }).title === 'string'
      ? (own as { title: string }).title
      : ''

  // Titles in the chosen style.
  if (
    siteName &&
    ownTitle === '' &&
    (options.titleFormat !== 'page-site' || options.separator !== '–')
  ) {
    next = next.map((tag) => {
      if (tag.kind !== 'title') return tag
      const name = pageName(tag.text, siteName)
      if (name === null) return tag
      const text =
        options.titleFormat === 'page'
          ? name
          : options.titleFormat === 'site-page'
            ? `${siteName} ${options.separator} ${name}`
            : `${name} ${options.separator} ${siteName}`
      return { kind: 'title', text }
    })
  }

  // A picture for sharing, where the page has none.
  const image = absolute(options.defaultImage, context.url)
  if (image && !findMeta(next, 'og:image')) {
    next.push(meta('property', 'og:image', image))
    next = next.map((tag) =>
      tag.kind === 'meta' && tag.key === 'twitter:card'
        ? { ...tag, content: 'summary_large_image' }
        : tag,
    )
  }

  const handle = options.twitterHandle.replace(/^@/, '')
  if (handle && !findMeta(next, 'twitter:site'))
    next.push(meta('name', 'twitter:site', `@${handle}`))

  // Verification for search consoles: only on the home page, which is where they look.
  if (context.route === 'home') {
    const codes: [string, string][] = [
      ['google-site-verification', options.verification.google],
      ['msvalidate.01', options.verification.bing],
      ['yandex-verification', options.verification.yandex],
      ['p:domain_verify', options.verification.pinterest],
    ]
    for (const [key, value] of codes) if (value) next.push(meta('name', key, value))

    const { identity } = options
    if (identity.kind !== 'none' && identity.name) {
      const origin = new URL(context.url).origin
      const logo = absolute(identity.logo, context.url)
      next.push({
        kind: 'jsonld',
        data: {
          '@context': 'https://schema.org',
          '@type': identity.kind,
          name: identity.name,
          url: `${origin}/`,
          ...(logo ? { [identity.kind === 'Person' ? 'image' : 'logo']: logo } : {}),
          ...(identity.profiles.length > 0 ? { sameAs: identity.profiles } : {}),
        },
      })
    }
  }

  // Lists search engines are asked to leave out: they still follow the links, to the posts.
  const paged = /\/page\/\d+\/?$/.test(new URL(context.url).pathname)
  const hide =
    (options.noindex.search && context.route === 'search') ||
    (options.noindex.authors && context.route === 'author') ||
    (options.noindex.terms && context.route === 'term') ||
    (options.noindex.paged && paged && context.route !== 'post')
  if (hide) {
    const robots = findMeta(next, 'robots')
    // A page already kept out stays as strict as it is.
    if (!robots) next.push(meta('name', 'robots', 'noindex, follow'))
  }
  return next
}
