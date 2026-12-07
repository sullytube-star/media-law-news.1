import { randomBytes } from 'node:crypto'
import { and, desc, eq, gte, inArray, isNull, lt, or } from 'drizzle-orm'
import { db } from '../../db/index.js'
import { articles, subscribers } from '../../db/schema.js'
import { articlePath, TOPIC_LABELS, type Article, type Topic } from './articles.ts'
import { escapeHtml as esc } from './article-page.ts'
import { ADMIN_ADDRESS, sendBatch, sendEmail, type Email } from './email.ts'

export type Subscriber = typeof subscribers.$inferSelect

export const TOPICS = Object.keys(TOPIC_LABELS) as Topic[]
const EMAIL_RE = /^[^\s@<>(),;:"\[\]]+@[^\s@<>(),;:"\[\]]+\.[a-z]{2,}$/i
const STORIES_PER_DAY = 5
const DIGEST_DAYS = 7
const TIME_ZONE = 'America/New_York'

const token = () => randomBytes(24).toString('base64url')

export function siteUrl(): string {
  return (process.env.URL || 'https://medialawnews.com').replace(/\/+$/, '')
}

// ---------------------------------------------------------------------------
// Signup and review
// ---------------------------------------------------------------------------

export type SignupInput = { name?: unknown; email?: unknown; topics?: unknown }
export type SignupResult =
  | { ok: true; state: 'pending' | 'already-pending' | 'already-active' }
  | { ok: false; error: string }

export async function signUp(input: SignupInput, base: string): Promise<SignupResult> {
  const name = typeof input.name === 'string' ? input.name.trim().slice(0, 120) : ''
  const email = typeof input.email === 'string' ? input.email.trim().toLowerCase().slice(0, 254) : ''
  const topics = Array.isArray(input.topics) ? TOPICS.filter((t) => (input.topics as unknown[]).includes(t)) : []

  if (!name) return { ok: false, error: 'Please enter your name.' }
  if (!EMAIL_RE.test(email)) return { ok: false, error: 'Please enter a valid email address.' }
  if (topics.length === 0) return { ok: false, error: 'Please choose at least one interest area.' }

  const [existing] = await db.select().from(subscribers).where(eq(subscribers.email, email)).limit(1)
  if (existing?.status === 'active') return { ok: true, state: 'already-active' }
  if (existing?.status === 'pending') {
    // Signing up again while pending re-sends the administrator's notification,
    // so a signup whose first notification failed isn't stuck unseen.
    await notifyAdmin(existing, base)
    return { ok: true, state: 'already-pending' }
  }

  // New signup, or someone who previously unsubscribed / was declined signing up again.
  const values = { name, email, topics, status: 'pending', reviewToken: token(), unsubscribeToken: token(), reviewedAt: null }
  const [row] = existing
    ? await db.update(subscribers).set({ ...values, createdAt: new Date() }).where(eq(subscribers.id, existing.id)).returning()
    : await db.insert(subscribers).values(values).returning()

  await notifyAdmin(row, base)
  return { ok: true, state: 'pending' }
}

// The signup is already saved, so a failed notification must not turn into an
// error for the reader. It is logged, and re-sent if they sign up again.
async function notifyAdmin(row: Subscriber, base: string): Promise<void> {
  try {
    await sendEmail(adminNotification(row, base))
  } catch (error) {
    console.error(`[subscribe] could not notify ${ADMIN_ADDRESS} about signup #${row.id}`, error)
  }
}

export async function findForReview(id: number, reviewToken: string): Promise<Subscriber | undefined> {
  if (!Number.isInteger(id) || !reviewToken) return undefined
  const [row] = await db.select().from(subscribers).where(and(eq(subscribers.id, id), eq(subscribers.reviewToken, reviewToken))).limit(1)
  return row
}

export async function review(row: Subscriber, decision: 'approve' | 'decline', base: string): Promise<Subscriber> {
  const status = decision === 'approve' ? 'active' : 'declined'
  const [updated] = await db.update(subscribers).set({ status, reviewedAt: new Date() }).where(eq(subscribers.id, row.id)).returning()
  if (decision === 'approve' && row.status !== 'active') await sendEmail(welcomeEmail(updated, base))
  return updated
}

export async function findByUnsubscribeToken(unsubscribeToken: string): Promise<Subscriber | undefined> {
  if (!unsubscribeToken) return undefined
  const [row] = await db.select().from(subscribers).where(eq(subscribers.unsubscribeToken, unsubscribeToken)).limit(1)
  return row
}

