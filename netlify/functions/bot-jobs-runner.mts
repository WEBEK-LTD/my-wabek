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

// Runs every minute:
//  - scheduled bot steps (automation / chatbot "delay" nodes, AI replies that
//    did not fit in the webhook's time budget) — /api/automation/run-jobs;
//  - every 30 minutes, a cheap health check of Cloud API numbers (expired /
//    revoked access tokens) — /api/whatsapp/instances/health-check.
// Auth: `x-cron-secret` header only (never a query string).
export default async () => {
  const baseUrl = process.env.URL || process.env.NEXT_PUBLIC_APP_URL || 'https://waabek.com'
  const secret = cronSecret()
  if (!secret) {
    console.error('Bot jobs runner: neither CRON_SECRET nor a JWT signing secret is set — skipping run')
    return
  }
  const headers = { 'x-cron-secret': secret }

  try {
    const r = await fetch(`${baseUrl}/api/automation/run-jobs`, { method: 'POST', headers })
    const data = await r.json().catch(() => ({}))
    console.log('Bot jobs:', r.status, JSON.stringify(data))
  } catch (e: unknown) {
    console.error('Bot jobs error:', (e as Error).message)
  }

  if (new Date().getUTCMinutes() % 30 === 7) {
    try {
      const r = await fetch(`${baseUrl}/api/whatsapp/instances/health-check`, { method: 'POST', headers })
      const data = await r.json().catch(() => ({}))
      console.log('Cloud number health check:', r.status, JSON.stringify(data))
    } catch (e: unknown) {
      console.error('Cloud number health check error:', (e as Error).message)
    }
  }
}

export const config: Config = {
  schedule: "* * * * *"
}
