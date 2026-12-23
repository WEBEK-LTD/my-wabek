// CRM voice & video — server-side access, settings, credentials and usage.
// Every query is scoped to the account owner (user_id). Pure rules live in
// ./plan.ts, ./costs.ts, ./voice/rules.ts and ./video/text.ts.
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireMemberAccess, type JWTPayload } from '@/lib/auth'
import { recordAccess, type RecordAccess } from '@/lib/governance/scope'
import { getUserPlanOrThrow } from '@/lib/middleware'
import { isMissingDbObject } from '@/lib/db-compat'
import { encryptSecret, decryptSecret } from '@/lib/secret-box'
import { vvAccessFromPlan, effectiveCap, monthKey, remaining, type VvAccess } from './plan'
import { mergeRates, type Rates } from './costs'
import type { Provider } from './credentials-spec'

export type DB = ReturnType<typeof supabaseAdmin>

export class NotMigrated extends Error { constructor() { super('not_migrated') } }
export class VvError extends Error {
  constructor(public status: number, public code: string, message: string, public extra: Record<string, unknown> = {}) { super(message) }
}

/** Throws NotMigrated for a missing table/column, rethrows other DB errors. */
export function check<T>(r: { data: T; error: unknown }): T {
  if (r.error) {
    if (isMissingDbObject(r.error)) throw new NotMigrated()
    throw new Error((r.error as { message?: string })?.message || 'db error')
  }
  return r.data
}

export function sendError(res: NextApiResponse, e: unknown) {
  if (e instanceof NotMigrated) return res.status(503).json({ error: 'Voice & video is not set up on this server yet', code: 'not_migrated' })
  if (e instanceof VvError) return res.status(e.status).json({ error: e.message, code: e.code, ...e.extra })
  console.error('[voice-video] error:', (e as Error)?.message)
  return res.status(500).json({ error: 'Something went wrong' })
}

// ── Plan access ───────────────────────────────────────────────────────────────

/** Plan flags (migration 310). No Free plan configured at all → nothing (paid, provider-backed features). */
export async function planAccess(userId: string): Promise<VvAccess> {
  return vvAccessFromPlan(await getUserPlanOrThrow(userId))
}

export type Feature = 'voice' | 'video'
export interface Ctx { user: JWTPayload; db: DB; access: VvAccess; records: RecordAccess; userId: string; actorId: string }

/**
 * requireMemberAccess('voice_video') + the plan flag for `feature` (null = either).
 * Writes the 401/403 response itself and returns null when refused.
 */
export async function requireVoiceVideo(req: NextApiRequest, res: NextApiResponse, feature: Feature | null, opts: { write?: boolean } = {}): Promise<Ctx | null> {
  const user = await requireMemberAccess(req, res, 'voice_video', opts)
  if (!user) return null
  let access: VvAccess
  try {
    access = await planAccess(user.userId)
  } catch (e) {
    console.error('[voice-video] plan lookup failed:', (e as Error)?.message)
    res.status(503).json({ error: 'Service unavailable' })
    return null
  }
  const ok = feature === null ? access.voice || access.video : access[feature]
  if (!ok) {
    const f = feature === 'video' ? 'allow_ai_videos' : 'allow_voice_bot'
    res.status(403).json({ error: 'Your plan does not include this feature', code: 'plan_feature', feature: f, upgrade_required: true })
    return null
  }
  return { user, db: supabaseAdmin(), access, records: await recordAccess(user), userId: user.userId, actorId: user.actualUserId || user.userId }
}

export interface CallStats { calls: number; minutes: number; resolved: number; booked: number; handed_off: number; avg_seconds: number }

/** Totals of the calls since `since`, limited like the list itself (only the person's own customers). */
export async function callStats(ctx: Pick<Ctx, 'db' | 'userId' | 'records'>, since: string): Promise<CallStats> {
  const { scope, branches } = ctx.records
  const rows = check(await ctx.db.rpc('voice_call_stats', { p_user: ctx.userId, p_since: since, p_owners: scope.mode === 'all' ? null : scope.memberIds, p_branches: branches || null })) as Record<string, unknown>[] | null
  const n = (k: string) => Number(rows?.[0]?.[k]) || 0
  return { calls: n('calls'), minutes: n('minutes'), resolved: n('resolved'), booked: n('booked'), handed_off: n('handed_off'), avg_seconds: n('avg_seconds') }
}

/** First moment of the usage month (UTC, like the quota). */
export const usageMonthStart = (now = new Date()) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString()

// ── Settings ──────────────────────────────────────────────────────────────────

export interface Settings {
  user_id: string
  voice_enabled: boolean; voice_enabled_at: string | null; voice_cost_ack: Record<string, unknown> | null; voice_minutes_cap: number | null
  video_enabled: boolean; video_enabled_at: string | null; video_cost_ack: Record<string, unknown> | null; videos_cap: number | null
  cost_rates: Record<string, unknown>; alert_pct: number; alerts_sent: Record<string, string>
}

export const defaultSettings = (userId: string): Settings => ({
  user_id: userId, voice_enabled: false, voice_enabled_at: null, voice_cost_ack: null, voice_minutes_cap: null,
  video_enabled: false, video_enabled_at: null, video_cost_ack: null, videos_cap: null,
  cost_rates: {}, alert_pct: 80, alerts_sent: {},
})

