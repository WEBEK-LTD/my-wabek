// CRM AI — server-side access, settings, quotas and metering.
// Every query is scoped to the account owner (user_id). Pure rules live in
// ./core.ts, customer-text safety in ./safety.ts, model calls in ./provider.ts.
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { memberCan, requireAuth, type JWTPayload, type MemberArea } from '@/lib/auth'
import { getUserPlanOrThrow } from '@/lib/middleware'
import { isMissingDbObject, warnMissingOnce } from '@/lib/db-compat'
import type { MessageFilter } from '@/lib/governance/scope'
import { AI_FEATURES, FEATURE_PLAN, monthStart, underLimit, type AiFeature, type ExtractMode } from './core'
import { aiComplete, aiConfigured, AiUnavailable, type CompleteInput, type CompleteOutput } from './provider'

export type DB = ReturnType<typeof supabaseAdmin>

// ── Errors ────────────────────────────────────────────────────────────────────

export class NotMigrated extends Error { constructor() { super('not_migrated') } }
export class AiError extends Error {
  constructor(public code: string, public status = 400, message?: string) { super(message || code) }
}

export function check<T>(r: { data: T; error: unknown }): T {
  if (r.error) {
    if (isMissingDbObject(r.error)) throw new NotMigrated()
    throw new Error((r.error as { message?: string })?.message || 'db error')
  }
  return r.data
}

export function sendError(res: NextApiResponse, e: unknown) {
  if (e instanceof NotMigrated) return res.status(503).json({ error: 'AI features are not set up on this server yet', code: 'not_migrated' })
  if (e instanceof AiUnavailable) return res.status(503).json({ error: 'AI is not configured', code: e.message })
  if (e instanceof AiError) return res.status(e.status).json({ error: e.message, code: e.code })
  console.error('[ai-crm] error:', (e as Error)?.message)
  return res.status(500).json({ error: 'Something went wrong' })
}

// ── Plan access ───────────────────────────────────────────────────────────────

export interface Access {
  features: Record<AiFeature, boolean>
  autoSummary: boolean
  limits: Record<AiFeature, number>
}

const num = (v: unknown, d: number) => { const n = parseInt(String(v ?? ''), 10); return Number.isFinite(n) ? n : d }

export function accessFromPlan(plan: Record<string, unknown> | null): Access {
  const features = {} as Record<AiFeature, boolean>
  const limits = {} as Record<AiFeature, number>
  for (const f of AI_FEATURES) {
    // No plan configured at all → not limited (like checkPlanFeature).
    features[f] = plan ? plan[FEATURE_PLAN[f].flag] === true : true
    limits[f] = plan ? num(plan[FEATURE_PLAN[f].limit], 0) : -1
  }
  return { features, limits, autoSummary: plan ? plan.allow_ai_summary === true && plan.allow_ai_auto_summary === true : true }
}

export async function planAccess(ownerId: string): Promise<Access> {
  return accessFromPlan(await getUserPlanOrThrow(ownerId))
}

// ── Settings ──────────────────────────────────────────────────────────────────

export interface AiSettings {
  enabled: boolean
  summary_auto: boolean
  extract_mode: ExtractMode
  extract_threshold: number
  extract_fields: string[]
  sentiment_enabled: boolean
  sentiment_routing: boolean
  transcription_enabled: boolean
  translation_enabled: boolean
  tone_enabled: boolean
  coaching_enabled: boolean
  coaching_daily_cap: number
}

export const SETTINGS_DEFAULTS: AiSettings = {
  enabled: true, summary_auto: false, extract_mode: 'suggest', extract_threshold: 0.9, extract_fields: [],
  sentiment_enabled: true, sentiment_routing: true, transcription_enabled: true, translation_enabled: true,
  tone_enabled: false, coaching_enabled: false, coaching_daily_cap: 200,
}

export function withDefaults(row: Partial<AiSettings> | null | undefined): AiSettings {
  const s = { ...SETTINGS_DEFAULTS, ...(row || {}) } as AiSettings
  s.extract_threshold = Math.min(1, Math.max(0.5, Number(s.extract_threshold) || 0.9))
  if (!['off', 'suggest', 'auto'].includes(s.extract_mode)) s.extract_mode = 'suggest'
  s.extract_fields = Array.isArray(s.extract_fields) ? s.extract_fields.filter(k => /^[A-Za-z0-9_.-]{1,64}$/.test(k)).slice(0, 50) : []
  return s
}

