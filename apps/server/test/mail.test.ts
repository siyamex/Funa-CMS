import { describe, expect, test } from 'bun:test'
import { mailer } from '../src/services/mail'

/** Email through a provider's web API, which works the same on Bun and on Workers. */

describe('sending email', () => {
  const config = (provider: 'resend' | 'postmark') =>
    ({ mail: { provider, apiKey: 'key-123456', from: 'Site <site@example.com>' } }) as never

  test('Resend and Postmark are each sent what they expect', async () => {
    const calls: { url: string; init: RequestInit }[] = []
    const fake = async (url: string, init: RequestInit) => {
      calls.push({ url, init })
      return new Response('{}', { status: 200 })
    }
    const message = { to: 'a@example.com', subject: 'Hi', text: 'Body', replyTo: 'b@example.com' }
    expect(await mailer(config('resend'), fake)?.(message)).toEqual({ sent: true })
    expect(await mailer(config('postmark'), fake)?.(message)).toEqual({ sent: true })
    expect(calls[0]?.url).toBe('https://api.resend.com/emails')
    expect(new Headers(calls[0]?.init.headers).get('authorization')).toBe('Bearer key-123456')
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      from: 'Site <site@example.com>',
      to: ['a@example.com'],
      subject: 'Hi',
      text: 'Body',
      reply_to: 'b@example.com',
    })
    expect(calls[1]?.url).toBe('https://api.postmarkapp.com/email')
    expect(new Headers(calls[1]?.init.headers).get('x-postmark-server-token')).toBe('key-123456')
    expect(JSON.parse(String(calls[1]?.init.body))).toMatchObject({
      To: 'a@example.com',
      ReplyTo: 'b@example.com',
    })
  })

  test('a refusal or a dropped connection is reported, never thrown', async () => {
    const refused = mailer(config('resend'), async () => new Response('bad key', { status: 401 }))
    expect(await refused?.({ to: 'a@example.com', subject: 'x', text: 'y' })).toEqual({
      sent: false,
      error: 'resend answered 401: bad key',
    })
    const offline = mailer(config('postmark'), async () => {
      throw new Error('offline')
    })
    expect(await offline?.({ to: 'a@example.com', subject: 'x', text: 'y' })).toEqual({
      sent: false,
      error: 'offline',
    })
    expect(mailer({ mail: null } as never)).toBeNull()
  })
})
