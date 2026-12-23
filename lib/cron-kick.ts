// Starts work in a request of its own: calls one of our cron routes and waits
// only until it is under way. The function that answers keeps running its batch
// after we stop waiting. Server-side only.
import { getCronSecret } from './security'

/** false: the route refused, or could not be reached (or there is no cron secret). */
export async function kickCronRoute(path: string, body: unknown, waitMs: number): Promise<boolean> {
  const secret = getCronSecret()
  if (!secret) return false
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || process.env.URL || 'https://waabek.com'
  try {
    const r = await fetch(appUrl + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-cron-secret': secret },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(waitMs),
    })
    return r.ok
  } catch (e) {
    if ((e as Error)?.name === 'TimeoutError') return true
    console.error(`[cron-kick] ${path} failed:`, (e as Error)?.message)
    return false
  }
}
