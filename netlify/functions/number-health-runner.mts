import type { Config } from "@netlify/functions"
import { createHmac } from "node:crypto"

// Number health (lib/number-health): hourly Graph API check of Cloud API
// numbers, WhatsApp Web send-rate score, messaging-limit and budget alerts.
// Same cron-secret derivation as lib/security.ts getCronSecret().
function cronSecret(): string | null {
  if (process.env.CRON_SECRET) return process.env.CRON_SECRET
  const jwt = process.env.JWT_SECRET || process.env.SUPABASE_JWT_SECRET || process.env.SUPABASE_JWT_SECRET_KEY
  if (!jwt) return null
  return createHmac('sha256', jwt).update('wabek-cron-v1').digest('hex')
}

export default async () => {
  const baseUrl = process.env.URL || process.env.NEXT_PUBLIC_APP_URL || 'https://waabek.com'
  const secret = cronSecret()
  if (!secret) { console.error('number-health-runner: no cron secret — skipping'); return }
  try {
    const r = await fetch(`${baseUrl}/api/number-health/cron`, { method: 'POST', headers: { 'x-cron-secret': secret } })
    console.log('number-health-runner:', r.status, JSON.stringify(await r.json().catch(() => ({}))))
  } catch (e: unknown) {
    console.error('number-health-runner failed:', (e as Error).message)
  }
}

export const config: Config = {
  schedule: "17 * * * *"
}
