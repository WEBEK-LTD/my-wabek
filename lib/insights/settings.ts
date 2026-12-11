// Per-account settings of CRM insights (crm_insights_settings, migration 233).
import { supabaseAdmin } from '@/lib/supabase'

export const PHOTO_MODES = ['off', 'suggest', 'auto'] as const
export type PhotoMode = (typeof PHOTO_MODES)[number]

export interface InsightSettings {
  auto_at_risk: boolean
  at_risk_threshold: number
  photo_mode: PhotoMode
  photo_max_products: number
  photo_min_score: number
}

export const DEFAULT_INSIGHT_SETTINGS: InsightSettings = {
  auto_at_risk: false, at_risk_threshold: 70, photo_mode: 'off', photo_max_products: 3, photo_min_score: 35,
}

const int = (v: unknown, lo: number, hi: number, fb: number) => {
  const x = Math.round(Number(v))
  return Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : fb
}

export function sanitizeInsightSettings(raw: unknown, base: InsightSettings = DEFAULT_INSIGHT_SETTINGS): InsightSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  return {
    auto_at_risk: typeof r.auto_at_risk === 'boolean' ? r.auto_at_risk : base.auto_at_risk,
    at_risk_threshold: r.at_risk_threshold === undefined ? base.at_risk_threshold : int(r.at_risk_threshold, 30, 100, base.at_risk_threshold),
    photo_mode: (PHOTO_MODES as readonly unknown[]).includes(r.photo_mode) ? (r.photo_mode as PhotoMode) : base.photo_mode,
    photo_max_products: r.photo_max_products === undefined ? base.photo_max_products : int(r.photo_max_products, 1, 5, base.photo_max_products),
    photo_min_score: r.photo_min_score === undefined ? base.photo_min_score : int(r.photo_min_score, 5, 95, base.photo_min_score),
  }
}

export async function loadInsightSettings(ownerId: string): Promise<InsightSettings> {
  const { data, error } = await supabaseAdmin().from('crm_insights_settings').select('*').eq('user_id', ownerId).maybeSingle()
  if (error) throw error
  return sanitizeInsightSettings(data || {})
}

export async function saveInsightSettings(ownerId: string, patch: unknown): Promise<InsightSettings> {
  const next = sanitizeInsightSettings(patch, await loadInsightSettings(ownerId))
  const { error } = await supabaseAdmin().from('crm_insights_settings').upsert({ user_id: ownerId, ...next, updated_at: new Date().toISOString() }, { onConflict: 'user_id' })
  if (error) throw error
  return next
}
