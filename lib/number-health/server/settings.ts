// send_quality_settings (migration 130): alert channels, send rules, budget.
import { supabaseAdmin } from '@/lib/supabase'
import { isMissingDbObject, warnMissingOnce } from '@/lib/db-compat'
import { sanitizeRules, type SendRules } from '../send-window'

export interface SendQualitySettings {
  alert_in_app: boolean
  alert_email: boolean
  alert_push: boolean
  limit_alert_pct: number
  web_score_alert: number
  rules: SendRules
  rules_enabled: boolean
  monthly_budget: number | null
  budget_currency: string
  budget_block: boolean
  budget_alert_pct: number
  /** false when the row does not exist yet (defaults). */
  saved: boolean
}

export const DEFAULT_SETTINGS: SendQualitySettings = {
  alert_in_app: true, alert_email: true, alert_push: true, limit_alert_pct: 80, web_score_alert: 60,
  rules: sanitizeRules(null), rules_enabled: false,
  monthly_budget: null, budget_currency: 'USD', budget_block: true, budget_alert_pct: 80, saved: false,
}

const num = (v: unknown, d: number, lo: number, hi: number) => {
  const n = Number(v)
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, Math.round(n))) : d
}

export function normalizeSettings(row: Record<string, unknown> | null | undefined): SendQualitySettings {
  if (!row) return { ...DEFAULT_SETTINGS, rules: sanitizeRules(null) }
  const budget = row.monthly_budget === null || row.monthly_budget === undefined || row.monthly_budget === '' ? null : Number(row.monthly_budget)
  return {
    alert_in_app: row.alert_in_app !== false,
    alert_email: row.alert_email !== false,
    alert_push: row.alert_push !== false,
    limit_alert_pct: num(row.limit_alert_pct, 80, 50, 100),
    web_score_alert: num(row.web_score_alert, 60, 0, 100),
    rules: sanitizeRules((row.rules as Partial<SendRules>) || null),
    rules_enabled: row.rules_enabled === true,
    monthly_budget: budget !== null && Number.isFinite(budget) && budget > 0 ? Math.round(budget * 100) / 100 : null,
    budget_currency: typeof row.budget_currency === 'string' && /^[A-Z]{3}$/.test(row.budget_currency) ? row.budget_currency : 'USD',
    budget_block: row.budget_block !== false,
    budget_alert_pct: num(row.budget_alert_pct, 80, 10, 100),
    saved: true,
  }
}

export async function loadSettings(userId: string): Promise<SendQualitySettings> {
  const { data, error } = await supabaseAdmin().from('send_quality_settings').select('*').eq('user_id', userId).maybeSingle()
  if (error) {
    if (isMissingDbObject(error)) { warnMissingOnce('send_quality_settings (migration 130)', error); return normalizeSettings(null) }
    throw new Error(error.message)
  }
  return normalizeSettings(data as Record<string, unknown> | null)
}

/** Upsert a partial update (validated through normalizeSettings). */
export async function saveSettings(userId: string, patch: Partial<SendQualitySettings>): Promise<SendQualitySettings> {
  const current = await loadSettings(userId)
  const merged = normalizeSettings({ ...current, ...patch, rules: { ...current.rules, ...(patch.rules || {}) } } as unknown as Record<string, unknown>)
  const { saved: _saved, ...row } = merged
  const { error } = await supabaseAdmin().from('send_quality_settings')
    .upsert({ user_id: userId, ...row, updated_at: new Date().toISOString() }, { onConflict: 'user_id' })
  if (error) throw new Error(error.message)
  return { ...merged, saved: true }
}
