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
//  - files of channel messages that did not arrive with their webhook — /api/channels/files;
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

  const run = async (name: string, path: string) => {
    try {
      const r = await fetch(`${baseUrl}${path}`, { method: 'POST', headers })
      const data = await r.json().catch(() => ({}))
      console.log(`${name}:`, r.status, JSON.stringify(data))
    } catch (e: unknown) {
      console.error(`${name} error:`, (e as Error).message)
    }
  }
  // Side by side: a scheduled function ends after 30 s and the bot jobs alone may take 22.
  await Promise.all([
    run('Bot jobs', '/api/automation/run-jobs'),
    run('Channel files', '/api/channels/files'),
    ...(new Date().getUTCMinutes() % 30 === 7 ? [run('Cloud number health check', '/api/whatsapp/instances/health-check')] : []),
  ])
}

export const config: Config = {
  schedule: "* * * * *"
}
