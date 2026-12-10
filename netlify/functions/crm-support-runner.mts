import type { Config } from "@netlify/functions"
import { createHmac } from "node:crypto"

// CRM support desk sweep (every 5 minutes): SLA breaches + escalation,
// survey expiry, contract link expiry, warranty / maintenance reminders.
// Same secret derivation as lib/security.ts getCronSecret().
function cronSecret(): string | null {
  if (process.env.CRON_SECRET) return process.env.CRON_SECRET
  const jwt = process.env.JWT_SECRET || process.env.SUPABASE_JWT_SECRET || process.env.SUPABASE_JWT_SECRET_KEY
  if (!jwt) return null
  return createHmac('sha256', jwt).update('wabek-cron-v1').digest('hex')
}

export default async () => {
  const baseUrl = process.env.URL || process.env.NEXT_PUBLIC_APP_URL || 'https://waabek.com'
  const secret = cronSecret()
  if (!secret) {
    console.error('CRM support runner: no CRON_SECRET / JWT secret — skipping run')
    return
  }
  try {
    const r = await fetch(`${baseUrl}/api/cron/crm-support`, { method: 'POST', headers: { 'x-cron-secret': secret } })
    console.log('CRM support runner:', r.status, JSON.stringify(await r.json().catch(() => ({}))))
  } catch (e: unknown) {
    console.error('CRM support runner failed:', (e as Error).message)
  }
}

export const config: Config = { schedule: "*/5 * * * *" }
