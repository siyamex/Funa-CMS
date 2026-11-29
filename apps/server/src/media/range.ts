import type { ByteRange } from './storage'

export type RangeRequest =
  /** No usable Range header: send the whole file. */
  | { kind: 'whole' }
  | { kind: 'partial'; range: ByteRange }
  /** A well-formed range that lies outside the file: answer 416. */
  | { kind: 'unsatisfiable' }

const MAX_DIGITS = 15

const toNumber = (digits: string) =>
  digits.length > 0 && digits.length <= MAX_DIGITS ? Number(digits) : null

/**
 * Reads a single byte range (RFC 9110, section 14). Malformed headers are ignored and the whole file
 * is sent, as the RFC asks. So are requests for several ranges: browsers ask for one when seeking
 * through a video, and multipart responses add complexity no client here needs.
 */
export function parseRange(header: string | undefined | null, size: number): RangeRequest {
  if (!header) return { kind: 'whole' }
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header.trim())
  if (!match) return { kind: 'whole' }
  const [, first = '', last = ''] = match

  if (first === '') {
    // `bytes=-500`: the final 500 bytes.
    const suffix = toNumber(last)
    if (suffix === null) return { kind: 'whole' }
    if (suffix === 0 || size === 0) return { kind: 'unsatisfiable' }
    const length = Math.min(suffix, size)
    return { kind: 'partial', range: { offset: size - length, length } }
  }

  const start = toNumber(first)
  if (start === null) return { kind: 'whole' }
  const requestedEnd = last === '' ? null : toNumber(last)
  if (last !== '' && requestedEnd === null) return { kind: 'whole' }
  if (requestedEnd !== null && requestedEnd < start) return { kind: 'whole' }
  if (start >= size) return { kind: 'unsatisfiable' }
  const end = Math.min(requestedEnd ?? size - 1, size - 1)
  return { kind: 'partial', range: { offset: start, length: end - start + 1 } }
}

/** Whether an `If-None-Match` header names this ETag. Weak and strong forms compare equal here. */
export function etagMatches(header: string | undefined | null, etag: string | null): boolean {
  if (!header || !etag) return false
  if (header.trim() === '*') return true
  const bare = (value: string) => value.trim().replace(/^W\//, '')
  return header.split(',').some((candidate) => bare(candidate) === bare(etag))
}
