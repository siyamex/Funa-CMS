import type { ServerConfig } from '../config'

/**
 * Sending email, through a provider's web API, so it works the same on Bun and on Workers: Resend or
 * Postmark. `log` writes each message to the server's log instead, for trying things out. A failure is
 * reported to the caller, never thrown at a visitor: email is a notice, not the record.
 */
export interface MailMessage {
  to: string
  subject: string
  text: string
  /** Where a reply goes, such as the person who filled in a form. */
  replyTo?: string | undefined
}

export type SendMail = (message: MailMessage) => Promise<{ sent: boolean; error?: string }>

type Fetch = (input: string, init: RequestInit) => Promise<Response>

export function mailer(config: ServerConfig, fetchImpl: Fetch = fetch): SendMail | null {
  const mail = config.mail
  if (!mail) return null
  return async (message) => {
    try {
      if (mail.provider === 'log') {
        console.info(`[mail] To ${message.to}: ${message.subject}\n${message.text}`)
        return { sent: true }
      }
      const response =
        mail.provider === 'resend'
          ? await fetchImpl('https://api.resend.com/emails', {
              method: 'POST',
              headers: {
                authorization: `Bearer ${mail.apiKey}`,
                'content-type': 'application/json',
              },
              body: JSON.stringify({
                from: mail.from,
                to: [message.to],
                subject: message.subject,
                text: message.text,
                ...(message.replyTo ? { reply_to: message.replyTo } : {}),
              }),
            })
          : await fetchImpl('https://api.postmarkapp.com/email', {
              method: 'POST',
              headers: {
                'x-postmark-server-token': mail.apiKey ?? '',
                accept: 'application/json',
                'content-type': 'application/json',
              },
              body: JSON.stringify({
                From: mail.from,
                To: message.to,
                Subject: message.subject,
                TextBody: message.text,
                MessageStream: 'outbound',
                ...(message.replyTo ? { ReplyTo: message.replyTo } : {}),
              }),
            })
      if (!response.ok) {
        const detail = (await response.text()).slice(0, 300)
        return { sent: false, error: `${mail.provider} answered ${response.status}: ${detail}` }
      }
      await response.body?.cancel()
      return { sent: true }
    } catch (error) {
      return { sent: false, error: (error as Error).message }
    }
  }
}
