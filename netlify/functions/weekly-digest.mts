import type { Config } from '@netlify/functions'

// Scheduled functions are limited to 30 seconds, so this just starts the
// background sender. 12:00 UTC Monday = 7 AM Eastern (8 AM during DST).
export default async () => {
  const base = process.env.URL || process.env.DEPLOY_PRIME_URL
  const res = await fetch(`${base}/.netlify/functions/send-weekly-digest`, { method: 'POST' })
  console.log(`[digest] started weekly digest: HTTP ${res.status}`)
}

export const config: Config = {
  schedule: '0 12 * * 1',
}
