import { themeSummary } from '@funa-cms/core-sdk'
import type { APIRoute } from 'astro'
import { themes } from '../themes'

/**
 * The installed themes, for the admin's Appearance settings. Themes are installed in this app, so it's
 * the one that knows. Public, as it says no more than the pages' own markup does.
 */
export const GET: APIRoute = () =>
  Response.json({ themes: themes.map(themeSummary) }, { headers: { 'cache-control': 'no-cache' } })