export async function unsubscribe(row: Subscriber): Promise<void> {
  await db.update(subscribers).set({ status: 'unsubscribed' }).where(eq(subscribers.id, row.id))
}

// ---------------------------------------------------------------------------
// Emails
// ---------------------------------------------------------------------------

function topicList(topics: string[]): string {
  return topics.map((t) => TOPIC_LABELS[t as Topic] ?? t).join(', ')
}

function layout(title: string, inner: string, footer = ''): string {
  return `<!DOCTYPE html><html><body style="margin:0;background:#f8fafc;font-family:Arial,Helvetica,sans-serif;color:#0f172a">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border:1px solid #e2e8f0;border-radius:16px">
<tr><td style="background:#172554;color:#ffffff;padding:20px 24px;border-radius:16px 16px 0 0;font-family:Georgia,serif;font-size:22px">Media Law News</td></tr>
<tr><td style="padding:24px"><h1 style="font-family:Georgia,serif;font-size:22px;margin:0 0 16px">${esc(title)}</h1>${inner}</td></tr>
<tr><td style="padding:16px 24px;border-top:1px solid #e2e8f0;font-size:12px;color:#64748b">${footer || 'Media Law News · medialawnews.com'}</td></tr>
</table></td></tr></table></body></html>`
}

function button(href: string, label: string, color = '#1e3a8a'): string {
  return `<a href="${esc(href)}" style="display:inline-block;background:${color};color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 22px;border-radius:999px;margin:4px 8px 4px 0">${esc(label)}</a>`
}

function adminNotification(row: Subscriber, base: string): Email {
  const link = `${base}/subscribers/review?id=${row.id}&token=${encodeURIComponent(row.reviewToken)}`
  const details = `Name: ${row.name}\nEmail: ${row.email}\nInterest areas: ${topicList(row.topics)}\nSigned up: ${row.createdAt.toUTCString()}`
  return {
    to: ADMIN_ADDRESS,
    subject: `New digest signup to verify: ${row.email}`,
    text: `A new reader signed up for the Media Law News weekly digest and is waiting for verification.\n\n${details}\n\nApprove or decline: ${link}`,
    html: layout(
      'New subscriber waiting for verification',
      `<p>A new reader signed up for the weekly digest. They won't receive any email until you approve the account.</p>
<table role="presentation" cellpadding="6" style="font-size:14px;margin:12px 0 20px">
<tr><td style="color:#64748b">Name</td><td><strong>${esc(row.name)}</strong></td></tr>
<tr><td style="color:#64748b">Email</td><td><strong>${esc(row.email)}</strong></td></tr>
<tr><td style="color:#64748b">Interests</td><td>${esc(topicList(row.topics))}</td></tr>
<tr><td style="color:#64748b">Signed up</td><td>${esc(row.createdAt.toUTCString())}</td></tr>
</table>
${button(link, 'Review signup')}
<p style="font-size:12px;color:#64748b;margin-top:16px">The review page asks you to approve or decline. Anyone with this link can do so, so don't forward it.</p>`
    ),
  }
}

function unsubscribeLink(row: Subscriber, base: string) {
  return `${base}/unsubscribe?token=${encodeURIComponent(row.unsubscribeToken)}`
}

function welcomeEmail(row: Subscriber, base: string): Email {
  const unsub = unsubscribeLink(row, base)
  return {
    to: row.email,
    subject: 'Your Media Law News digest subscription is confirmed',
    headers: { 'List-Unsubscribe': `<${unsub}>` },
    text: `Hi ${row.name},\n\nYour subscription to the Media Law News weekly digest has been approved. Every Monday you'll receive the top stories from each day of the past week in: ${topicList(row.topics)}.\n\nUnsubscribe anytime: ${unsub}`,
    html: layout(
      `Welcome, ${row.name}`,
      `<p>Your subscription to the Media Law News weekly digest has been approved.</p>
<p>Every Monday morning you'll receive the top stories from each day of the past week in <strong>${esc(topicList(row.topics))}</strong>.</p>
${button(`${base}/`, 'Read today’s news')}`,
      `You're receiving this because you signed up at medialawnews.com. <a href="${esc(unsub)}" style="color:#64748b">Unsubscribe</a>`
    ),
  }
}

// ---------------------------------------------------------------------------
// Weekly digest
// ---------------------------------------------------------------------------

const dayKey = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: TIME_ZONE }) // YYYY-MM-DD
const dayLabel = (d: Date) => d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: TIME_ZONE })

type Day = { label: string; stories: Article[] }