/** Settings row with defaults; a missing table gives the defaults (feature works once migrated). */
export async function loadSettings(db: DB, ownerId: string): Promise<AiSettings> {
  const { data, error } = await db.from('ai_crm_settings').select('*').eq('user_id', ownerId).maybeSingle()
  if (error) {
    if (isMissingDbObject(error)) { warnMissingOnce('ai_crm_settings', error); return { ...SETTINGS_DEFAULTS, enabled: false } }
    throw error
  }
  return withDefaults(data as Partial<AiSettings> | null)
}

const SETTING_FOR: Partial<Record<AiFeature, keyof AiSettings>> = {
  sentiment: 'sentiment_enabled', transcription: 'transcription_enabled', translation: 'translation_enabled',
  tone: 'tone_enabled', coaching: 'coaching_enabled',
}

/** Plan flag + account off switch + the feature's own toggle. */
export function featureOn(access: Access, settings: AiSettings, f: AiFeature): boolean {
  if (!access.features[f] || !settings.enabled) return false
  if (f === 'extraction') return settings.extract_mode !== 'off'
  const k = SETTING_FOR[f]
  return k ? settings[k] === true : true
}

// ── Quota + metering ──────────────────────────────────────────────────────────

/**
 * Atomically consumes `amount` units of the feature's monthly quota
 * (ai_consume_quota, migration 220). A missing function allows the call (and
 * logs) so features keep working before the migration; other errors deny.
 */
export async function consumeQuota(ownerId: string, f: AiFeature, limit: number, amount = 1): Promise<boolean> {
  if (limit === 0) return false
  const { data, error } = await supabaseAdmin().rpc('ai_consume_quota', { p_user: ownerId, p_feature: f, p_limit: limit, p_amount: amount })
  if (error) {
    if (isMissingDbObject(error)) { warnMissingOnce('ai_consume_quota()', error); return true }
    console.error(`[ai-crm] quota error code=${(error as { code?: string }).code}`)
    return false
  }
  return data === true
}

/** Gives units back when no usable answer came (ai_release_quota, migration 424). */
export async function releaseQuota(ownerId: string, f: AiFeature, amount = 1): Promise<void> {
  const { error } = await supabaseAdmin().rpc('ai_release_quota', { p_user: ownerId, p_feature: f, p_amount: amount })
  if (!error) return
  if (isMissingDbObject(error)) warnMissingOnce('ai_release_quota()', error)
  else console.error('[ai-crm] giving quota back failed:', (error as { message?: string }).message)
}

export async function addTokens(ownerId: string, f: AiFeature, out: Pick<CompleteOutput, 'inputTokens' | 'outputTokens'>): Promise<void> {
  const { error } = await supabaseAdmin().rpc('ai_add_tokens', { p_user: ownerId, p_feature: f, p_in: out.inputTokens | 0, p_out: out.outputTokens | 0 })
  if (error && !isMissingDbObject(error)) console.error('[ai-crm] token metering failed:', (error as { message?: string }).message)
}

/**
 * One metered model call: quota first (refused → AiError quota_exceeded, given
 * back when the call fails), tokens recorded after.
 */
export async function meteredComplete(ownerId: string, f: AiFeature, access: Access, input: CompleteInput): Promise<CompleteOutput> {
  if (!(await aiConfigured())) throw new AiUnavailable()
  if (!(await consumeQuota(ownerId, f, access.limits[f]))) throw new AiError('quota_exceeded', 429, 'Monthly AI limit reached for this feature')
  try {
    const out = await aiComplete(input)
    await addTokens(ownerId, f, out)
    return out
  } catch (e) {
    await releaseQuota(ownerId, f)
    throw e
  }
}

export interface UsageRow { feature: AiFeature; used: number; limit: number; input_tokens: number; output_tokens: number }