export async function loadSettings(db: DB, userId: string): Promise<Settings> {
  const row = check(await db.from('voice_video_settings').select('*').eq('user_id', userId).maybeSingle()) as Partial<Settings> | null
  return { ...defaultSettings(userId), ...(row || {}) } as Settings
}

export const ratesOf = (s: Settings): Rates => mergeRates(s.cost_rates)

// ── Usage ─────────────────────────────────────────────────────────────────────

export type UsageKind = 'voice_minutes' | 'videos'

export async function usageThisMonth(db: DB, userId: string, month = monthKey()): Promise<Record<UsageKind, { quantity: number; cost: number }>> {
  const rows = check(await db.from('vv_usage').select('kind, quantity, cost_estimate').eq('user_id', userId).eq('month', month)) as { kind: UsageKind; quantity: number; cost_estimate: number }[] | null
  const out = { voice_minutes: { quantity: 0, cost: 0 }, videos: { quantity: 0, cost: 0 } }
  for (const r of rows || []) if (r.kind in out) out[r.kind] = { quantity: Number(r.quantity) || 0, cost: Number(r.cost_estimate) || 0 }
  return out
}

export function capsOf(access: VvAccess, s: Settings): { minutes: number; videos: number } {
  return { minutes: effectiveCap(access.maxMinutesMonth, s.voice_minutes_cap), videos: effectiveCap(access.maxVideosMonth, s.videos_cap) }
}

/** Atomically reserve (or release, with a negative qty) units under the cap. Returns the granted quantity. */
export async function reserveUsage(db: DB, userId: string, kind: UsageKind, qty: number, cap: number, opts: { partial?: boolean; cost?: number; month?: string } = {}): Promise<number> {
  const { data, error } = await db.rpc('vv_reserve_usage', {
    p_user: userId, p_month: opts.month || monthKey(), p_kind: kind, p_qty: qty, p_cap: cap, p_partial: !!opts.partial, p_cost: opts.cost || 0,
  })
  if (error) { if (isMissingDbObject(error)) throw new NotMigrated(); throw new Error(error.message) }
  return Number(data) || 0
}

/** Minutes the account can still use this month (live calls are counted in by the caller). */
export async function minutesLeft(db: DB, userId: string, access: VvAccess, s: Settings): Promise<number> {
  const cap = capsOf(access, s).minutes
  if (cap < 0) return Infinity
  const used = (await usageThisMonth(db, userId)).voice_minutes.quantity
  const { data: live } = await db.from('voice_calls').select('started_at').eq('user_id', userId).eq('status', 'in_progress')
  const liveMin = (live || []).reduce((n: number, c: { started_at: string }) => n + Math.ceil(Math.max(0, Date.now() - Date.parse(c.started_at)) / 60_000), 0)
  return remaining(cap, used + liveMin)
}

// ── Credentials (encrypted, account-owned) ────────────────────────────────────

const aad = (userId: string, p: Provider) => `voice_video_credentials:${userId}:${p}`

export async function saveCredential(db: DB, userId: string, actorId: string, p: Provider, secret: Record<string, string>, meta: Record<string, string>) {
  const enc = encryptSecret(JSON.stringify(secret), aad(userId, p))
  check(await db.from('voice_video_credentials').upsert({
    user_id: userId, provider: p, secret: enc, public_meta: meta, status: 'unverified', last_error: null,
    last_checked_at: null, created_by: actorId, updated_at: new Date().toISOString(),
  }, { onConflict: 'user_id,provider' }))
}

export async function setCredentialStatus(db: DB, userId: string, p: Provider, ok: boolean, error?: string | null) {
  await db.from('voice_video_credentials').update({ status: ok ? 'ok' : 'error', last_error: ok ? null : (error || 'failed').slice(0, 300), last_checked_at: new Date().toISOString() })
    .eq('user_id', userId).eq('provider', p)
}

/** Decrypted secret fields, or null when not connected / undecryptable. */
export async function getCredential(db: DB, userId: string, p: Provider): Promise<Record<string, string> | null> {
  const { data, error } = await db.from('voice_video_credentials').select('secret').eq('user_id', userId).eq('provider', p).maybeSingle()
  if (error || !data) return null
  const plain = decryptSecret((data as { secret: string }).secret, aad(userId, p))
  if (!plain) return null
  try { return JSON.parse(plain) as Record<string, string> } catch { return null }
}

export interface CredentialStatus { provider: Provider; connected: boolean; status: string; meta: Record<string, string>; last_error: string | null; last_checked_at: string | null }

export async function listCredentials(db: DB, userId: string): Promise<CredentialStatus[]> {
  const rows = check(await db.from('voice_video_credentials').select('provider, public_meta, status, last_error, last_checked_at').eq('user_id', userId)) as any[] | null
  return (rows || []).map(r => ({ provider: r.provider, connected: true, status: r.status, meta: r.public_meta || {}, last_error: r.last_error, last_checked_at: r.last_checked_at }))
}

export async function deleteCredential(db: DB, userId: string, p: Provider) {
  check(await db.from('voice_video_credentials').delete().eq('user_id', userId).eq('provider', p))
}

// ── Contacts ──────────────────────────────────────────────────────────────────

export { findOrCreateContact } from '@/lib/appointments/server'
