/**
 * Internal header carrying the verified client IP to Better-Auth's rate limiter and session records.
 *
 * Each platform entry works out the real address and stamps it here, overwriting whatever the client
 * sent. Reading `x-forwarded-for` directly would let anyone dodge rate limits by inventing addresses,
 * and with no IP at all Better-Auth falls back to one shared bucket, so one attacker could lock
 * everybody out of signing in.
 */
export const CLIENT_IP_HEADER = 'x-of-client-ip'

export function withClientIp(request: Request, ip: string | null | undefined): Request {
  const headers = new Headers(request.headers)
  headers.delete(CLIENT_IP_HEADER)
  if (ip) headers.set(CLIENT_IP_HEADER, ip)
  return new Request(request, { headers })
}

/** `x-forwarded-for` can list several addresses. The first is the client's. */
export const firstForwardedAddress = (value: string | null): string | null =>
  value?.split(',')[0]?.trim() || null
