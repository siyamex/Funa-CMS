/** Renders the public website: the Astro site, run beside this server or bound to it on Workers. */
export interface SiteRenderer {
  render(request: Request): Promise<Response>
}

/** Paths this server answers itself. Everything else readers ask for is the website's. */
const OWN_PREFIXES = ['/api/', '/admin/', '/media/']
const OWN_PATHS = new Set(['/api', '/admin', '/media', '/health', '/ready'])

export function isSitePath(method: string, path: string): boolean {
  if (method !== 'GET' && method !== 'HEAD') return false
  if (OWN_PATHS.has(path)) return false
  return !OWN_PREFIXES.some((prefix) => path.startsWith(prefix))
}

/** Headers worth passing to the site. Cookies stay behind: pages are public and the same for everyone. */
const FORWARDED_HEADERS = [
  'accept',
  'accept-language',
  'if-none-match',
  'if-modified-since',
  'user-agent',
  'x-of-client-ip',
] as const

/** Marks a request this server forwarded, so one that comes back is caught rather than looping. */
const HOP_HEADER = 'x-of-site-hop'

/**
 * The site as a separate process, such as `astro` running on port 4321 under Bun or Node. The address
 * the reader used is passed along, so the site can build absolute links that match it.
 */
export function createHttpSiteRenderer(
  siteUrl: string,
  fetchImpl: (input: URL, init: RequestInit) => Promise<Response> = fetch,
): SiteRenderer {
  let base: URL
  try {
    base = new URL(siteUrl)
  } catch {
    throw new Error(
      `SITE_URL must be an http or https URL, such as http://127.0.0.1:4321. Got "${siteUrl}".`,
    )
  }
  if (base.protocol !== 'http:' && base.protocol !== 'https:') {
    throw new Error(
      `SITE_URL must be an http or https URL, such as http://127.0.0.1:4321. Got "${siteUrl}".`,
    )
  }
  return {
    async render(request) {
      if (request.headers.has(HOP_HEADER)) {
        // SITE_URL points back at this server, which would forward to itself forever.
        console.error('[site] SITE_URL points at this server rather than the website')
        return new Response('SITE_URL points at the API server instead of the website.', {
          status: 508,
          headers: { 'content-type': 'text/plain; charset=utf-8' },
        })
      }
      const incoming = new URL(request.url)
      const target = new URL(`${incoming.pathname}${incoming.search}`, base)
      const headers = new Headers()
      for (const name of FORWARDED_HEADERS) {
        const value = request.headers.get(name)
        if (value !== null) headers.set(name, value)
      }
      headers.set('x-forwarded-host', incoming.host)
      headers.set('x-forwarded-proto', incoming.protocol.replace(':', ''))
      headers.set(HOP_HEADER, '1')
      try {
        const response = await fetchImpl(target, {
          method: request.method,
          headers,
          redirect: 'manual',
        })
        // Passed through as is, apart from headers that describe the hop rather than the page.
        const out = new Headers(response.headers)
        out.delete('connection')
        out.delete('keep-alive')
        out.delete('transfer-encoding')
        // fetch has already decompressed the body, so these would describe bytes that are gone.
        out.delete('content-encoding')
        out.delete('content-length')
        return new Response(request.method === 'HEAD' ? null : response.body, {
          status: response.status,
          statusText: response.statusText,
          headers: out,
        })
      } catch (error) {
        console.error('[site] The website could not be reached', error)
        return new Response('The website is not available right now.', {
          status: 502,
          headers: { 'content-type': 'text/plain; charset=utf-8', 'retry-after': '10' },
        })
      }
    },
  }
}