export async function monthUsage(db: DB, ownerId: string, access: Access): Promise<UsageRow[]> {
  const { data, error } = await db.from('ai_usage_monthly').select('feature, used, input_tokens, output_tokens').eq('user_id', ownerId).eq('month', monthStart())
  if (error && !isMissingDbObject(error)) throw error
  const rows = (data || []) as { feature: string; used: number; input_tokens: number; output_tokens: number }[]
  return AI_FEATURES.map(f => {
    const r = rows.find(x => x.feature === f)
    return { feature: f, used: r?.used || 0, limit: access.limits[f], input_tokens: Number(r?.input_tokens || 0), output_tokens: Number(r?.output_tokens || 0) }
  })
}

export const quotaLeft = (u: UsageRow) => (u.limit < 0 ? -1 : Math.max(0, u.limit - u.used))
export { underLimit }

// ── Request context ───────────────────────────────────────────────────────────

export interface Ctx { user: JWTPayload; db: DB; ownerId: string; actorId: string; access: Access; settings: AiSettings }

/**
 * Team permission on `area` (any of them) + plan + settings. `feature` (optional) must be on
 * for this account. Writes the 401/403 itself and returns null when refused.
 */
export async function requireAi(req: NextApiRequest, res: NextApiResponse, area: MemberArea | MemberArea[], opts: { write?: boolean; feature?: AiFeature } = {}): Promise<Ctx | null> {
  const user = await requireAuth(req, res)
  if (!user) return null
  const method = opts.write === undefined ? String(req.method || 'GET') : (opts.write ? 'POST' : 'GET')
  // Any of the areas is enough (e.g. a summary is read from the inbox or the CRM profile).
  if (!(Array.isArray(area) ? area : [area]).some(a => memberCan(user, a, method))) {
    res.status(403).json({ error: 'Your team role does not allow this action', code: 'member_forbidden', role: user.memberRole || 'viewer' })
    return null
  }
  const db = supabaseAdmin()
  let access: Access, settings: AiSettings
  try {
    [access, settings] = await Promise.all([planAccess(user.userId), loadSettings(db, user.userId)])
  } catch (e) {
    console.error('[ai-crm] context failed:', (e as Error)?.message)
    res.status(503).json({ error: 'Service unavailable' })
    return null
  }
  if (opts.feature && !access.features[opts.feature]) {
    res.status(403).json({ error: 'Your plan does not include this feature', code: 'plan_feature', feature: FEATURE_PLAN[opts.feature].flag, upgrade_required: true })
    return null
  }
  if (opts.feature && !featureOn(access, settings, opts.feature)) {
    res.status(409).json({ error: 'This AI feature is turned off for the account', code: 'feature_off', feature: opts.feature })
    return null
  }
  return { user, db, ownerId: user.userId, actorId: user.actualUserId || user.userId, access, settings }
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID_RE.test(v)

/** Contact of this account, or null. */
export async function ownContact(db: DB, ownerId: string, id: string, select = 'id, name, phone, email, variables, lifecycle_stage, tags, ai_opted_out') {
  const { data, error } = await db.from('contacts').select(select).eq('id', id).eq('user_id', ownerId).maybeSingle()
  if (error) throw error
  return data as Record<string, any> | null // eslint-disable-line @typescript-eslint/no-explicit-any
}

/** Recent messages of a contact (oldest first), optionally on one number or only the threads its reader may see. */
export async function recentMessages(db: DB, ownerId: string, contactId: string, opts: { limit?: number; instanceId?: string | null; since?: string | null; threads?: MessageFilter | null } = {}) {
  let q = db.from('messages').select('id, direction, content, type, created_at, meta, instance_id')
    .eq('user_id', ownerId).eq('contact_id', contactId).order('created_at', { ascending: false }).limit(Math.min(opts.limit || 40, 200))
  if (opts.instanceId) q = q.eq('instance_id', opts.instanceId)
  if (opts.since) q = q.gte('created_at', opts.since)
  if (opts.threads) q = opts.threads(q)
  const { data, error } = await q
  if (error) throw error
  return ((data || []) as { id: string; direction: string; content: string | null; type: string; created_at: string; meta: Record<string, unknown> | null; instance_id: string | null }[]).reverse()
}
