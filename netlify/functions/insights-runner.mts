import type { Config } from "@netlify/functions"
import { createHmac } from "node:crypto"

// Same derivation as lib/security.ts getCronSecret(): CRON_SECRET, or — when
// it is not set — HMAC-SHA256(JWT signing secret, 'wabek-cron-v1') in hex.
function cronSecret(): string | null {
  if (process.env.CRON_SECRET) return process.env.CRON_SECRET
  const jwt = process.env.JWT_SECRET || process.env.SUPABASE_JWT_SECRET || process.env.SUPABASE_JWT_SECRET_KEY
  if (!jwt) return null
  return createHmac('sha256', jwt).update('wabek-cron-v1').digest('hex')
}

// Every 5 minutes: customer photos → catalog matches, and the nightly
// recomputation of churn risk / RFM / CLV / forecast (/api/cron/insights).
export default async () => {
  const baseUrl = process.env.URL || process.env.NEXT_PUBLIC_APP_URL || 'https://waabek.com'
  const secret = cronSecret()
  if (!secret) {
    console.error('Insights runner: neither CRON_SECRET nor a JWT signing secret is set — skipping run')
    return
  }
  try {
    const r = await fetch(`${baseUrl}/api/cron/insights`, { method: 'POST', headers: { 'x-cron-secret': secret } })
    console.log('Insights runner:', r.status, JSON.stringify(await r.json().catch(() => ({}))))
  } catch (e: unknown) {
    console.error('Insights runner error:', (e as Error).message)
  }
}

export const config: Config = {
  schedule: "*/5 * * * *"
}
