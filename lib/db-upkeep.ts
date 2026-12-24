// Rows nobody reads any more: old notices, expired codes, one-time states. The
// periods are in the database function (migration 556). Not here on purpose:
// messages and contacts (the customer's own retention rules decide) and
// system_logs (the platform owner decides).
import { supabaseAdmin } from './supabase'
import { isMissingDbObject } from './db-compat'

const KINDS = ['notifications', 'otp_pending', 'otp_codes', 'meta_oauth', 'wix_sent', 'wix_booking_start'] as const
const GROUP = 500

/** Deletes in small groups until nothing is left or the time is up; an error stops only its own kind. */
export async function purgeAgedRows(budgetMs = 5000, now: () => number = Date.now): Promise<Record<string, number | string>> {
  const db = supabaseAdmin()
  const end = now() + budgetMs
  const out: Record<string, number | string> = {}
  for (const kind of KINDS) {
    let deleted = 0
    try {
      while (now() < end) {
        const { data, error } = await db.rpc('purge_aged_rows', { p_what: kind, p_limit: GROUP })
        if (error) {
          if (isMissingDbObject(error)) return out // before migration 556
          throw new Error(error.message)
        }
        deleted += Number(data) || 0
        if ((Number(data) || 0) < GROUP) break
      }
      if (deleted) out[kind] = deleted
    } catch (e) {
      console.error(`[upkeep] ${kind} failed:`, (e as Error)?.message)
      out[kind] = `error after ${deleted}`
    }
  }
  return out
}
