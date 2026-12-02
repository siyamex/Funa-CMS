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

/**
 * Starts signing in with a service, or connecting one to the account signed in, and returns the
 * service's page to send the browser to. Each URL is a path on this site; the server refuses others.
 */
export async function socialRedirect(
  api: AdminApi,
  action: 'sign-in/social' | 'link-social',
  body: { provider: string; callbackURL: string; errorCallbackURL: string },
): Promise<string> {
  const response = await api.request(`/api/auth/${action}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...body, disableRedirect: true }),
  })
  if (!response.ok) throw await errorFrom(response)
  const { url } = (await response.json()) as { url?: unknown }
  if (typeof url !== 'string' || !/^https:\/\//.test(url)) {
    throw new ApiRequestError(502, 'no_redirect', 'The sign-in service didn’t answer. Try again.')
  }
  return url
}

/** What went wrong signing in with a service, from the code it sends back, said plainly. */
export function socialSignInProblem(code: string, service: string): string {
  switch (code) {
    case 'signup_disabled':
      return `There’s no account here for your ${service} address, and this site doesn’t take new accounts. Ask an administrator to add you, then try again.`
    case 'account_not_linked':
      return `An account here already uses that address, but ${service} hasn’t confirmed it’s yours, so they can’t be joined. Sign in with your password, then connect ${service} from your profile.`
    case 'unable_to_link_account':
    case 'account_already_linked_to_different_user':
      return `That ${service} account is already connected to someone else’s account here.`
    case 'email_not_found':
      return `${service} didn’t share an email address, and this site needs one. Let it share your address, or use your email instead.`
    case 'email_not_verified':
      return 'Confirm your email address first: open the link we’ve emailed you, then sign in.'
    case 'access_denied':
      return `You cancelled signing in with ${service}.`
    case 'state_mismatch':
    case 'state_not_found':
    case 'please_restart_the_process':
      return 'That sign-in took too long, or was finished in another browser. Start again here.'
    case 'unable_to_create_user':
      return 'Your account couldn’t be created. Try again, or ask an administrator.'
    default:
      return `Signing in with ${service} didn’t work. Try again, or use your email instead.`
  }
}

/** A message for people, from any error a request can throw. */
export function describeError(error: unknown): string {
  if (error instanceof ApiRequestError) {
    if (error.status === 429) return 'Too many attempts. Wait a minute and try again.'
    return error.message
  }
  return 'Something went wrong. Try again.'
}
