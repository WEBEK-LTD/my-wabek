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

// Runs every minute: CRM AI jobs (voice-note transcription, conversation
// analysis, automatic summaries, reply scoring) —
// /api/ai-crm/cron (lib/ai-crm/jobs.ts).
// Auth: `x-cron-secret` header only (never a query string).
export default async () => {
  const baseUrl = process.env.URL || process.env.NEXT_PUBLIC_APP_URL || 'https://waabek.com'
  const secret = cronSecret()
  if (!secret) {
    console.error('AI CRM runner: neither CRON_SECRET nor a JWT signing secret is set — skipping run')
    return
  }
  try {
    const r = await fetch(`${baseUrl}/api/ai-crm/cron`, { method: 'POST', headers: { 'x-cron-secret': secret } })
    const data = await r.json().catch(() => ({}))
    console.log('AI CRM jobs:', r.status, JSON.stringify(data))
  } catch (e: unknown) {
    console.error('AI CRM jobs error:', (e as Error).message)
  }
}

export const config: Config = {
  schedule: "* * * * *"
}
