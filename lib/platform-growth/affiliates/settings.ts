// Affiliate program settings (system_settings 'affiliate_program'). Read
// straight from the table (not the 1-minute settings cache) so an admin change
// applies to the next click / payment at once.
import { supabaseAdmin } from '@/lib/supabase'
import { sanitizeSettings, type ProgramSettings } from './core'

export const SETTINGS_KEY = 'affiliate_program'

export async function getProgramSettings(): Promise<ProgramSettings> {
  try {
    const { data } = await supabaseAdmin().from('system_settings').select('value').eq('key', SETTINGS_KEY).maybeSingle()
    let v: unknown = data?.value
    if (typeof v === 'string') { try { v = JSON.parse(v) } catch { v = null } }
    return sanitizeSettings(v)
  } catch {
    return sanitizeSettings(null)
  }
}

export async function saveProgramSettings(raw: unknown, adminId: string): Promise<{ settings: ProgramSettings; error?: string }> {
  const settings = sanitizeSettings(raw)
  const { error } = await supabaseAdmin().from('system_settings').upsert(
    { key: SETTINGS_KEY, value: settings, updated_at: new Date().toISOString(), updated_by: adminId },
    { onConflict: 'key' },
  )
  return { settings, error: error?.message }
}

/** The terms a visitor may see (public /affiliates page). */
export function publicTerms(s: ProgramSettings) {
  return {
    enabled: s.enabled, cookie_days: s.cookie_days, base_rate_pct: s.base_rate_pct, recurring_months: s.recurring_months,
    tiers: s.tiers, hold_days: s.hold_days, min_payout: s.min_payout, payout_methods: s.payout_methods,
  }
}
