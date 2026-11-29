import type { ThemePage } from '@funa-cms/core-sdk'

/** The API didn't answer usefully. The reader gets a 503 and is asked to try again. */
export class SiteUnavailableError extends Error {
  override name = 'SiteUnavailableError'
}

const TIMEOUT_MS = 10_000

/** What the API says is at `path`, the path exactly as the reader sent it, percent-encoding and all. */
export async function loadPage(
  apiUrl: string,
  path: string,
  options: {
    commentPage?: number
    /** A preview link's token, to show the draft it shares. */
    preview?: string | undefined
    /** A signed look from the admin's Appearance screen, to show instead of the saved one. */
    stylePreview?: string | undefined
    fetch?: (input: URL, init: RequestInit) => Promise<Response>
  } = {},
): Promise<ThemePage> {
  const fetchImpl = options.fetch ?? ((input: URL, init: RequestInit) => fetch(input, init))
  const url = new URL('/api/site/page', apiUrl)
  url.searchParams.set('path', path)
  if (options.commentPage !== undefined && options.commentPage > 1) {
    url.searchParams.set('commentPage', String(options.commentPage))
  }
  if (options.preview !== undefined) url.searchParams.set('preview', options.preview)
  if (options.stylePreview !== undefined) url.searchParams.set('stylePreview', options.stylePreview)
  let response: Response
  try {
    response = await fetchImpl(url, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  } catch (error) {
    throw new SiteUnavailableError(`The API at ${url.origin} could not be reached`, {
      cause: error,
    })
  }
  if (!response.ok) {
    // Drain the body so the connection can be reused.
    await response.body?.cancel()
    throw new SiteUnavailableError(`The API answered ${response.status} for ${path}`)
  }
  try {
    return (await response.json()) as ThemePage
  } catch (error) {
    throw new SiteUnavailableError('The API sent something that is not JSON', { cause: error })
  }
}
