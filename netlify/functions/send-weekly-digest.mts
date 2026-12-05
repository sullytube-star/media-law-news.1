import type { Config } from '@netlify/functions'
import { sendWeeklyDigest } from '../lib/subscribers.ts'

// Emails the weekly digest (top stories from each day of the past week) from
// administrator@medialawnews.com to every approved subscriber. Subscribers who
// got a digest in the last six days are skipped, so extra triggers are harmless.
export default async () => {
  try {
    console.log('[digest]', JSON.stringify(await sendWeeklyDigest()))
  } catch (error) {
    console.error('[digest] sending failed', error)
  }
}

export const config: Config = {
  background: true,
}
