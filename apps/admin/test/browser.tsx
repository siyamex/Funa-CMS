import type { AdminPluginDefinition } from '@funa-cms/core-sdk/admin'
import { createMemoryHistory } from '@tanstack/react-router'
import { render } from '@testing-library/react'
import { withClientIp } from '../../server/src/client-ip'
import type { TestServer } from '../../server/test/helpers'
import { createAdminApi, type FetchLike } from '../src/api'
import { AdminApp } from '../src/app'

const ORIGIN = 'http://localhost:3000'

export interface BrowserOptions {
  /** Rewrites a JSON response body, to put the admin in states the test server can't easily reach. */
  rewrite?: (path: string, body: unknown) => unknown
}

/**
 * A browser's side of the conversation: it keeps cookies, sends the Origin header the way browsers do,
 * and hands each request to the server running in this process.
 */
export function createBrowser(server: TestServer, options: BrowserOptions = {}) {
  const cookies = new Map<string, string>()
  const ip = `10.9.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`

  const fetchImpl: FetchLike = async (input, init) => {
    const request = new Request(input, init)
    if (cookies.size > 0) {
      request.headers.set(
        'cookie',
        [...cookies].map(([name, value]) => `${name}=${value}`).join('; '),
      )
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      request.headers.set('origin', ORIGIN)
    }
    const response = await server.app.fetch(withClientIp(request, ip))

    for (const header of response.headers.getSetCookie()) {
      const [pair = '', ...attributes] = header.split(';')
      const separator = pair.indexOf('=')
      const name = pair.slice(0, separator).trim()
      const value = pair.slice(separator + 1).trim()
      const expired = attributes.some((attribute) => {
        const [key = '', setting = ''] = attribute.trim().split('=')
        if (key.toLowerCase() === 'max-age') return Number(setting) <= 0
        if (key.toLowerCase() === 'expires') return new Date(setting).getTime() <= Date.now()
        return false
      })
      if (expired || value === '') cookies.delete(name)
      else cookies.set(name, value)
    }

    const path = new URL(request.url).pathname
    if (options.rewrite && response.headers.get('content-type')?.includes('application/json')) {
      const body = options.rewrite(path, await response.json())
      const headers = new Headers(response.headers)
      headers.delete('content-length')
      return new Response(JSON.stringify(body), { status: response.status, headers })
    }
    return response
  }

  return { api: createAdminApi(ORIGIN, fetchImpl), cookies }
}

/** Renders the whole admin at `path`, as if the browser had opened it. */
export function openAdmin(
  browser: ReturnType<typeof createBrowser>,
  path = '/admin/',
  plugins: readonly AdminPluginDefinition[] = [],
) {
  const history = createMemoryHistory({ initialEntries: [path] })
  const view = render(<AdminApp api={browser.api} history={history} plugins={plugins} />)
  return { ...view, history }
}

/**
 * An element as a short HTML string, for asserting something is absent. Bun prints a failing element by
 * walking all of happy-dom's internals, which takes minutes, so tests compare this instead.
 */
export const htmlOf = (element: Element | null): string | null =>
  element ? element.outerHTML.slice(0, 500) : null
