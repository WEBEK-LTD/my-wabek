// Per-account governance settings (migration 240 governance_settings) with a
// short per-instance cache, so the checks in the sign-in / request path
// (IP allow-list, 2FA enforcement, SSO, record scopes) cost at most one
// lookup per account every 30 seconds. Server-side only.
//
// Every setting is OFF by default, and a setting only takes effect while the
// account's plan includes the feature: a missing row, a missing table
// (migration not applied) or a failed lookup all mean "off" — exactly the
// behaviour before governance existed.
import { supabaseAdmin } from '../supabase'
import { getUserPlanOrThrow } from '../middleware'
import { isMissingDbObject, warnMissingOnce } from '../db-compat'
import type { ScopeLevel } from './scope-logic'
import type { SsoProvider } from './oidc-logic'

export interface GovSettings {
  record_scopes_enabled: boolean
  default_scope_agent: ScopeLevel
  default_scope_viewer: ScopeLevel
  enforce_2fa_members: boolean
  ip_allowlist_enabled: boolean
  ip_allowlist: string[]
  ip_allowlist_api: boolean
  ip_owner_exempt: boolean
  sso_enabled: boolean
  sso_enforced: boolean
  sso_provider: SsoProvider | null
  sso_issuer: string | null
  sso_client_id: string | null
  sso_client_secret_enc: string | null
  sso_domains: string[]
  privacy_laws: string[]
  consent_text: string | null
  dsr_contact_email: string | null
  recycle_bin_days: number
  backup_schedule: 'off' | 'daily' | 'weekly'
  backup_keep: number
  backup_next_at: string | null
  updated_at?: string | null
}

export const DEFAULT_GOV_SETTINGS: GovSettings = {
  record_scopes_enabled: false,
  default_scope_agent: 'all',
  default_scope_viewer: 'all',
  enforce_2fa_members: false,
  ip_allowlist_enabled: false,
  ip_allowlist: [],
  ip_allowlist_api: false,
  ip_owner_exempt: true,
  sso_enabled: false,
  sso_enforced: false,
  sso_provider: null,
  sso_issuer: null,
  sso_client_id: null,
  sso_client_secret_enc: null,
  sso_domains: [],
  privacy_laws: [],
  consent_text: null,
  dsr_contact_email: null,
  recycle_bin_days: 30,
  backup_schedule: 'off',
  backup_keep: 4,
  backup_next_at: null,
}

/** The plan flags that switch each part on. */
export interface GovPlan {
  allow_record_scopes: boolean
  allow_audit_log: boolean
  allow_audit_export: boolean
  allow_privacy_center: boolean
  allow_login_security: boolean
  allow_sso: boolean
  allow_backups: boolean
  allow_retention_policies: boolean
  allow_agency_mode: boolean
  max_linked_workspaces: number
}

export function govPlanFrom(plan: Record<string, unknown> | null | undefined): GovPlan {
  const b = (k: string) => plan?.[k] === true
  const n = parseInt(String(plan?.max_linked_workspaces ?? '0'), 10)
  return {
    allow_record_scopes: b('allow_record_scopes'),
    allow_audit_log: b('allow_audit_log'),
    allow_audit_export: b('allow_audit_export'),
    allow_privacy_center: b('allow_privacy_center'),
    allow_login_security: b('allow_login_security'),
    allow_sso: b('allow_sso'),
    allow_backups: b('allow_backups'),
    allow_retention_policies: b('allow_retention_policies'),
    allow_agency_mode: b('allow_agency_mode'),
    max_linked_workspaces: Number.isFinite(n) ? (n < 0 ? -1 : n) : 0,
  }
}

