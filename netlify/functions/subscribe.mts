import type { Config } from '@netlify/functions'
import { signUp } from '../lib/subscribers.ts'

// Weekly digest signup from the homepage. New subscribers are held as pending
// and administrator@medialawnews.com is emailed a link to verify them.
export default async (req: Request) => {
  let body: Record<string, unknown>
  try {
    body = await req.json()
  } catch {
    return Response.json({ error: 'Invalid request.' }, { status: 400 })
  }

  // Honeypot: real visitors never fill in the hidden "company" field.
  if (typeof body.company === 'string' && body.company.trim()) return Response.json({ state: 'pending' })

  try {
    const result = await signUp(body, new URL(req.url).origin)
    if (!result.ok) return Response.json({ error: result.error }, { status: 400 })
    return Response.json({ state: result.state })
  } catch (error) {
    console.error('[subscribe] signup failed', error)
    return Response.json({ error: 'We couldn’t complete your signup. Please try again later.' }, { status: 500 })
  }
}

export const config: Config = { path: '/api/subscribe', method: 'POST' }
