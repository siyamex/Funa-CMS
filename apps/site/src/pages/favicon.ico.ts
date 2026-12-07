import type { APIRoute } from 'astro'

/**
 * Browsers ask for `/favicon.ico` when a page names no icon of its own. Answering "nothing here"
 * rather than "not found" keeps an error out of every such page's console, and saves drawing the
 * theme's not-found page for it. A site's icon, set under Settings, is named in the page and used
 * instead; a `public/favicon.ico` file is served before this.
 */
export const GET: APIRoute = () =>
  new Response(null, { status: 204, headers: { 'cache-control': 'public, max-age=86400' } })
