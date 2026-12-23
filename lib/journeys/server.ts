// CRM journeys / sandbox / landing pages — server helpers: auth + plan gate,
// errors, settings. Every query is scoped to the account owner (user_id).
import type { NextApiRequest, NextApiResponse } from 'next'
import { randomBytes } from 'crypto'
import { supabaseAdmin } from '@/lib/supabase'
import { requireMemberAccess, type JWTPayload } from '@/lib/auth'
import { isMissingDbObject } from '@/lib/db-compat'
import { journeyAccess, type JourneyAccess } from './plan'
import { DEFAULT_ACCOUNT_SETTINGS, DEFAULT_JOURNEY_SETTINGS, type JourneyAccountSettings, type JourneySettings } from './types'
import './wire' // connects the other areas' journey adapters (channels, sequences) on the server

export type DB = ReturnType<typeof supabaseAdmin>

export class NotMigrated extends Error { constructor() { super('not_migrated') } }
export class HttpError extends Error {
  constructor(public status: number, public code: string, message?: string, public extra?: Record<string, unknown>) { super(message || code) }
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
  if (e instanceof NotMigrated) return res.status(503).json({ error: 'Journeys are not set up on this server yet', code: 'not_migrated' })
  if (e instanceof HttpError) return res.status(e.status).json({ error: e.message, code: e.code, ...(e.extra || {}) })
  console.error('[journeys] error:', (e as Error)?.message)
  return res.status(500).json({ error: 'Something went wrong' })
}

export type JourneyFeature = 'journeys' | 'sandbox' | 'landing'
const FEATURE_FLAG: Record<JourneyFeature, string> = { journeys: 'allow_journeys', sandbox: 'allow_flow_sandbox', landing: 'allow_landing_pages' }

export const refusePlan = (res: NextApiResponse, feature: JourneyFeature) =>
  res.status(403).json({ error: 'Your plan does not include this feature', code: 'plan_feature', feature: FEATURE_FLAG[feature], upgrade_required: true })

export interface Ctx { user: JWTPayload; db: DB; access: JourneyAccess; userId: string; actorId: string }

/**
 * requireMemberAccess('journeys') + the plan flag for `feature` (any of
 * `features` when several screens share an endpoint). Writes the 401/403
 * response itself and returns null when refused. `lapsed`: also without the plan —
 * what is there can still be looked at, paused and stopped.
 */
export async function requireJourneys(req: NextApiRequest, res: NextApiResponse, features: JourneyFeature | JourneyFeature[], opts: { write?: boolean; lapsed?: boolean } = {}): Promise<Ctx | null> {
  const user = await requireMemberAccess(req, res, 'journeys', opts)
  if (!user) return null
  let access: JourneyAccess
  try {
    access = await journeyAccess(user.userId)
  } catch (e) {
    console.error('[journeys] plan lookup failed:', (e as Error)?.message)
    res.status(503).json({ error: 'Service unavailable' })
    return null
  }
  const list = Array.isArray(features) ? features : [features]
  if (!opts.lapsed && !list.some(f => access[f])) {
    refusePlan(res, list[0])
    return null
  }
  return { user, db: supabaseAdmin(), access, userId: user.userId, actorId: user.actualUserId || user.userId }
}

export const str = (v: unknown, max = 500): string => (typeof v === 'string' ? v.trim().slice(0, max) : '')
export const isUuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)
const int = (v: unknown, d: number, lo: number, hi: number) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d }

// ── Settings ──────────────────────────────────────────────────────────────────

export function normalizeAccountSettings(row: Record<string, unknown> | null | undefined): JourneyAccountSettings {
  const r = { ...DEFAULT_ACCOUNT_SETTINGS, ...(row || {}) } as Record<string, unknown>
  return {
    max_sends_contact_day: int(r.max_sends_contact_day, 3, 0, 50),
    max_sends_contact_week: int(r.max_sends_contact_week, 10, 0, 200),
    respect_quiet_hours: r.respect_quiet_hours !== false,
    respect_budget: r.respect_budget !== false,
    instance_id: isUuid(r.instance_id) ? r.instance_id : null,
  }
}

export async function loadAccountSettings(db: DB, userId: string): Promise<JourneyAccountSettings & { webhook_secret: string | null }> {
  const { data, error } = await db.from('journey_settings').select('*').eq('user_id', userId).maybeSingle()
  if (error) { if (isMissingDbObject(error)) throw new NotMigrated(); throw new Error(error.message) }
  return { ...normalizeAccountSettings(data as Record<string, unknown> | null), webhook_secret: (data?.webhook_secret as string) || null }
}

/** The secret that signs "call webhook" requests (created on first use). */
export async function ensureWebhookSecret(db: DB, userId: string): Promise<string> {
  const s = await loadAccountSettings(db, userId)
  if (s.webhook_secret) return s.webhook_secret
  const secret = `jwh_${randomBytes(24).toString('hex')}`
  check(await db.from('journey_settings').upsert({ user_id: userId, webhook_secret: secret, updated_at: new Date().toISOString() }, { onConflict: 'user_id' }))
  return secret
}

export function normalizeJourneySettings(raw: unknown): JourneySettings {
  const r = { ...DEFAULT_JOURNEY_SETTINGS, ...((raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>) } as Record<string, unknown>
  return {
    reentry: r.reentry === 'never' || r.reentry === 'always' ? r.reentry : 'after_finish',
    reentry_cooldown_days: int(r.reentry_cooldown_days, 0, 0, 365),
    max_enrolments: int(r.max_enrolments, 0, 0, 10_000_000),
    max_active: int(r.max_active, 0, 0, 10_000_000),
    skip_opted_out: r.skip_opted_out !== false,
    max_sends_contact_day: int(r.max_sends_contact_day, 0, 0, 50),
  }
}

export const monthStartIso = (d = new Date()) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString()
