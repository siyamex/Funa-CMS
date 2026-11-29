import { defineMiddleware } from 'astro:middleware'

/** Headers every page gets. Content comes sanitised from the API, so these are defence in depth. */
const SECURITY_HEADERS: Record<string, string> = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'x-frame-options': 'SAMEORIGIN',
}

export const onRequest = defineMiddleware(async (_context, next) => {
  const response = await next()
  // Some responses, such as redirects, have headers that can't be changed, so copy into a new one.
  const out = new Response(response.body, response)
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    if (!out.headers.has(name)) out.headers.set(name, value)
  }
  // Pages say so in a meta tag too, but some crawlers and tools read only the header.
  const type = out.headers.get('content-type')
  if (type?.startsWith('text/html') && !/charset=/i.test(type)) {
    out.headers.set('content-type', 'text/html; charset=utf-8')
  }
  return out
})
