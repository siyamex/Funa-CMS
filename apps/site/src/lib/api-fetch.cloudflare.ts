import { env } from 'cloudflare:workers'

interface ServiceBinding {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>
}

/**
 * On Workers, the API is reached through the `API` service binding: a direct call to the other Worker
 * that never leaves Cloudflare, so it's fast and can't loop back through the public address. Only the
 * path of `API_URL` matters then. Without the binding, it falls back to fetching `API_URL`.
 */
export const apiFetch = (input: URL, init: RequestInit): Promise<Response> => {
  const binding = (env as Record<string, unknown>)['API'] as ServiceBinding | undefined
  return binding ? binding.fetch(input, init) : fetch(input, init)
}
