import type { Config } from '@netlify/functions'
import { escapeHtml as esc, renderMessagePage } from '../lib/article-page.ts'
import { findByUnsubscribeToken, unsubscribe } from '../lib/subscribers.ts'

const html = (body: string, status = 200) =>
  new Response(body, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } })

// Linked from every email. GET shows a confirmation button; POST unsubscribes
// (this also handles one-click unsubscribe from email clients).
export default async (req: Request) => {
  const url = new URL(req.url)
  const form = req.method === 'POST' ? await req.formData().catch(() => null) : null
  const token = String(form?.get('token') ?? url.searchParams.get('token') ?? '')
  const row = await findByUnsubscribeToken(token)
  if (!row) return html(renderMessagePage('Link not valid', '<p>This unsubscribe link is invalid or has expired.</p>'), 404)

  if (req.method === 'POST' || row.status === 'unsubscribed') {
    if (row.status !== 'unsubscribed') await unsubscribe(row)
    return html(renderMessagePage('You’re unsubscribed', `<p><strong>${esc(row.email)}</strong> won’t receive the Media Law News weekly digest anymore.</p><p><a class="text-blue-800 underline" href="/">Back to Media Law News</a></p>`))
  }

  return html(
    renderMessagePage(
      'Unsubscribe from the weekly digest?',
      `<p>Stop sending the Media Law News weekly digest to <strong>${esc(row.email)}</strong>.</p>
<form method="POST" class="pt-2"><input type="hidden" name="token" value="${esc(token)}"><button class="bg-blue-900 hover:bg-blue-800 text-white font-semibold rounded-3xl px-6 py-3">Unsubscribe</button></form>`
    )
  )
}

export const config: Config = { path: '/unsubscribe', method: ['GET', 'POST'] }
