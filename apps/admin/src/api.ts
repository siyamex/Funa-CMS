import { type ApiErrorBody, createApiClient } from '@funa-cms/server/rpc'

/** Every failed request, whether the API refused it or the network failed. */
export class ApiRequestError extends Error {
  override name = 'ApiRequestError'

  constructor(
    /** 0 when the server couldn't be reached at all. */
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message)
  }
}

export interface AdminApi {
  /** Typed from the server's own routes, so a renamed field fails the admin's typecheck. */
  client: ReturnType<typeof createApiClient>
  /** For the few endpoints outside the typed client, such as Better-Auth's. */
  request(path: string, init?: RequestInit): Promise<Response>
}

/**
 * The admin always talks to its own origin: the server serves it under /admin/ beside the API, and the
 * dev server proxies. Tests pass a `fetch` that calls the server in-process.
 */
export function createAdminApi(
  baseUrl: string,
  fetchImpl: FetchLike = (input, init) => fetch(input, init),
): AdminApi {
  const send: FetchLike = async (input, init) => {
    try {
      return await fetchImpl(input, { credentials: 'same-origin', ...init })
    } catch (error) {
      throw new ApiRequestError(0, 'network_error', 'The server could not be reached', error)
    }
  }
  return {
    // Bun's `typeof fetch` adds a `preconnect` method that the client never calls.
    client: createApiClient(baseUrl, { fetch: send as typeof fetch }),
    request: (path, init) => send(new URL(path, baseUrl).href, init),
  }
}

/** Just the call signature of `fetch`, which is all the admin needs and tests can supply. */
export type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

/** Our API wraps errors as `{ error: { code, message } }`. Better-Auth answers `{ code, message }`. */
export async function errorFrom(response: Response): Promise<ApiRequestError> {
  let body: unknown = null
  try {
    body = await response.json()
  } catch {
    // Not JSON, such as a proxy's error page. Described by its status below.
  }
  const wrapped = (body as Partial<ApiErrorBody> | null)?.error
  const bare = body as { code?: unknown; message?: unknown } | null
  const code =
    wrapped?.code ?? (typeof bare?.code === 'string' ? bare.code : `http_${response.status}`)
  const message =
    wrapped?.message ??
    (typeof bare?.message === 'string' && bare.message ? bare.message : response.statusText) ??
    'The request failed'
  return new ApiRequestError(
    response.status,
    code,
    message || 'The request failed',
    wrapped?.details,
  )
}

interface JsonResponse {
  ok: boolean
  status: number
  json(): Promise<unknown>
}

/** Awaits a typed client call, returning its JSON body or throwing an `ApiRequestError`. */
export async function call<R extends JsonResponse>(
  request: Promise<R>,
): Promise<Awaited<ReturnType<R['json']>>> {
  const response = await request
  if (!response.ok) throw await errorFrom(response as unknown as Response)
  if (response.status === 204) return undefined as Awaited<ReturnType<R['json']>>
  return (await response.json()) as Awaited<ReturnType<R['json']>>
}

/** For Better-Auth's endpoints, which aren't part of the typed client. */
export async function authRequest(api: AdminApi, path: string, body: unknown): Promise<void> {
  const response = await api.request(`/api/auth/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!response.ok) throw await errorFrom(response)
  await response.body?.cancel()
}

export const signIn = (api: AdminApi, email: string, password: string) =>
  authRequest(api, 'sign-in/email', { email, password, rememberMe: true })

export const signOut = (api: AdminApi) => authRequest(api, 'sign-out', {})

/** A message for people, from any error a request can throw. */
export function describeError(error: unknown): string {
  if (error instanceof ApiRequestError) {
    if (error.status === 429) return 'Too many attempts. Wait a minute and try again.'
    return error.message
  }
  return 'Something went wrong. Try again.'
}