// Groups the week's stories by day (Eastern time), newest day first, keeping
// the top stories for each day that match the subscriber's interests.
export function digestDays(week: Article[], topics: string[]): Day[] {
  const days = new Map<string, Day>()
  for (const a of week) {
    if (!topics.includes(a.topic)) continue
    const key = dayKey(a.publishedAt)
    const day = days.get(key) ?? { label: dayLabel(a.publishedAt), stories: [] }
    if (day.stories.length < STORIES_PER_DAY) day.stories.push(a)
    days.set(key, day)
  }
  return [...days.entries()].sort(([a], [b]) => b.localeCompare(a)).map(([, d]) => d)
}

export function digestEmail(row: Subscriber, days: Day[], base: string, now = new Date()): Email {
  const unsub = unsubscribeLink(row, base)
  const weekOf = now.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: TIME_ZONE })
  const storyUrl = (a: Article) => `${base}${articlePath(a)}`

  const text = [
    `MEDIA LAW NEWS — WEEKLY DIGEST (${weekOf})`,
    `Top stories from each day of the past week in: ${topicList(row.topics)}`,
    '',
    ...days.flatMap((d) => [
      d.label.toUpperCase(),
      ...d.stories.map((a, i) => `${i + 1}. ${a.title} (${a.source})\n   ${storyUrl(a)}`),
      '',
    ]),
    `Unsubscribe: ${unsub}`,
  ].join('\n')

  const html = layout(
    `Weekly Digest · ${weekOf}`,
    `<p style="color:#475569;margin:0 0 20px">Hi ${esc(row.name)}, here are the top stories from each day of the past week in ${esc(topicList(row.topics))}.</p>
${days
  .map(
    (d) => `<h2 style="font-size:13px;letter-spacing:1px;text-transform:uppercase;color:#1e3a8a;border-bottom:1px solid #e2e8f0;padding-bottom:6px;margin:24px 0 8px">${esc(d.label)}</h2>
${d.stories
  .map(
    (a) => `<div style="margin:12px 0">
<a href="${esc(storyUrl(a))}" style="color:#0f172a;font-weight:bold;font-size:16px;text-decoration:none">${esc(a.title)}</a>
<div style="font-size:12px;color:#64748b;margin-top:2px">${esc(a.source)} · ${esc(TOPIC_LABELS[a.topic as Topic] ?? a.topic)}</div>
${a.summary ? `<div style="font-size:14px;color:#334155;margin-top:4px">${esc(a.summary.length > 220 ? a.summary.slice(0, 217) + '…' : a.summary)}</div>` : ''}
</div>`
  )
  .join('')}`
  )
  .join('')}
<p style="margin-top:28px">${button(`${base}/archive/`, 'Browse the full archive')}</p>`,
    `You're receiving this weekly digest from Media Law News because you subscribed at medialawnews.com. <a href="${esc(unsub)}" style="color:#64748b">Unsubscribe</a>`
  )

  return {
    to: row.email,
    subject: `Media Law News Weekly Digest — ${weekOf}`,
    text,
    html,
    headers: { 'List-Unsubscribe': `<${unsub}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
  }
}

export type DigestRun = { subscribers: number; sent: number; skipped: number; failed: number }

// Sends the digest to every approved subscriber who hasn't had one in the last
// six days, so a retried or repeated run never sends a second copy that week.
export async function sendWeeklyDigest(now = new Date()): Promise<DigestRun> {
  const base = siteUrl()
  const since = new Date(now.getTime() - DIGEST_DAYS * 24 * 60 * 60 * 1000)
  const recentCutoff = new Date(now.getTime() - 6 * 24 * 60 * 60 * 1000)

  // Claim everyone who is due in a single UPDATE, so two overlapping runs can
  // never both email the same subscriber.
  const due = await db
    .update(subscribers)
    .set({ lastDigestAt: now })
    .where(and(eq(subscribers.status, 'active'), or(isNull(subscribers.lastDigestAt), lt(subscribers.lastDigestAt, recentCutoff))))
    .returning()

  const week = await db.select().from(articles).where(gte(articles.publishedAt, since)).orderBy(desc(articles.publishedAt))

  const emails: Email[] = []
  let skipped = 0
  for (const row of due) {
    const days = digestDays(week, row.topics)
    if (days.length === 0) {
      skipped++ // nothing in their interest areas this week
      continue
    }
    emails.push(digestEmail(row, days, base, now))
  }

  const failed = await sendBatch(emails)
  // Release failed recipients so the next run retries them.
  if (failed.length) await db.update(subscribers).set({ lastDigestAt: null }).where(inArray(subscribers.email, failed))
  const sent = emails.length - failed.length
  return { subscribers: due.length, sent, skipped, failed: failed.length }
}
