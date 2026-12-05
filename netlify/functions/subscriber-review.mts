import type { Config } from '@netlify/functions'
import { escapeHtml as esc, renderMessagePage } from '../lib/article-page.ts'
import { TOPIC_LABELS, type Topic } from '../lib/articles.ts'
import { findForReview, review } from '../lib/subscribers.ts'

const html = (body: string, status = 200) =>
  new Response(body, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } })

const invalid = () =>
  html(renderMessagePage('Link not valid', '<p>This review link is invalid or has been replaced by a newer signup.</p>'), 404)

// The administrator opens this page from the notification email. Viewing it
// changes nothing (mail scanners prefetch links); approving or declining is a
// form POST from the page.
export default async (req: Request) => {
  const url = new URL(req.url)
  const form = req.method === 'POST' ? await req.formData() : null
  const id = Number(form?.get('id') ?? url.searchParams.get('id'))
  const token = String(form?.get('token') ?? url.searchParams.get('token') ?? '')

  const row = await findForReview(id, token)
  if (!row) return invalid()

  if (form) {
    const decision = form.get('decision') === 'approve' ? 'approve' : 'decline'
    const updated = await review(row, decision, url.origin)
    return html(
      renderMessagePage(
        decision === 'approve' ? 'Subscriber approved' : 'Signup declined',
        decision === 'approve'
          ? `<p><strong>${esc(updated.email)}</strong> is now subscribed and has been sent a welcome email. They'll receive the next weekly digest.</p>`
          : `<p><strong>${esc(updated.email)}</strong> won't receive the digest.</p>`
      )
    )
  }

  const topics = row.topics.map((t) => TOPIC_LABELS[t as Topic] ?? t).join(', ')
  const current = { pending: 'Waiting for verification', active: 'Approved', declined: 'Declined', unsubscribed: 'Unsubscribed' }[row.status] ?? row.status
  const hidden = `<input type="hidden" name="id" value="${row.id}"><input type="hidden" name="token" value="${esc(token)}">`
  return html(
    renderMessagePage(
      'Verify digest signup',
      `<dl class="text-left bg-white border border-slate-200 rounded-2xl p-5 grid grid-cols-[auto,1fr] gap-x-4 gap-y-2 text-sm">
  <dt class="text-slate-500">Name</dt><dd class="font-semibold">${esc(row.name)}</dd>
  <dt class="text-slate-500">Email</dt><dd class="font-semibold break-all">${esc(row.email)}</dd>
  <dt class="text-slate-500">Interests</dt><dd>${esc(topics)}</dd>
  <dt class="text-slate-500">Signed up</dt><dd>${esc(row.createdAt.toUTCString())}</dd>
</dl>
<div class="flex flex-wrap justify-center gap-3 pt-2">
  <form method="POST">${hidden}<input type="hidden" name="decision" value="approve"><button class="bg-blue-900 hover:bg-blue-800 text-white font-semibold rounded-3xl px-6 py-3">Approve subscriber</button></form>
  <form method="POST">${hidden}<input type="hidden" name="decision" value="decline"><button class="bg-white border border-slate-300 hover:bg-slate-50 font-semibold rounded-3xl px-6 py-3">Decline</button></form>
</div>`,
      current
    )
  )
}

export const config: Config = { path: '/subscribers/review', method: ['GET', 'POST'] }
