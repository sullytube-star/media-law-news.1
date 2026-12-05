// Outgoing email, sent through Resend (https://resend.com).
//
// Everything the site sends comes from administrator@medialawnews.com, and new
// subscriber notifications go to the same address. medialawnews.com must be a
// verified sending domain in Resend.
//
// When RESEND_API_KEY is not set, emails are written to the function log
// instead of being sent, so signup and the digest can be tried safely.

export const SENDER_ADDRESS = 'administrator@medialawnews.com'
export const SENDER = `Media Law News <${SENDER_ADDRESS}>`
export const ADMIN_ADDRESS = 'administrator@medialawnews.com'

export type Email = {
  to: string
  subject: string
  html: string
  text: string
  headers?: Record<string, string>
}

export function emailConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY)
}

function payload(email: Email) {
  return { from: SENDER, reply_to: SENDER_ADDRESS, to: [email.to], subject: email.subject, html: email.html, text: email.text, headers: email.headers }
}

function logInstead(emails: Email[]) {
  for (const e of emails) {
    console.log(`[email] RESEND_API_KEY is not set; not sending "${e.subject}" to ${e.to}\n${e.text}`)
  }
}

export async function sendEmail(email: Email): Promise<void> {
  const key = process.env.RESEND_API_KEY
  if (!key) return logInstead([email])
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload(email)),
  })
  if (!res.ok) throw new Error(`Resend rejected "${email.subject}": HTTP ${res.status} ${(await res.text()).slice(0, 300)}`)
}

// Sends up to 100 emails per Resend request. Returns the addresses that failed.
export async function sendBatch(emails: Email[]): Promise<string[]> {
  const key = process.env.RESEND_API_KEY
  if (!key) {
    logInstead(emails)
    return []
  }
  const failed: string[] = []
  for (let i = 0; i < emails.length; i += 100) {
    const chunk = emails.slice(i, i + 100)
    const res = await fetch('https://api.resend.com/emails/batch', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(chunk.map(payload)),
    })
    if (!res.ok) {
      console.error(`[email] batch failed: HTTP ${res.status} ${(await res.text()).slice(0, 300)}`)
      failed.push(...chunk.map((e) => e.to))
    }
  }
  return failed
}