/** Settings as they apply right now: anything the plan does not include is off. */
export function effectiveSettings(s: GovSettings, plan: GovPlan): GovSettings {
  return {
    ...s,
    record_scopes_enabled: s.record_scopes_enabled && plan.allow_record_scopes,
    enforce_2fa_members: s.enforce_2fa_members && plan.allow_login_security,
    ip_allowlist_enabled: s.ip_allowlist_enabled && plan.allow_login_security,
    sso_enabled: s.sso_enabled && plan.allow_sso,
    sso_enforced: s.sso_enforced && s.sso_enabled && plan.allow_sso,
    backup_schedule: plan.allow_backups ? s.backup_schedule : 'off',
  }
}

const TTL_MS = 30_000
const cache = new Map<string, { v: { raw: GovSettings; plan: GovPlan; effective: GovSettings; ok: boolean }; exp: number }>()
let missingUntil = 0

function normalize(row: Record<string, unknown> | null): GovSettings {
  if (!row) return { ...DEFAULT_GOV_SETTINGS }
  const out = { ...DEFAULT_GOV_SETTINGS } as unknown as Record<string, unknown>
  for (const k of Object.keys(DEFAULT_GOV_SETTINGS)) if (row[k] !== undefined && row[k] !== null) out[k] = row[k]
  out.updated_at = (row.updated_at as string) || null
  return out as unknown as GovSettings
}

/**
 * Raw settings, plan flags and effective settings of an account. Never
 * throws: any failure → defaults (everything off) with `ok: false`, for
 * callers that must not take "could not read" for "off".
 */
export async function loadGov(ownerId: string, opts: { fresh?: boolean } = {}): Promise<{ raw: GovSettings; plan: GovPlan; effective: GovSettings; ok: boolean }> {
  const now = Date.now()
  const hit = cache.get(ownerId)
  if (!opts.fresh && hit && hit.exp > now) return hit.v
  let row: Record<string, unknown> | null = null
  let ok = true
  if (missingUntil <= now) {
    try {
      const { data, error } = await supabaseAdmin().from('governance_settings').select('*').eq('user_id', ownerId).maybeSingle()
      if (error) {
        ok = false
        if (isMissingDbObject(error)) { warnMissingOnce('governance_settings (240)', error); missingUntil = now + 5 * 60_000; ok = true }
        else console.error('[governance] settings lookup failed:', error.message)
      } else row = data as Record<string, unknown> | null
    } catch (e) {
      ok = false
      console.error('[governance] settings lookup error:', e)
    }
  }
  const raw = normalize(row)
  // The plan only matters when something is configured.
  let planRow: Record<string, unknown> | null = null
  if (row) {
    try { planRow = await getUserPlanOrThrow(ownerId) } catch (e) {
      ok = false
      console.error('[governance] plan lookup failed:', e)
    }
  }
  const plan = govPlanFrom(planRow)
  const v = { raw, plan, effective: effectiveSettings(raw, plan), ok }
  if (ok) {
    cache.set(ownerId, { v, exp: now + TTL_MS })
    if (cache.size > 5000) cache.forEach((x, k) => { if (x.exp <= now) cache.delete(k) })
  }
  return v
}

/** Effective settings only (the common case in the request path). */
export async function govSettings(ownerId: string): Promise<GovSettings> {
  return (await loadGov(ownerId)).effective
}

export function forgetGov(ownerId: string) {
  cache.delete(ownerId)
}

/** Upserts some settings columns; returns the new raw settings. Throws on DB errors. */
export async function saveGov(ownerId: string, patch: Partial<GovSettings>): Promise<GovSettings> {
  const { data, error } = await supabaseAdmin().from('governance_settings')
    .upsert({ user_id: ownerId, ...patch, updated_at: new Date().toISOString() }, { onConflict: 'user_id' })
    .select('*').single()
  if (error) throw error
  forgetGov(ownerId)
  return normalize(data as Record<string, unknown>)
}

/** Settings safe to send to the browser (the SSO client secret never leaves). */
export function publicSettings(s: GovSettings) {
  const { sso_client_secret_enc, ...rest } = s
  return { ...rest, sso_client_secret_set: !!sso_client_secret_enc }
}
