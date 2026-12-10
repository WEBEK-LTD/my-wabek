import type { Config } from "@netlify/functions"
import { createHmac } from "node:crypto"

// Same derivation as lib/security.ts getCronSecret().
function cronSecret(): string | null {
  if (process.env.CRON_SECRET) return process.env.CRON_SECRET
  const jwt = process.env.JWT_SECRET || process.env.SUPABASE_JWT_SECRET || process.env.SUPABASE_JWT_SECRET_KEY
  if (!jwt) return null
  return createHmac('sha256', jwt).update('wabek-cron-v1').digest('hex')
}

// Runs every hour: installment / overdue reminders, recurring orders (reminder
// before each cycle, then the order), expiry of unpaid payment links —
// /api/commerce/cron. Auth: `x-cron-secret` header only.
export default async () => {
  const baseUrl = process.env.URL || process.env.NEXT_PUBLIC_APP_URL || 'https://waabek.com'
  const secret = cronSecret()
  if (!secret) {
    console.error('Commerce runner: neither CRON_SECRET nor a JWT signing secret is set — skipping run')
    return
  }
  try {
    const r = await fetch(`${baseUrl}/api/commerce/cron`, { method: 'POST', headers: { 'x-cron-secret': secret } })
    console.log('Commerce runner:', r.status, JSON.stringify(await r.json().catch(() => ({}))))
  } catch (e: unknown) {
    console.error('Commerce runner error:', (e as Error).message)
  }
}

export const config: Config = {
  schedule: "@hourly"
}
