import type { DatabaseHandle } from './adapters/types'

export interface ConnectOptions {
  url: string
  authToken?: string | undefined
}

export type UrlDriver = 'libsql' | 'postgres'

/**
 * Picks a driver from the URL scheme. Error messages only ever name the scheme, because the full URL
 * usually contains a password and these errors end up in logs.
 */
export function detectDriver(url: string): UrlDriver {
  if (url === ':memory:') return 'libsql'
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(url)?.[1]?.toLowerCase()
  switch (scheme) {
    case 'file':
    case 'libsql':
    case 'http':
    case 'https':
    case 'ws':
    case 'wss':
      return 'libsql'
    case 'postgres':
    case 'postgresql':
      return 'postgres'
    default:
      throw new Error(
        scheme
          ? `Unsupported database URL scheme "${scheme}:". Use file:, libsql: or postgres:.`
          : 'Database URL has no scheme. Use file:, libsql: or postgres:.',
      )
  }
}

/**
 * Connects from a URL, importing only the selected driver. D1 has no URL, so Workers call
 * `createD1Database` from `@funa-cms/db/adapters/d1` instead.
 */
export async function connect({ url, authToken }: ConnectOptions): Promise<DatabaseHandle> {
  if (detectDriver(url) === 'postgres') {
    const { createPostgresDatabase } = await import('./adapters/postgres')
    return createPostgresDatabase({ url })
  }
  const { createLibsqlDatabase } = await import('./adapters/libsql')
  return createLibsqlDatabase({ url, authToken })
}
