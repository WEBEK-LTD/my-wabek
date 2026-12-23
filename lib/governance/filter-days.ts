// The from / to days of the audit trail and the consent log, in the account's own time zone. Server-only.
import { supabaseAdmin } from '../supabase'
import { zonedWallToUtc } from '../tz-dates'

/** Adds the exact start and end of the chosen days; without a day nothing is read. */
export async function withDays<F extends { from?: string; to?: string }>(ownerId: string, f: F): Promise<F & { since?: string; before?: string }> {
  if (!f.from && !f.to) return f
  const { data, error } = await supabaseAdmin().from('users').select('timezone').eq('id', ownerId).maybeSingle()
  if (error) throw error
  const start = (day: string, add = 0) => {
    const [y, m, d] = day.split('-').map(Number)
    return zonedWallToUtc(y, m, d + add, (data as { timezone?: string | null } | null)?.timezone).toISOString()
  }
  return { ...f, ...(f.from ? { since: start(f.from) } : {}), ...(f.to ? { before: start(f.to, 1) } : {}) }
}
