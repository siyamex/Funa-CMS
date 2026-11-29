/**
 * Where to go after signing in. Only paths inside the admin are accepted, so a crafted link can't send
 * someone to another site the moment they sign in.
 */
export function safeRedirect(value: unknown): string {
  if (typeof value !== 'string') return '/'
  if (!value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return '/'
  // Browsers drop tabs and newlines from URLs, which can turn a harmless-looking path into another site.
  for (const character of value) if (character.charCodeAt(0) < 0x20) return '/'
  return value
}
