// Field team (roadmap #117–#121) — shared server helpers: plan access, team
// access (permission group "field_team"), errors, usage counters.
// Every query is scoped to the account owner (user_id).
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireMemberAccess, type JWTPayload } from '@/lib/auth'
import { getUserPlanOrThrow } from '@/lib/middleware'
import { isMissingDbObject } from '@/lib/db-compat'
import type { FieldPlanFeature, FieldPlanLimit } from './plan-fields'
import { loadSettings as loadGrowthSettings } from '@/lib/growth/settings'
import { publicBrand } from '@/lib/growth/public'
import { recordAccess, type RecordAccess } from '@/lib/governance/scope'

export type DB = ReturnType<typeof supabaseAdmin>

export class NotMigrated extends Error { constructor() { super('not_migrated') } }

/** Throws NotMigrated for a missing table / column, rethrows other DB errors. */
export function check<T>(r: { data: T; error: unknown }): T {
  if (r.error) {
    if (isMissingDbObject(r.error)) throw new NotMigrated()
    throw new Error((r.error as { message?: string })?.message || 'db error')
  }
  return r.data
}

export function sendError(res: NextApiResponse, e: unknown, where = 'field-team') {
  if (e instanceof NotMigrated) return res.status(503).json({ error: 'This feature is not set up on this server yet', code: 'not_migrated' })
  if (e instanceof HttpError) return res.status(e.status).json({ error: e.message, code: e.code, ...(e.extra || {}) })
  console.error(`[${where}] error:`, (e as Error)?.message)
  return res.status(500).json({ error: 'Something went wrong' })
}

export class HttpError extends Error {
  status: number
  code: string
  extra?: Record<string, unknown>
  constructor(status: number, code: string, message: string, extra?: Record<string, unknown>) {
    super(message)
    this.status = status
    this.code = code
    this.extra = extra
  }
}
export const badRequest = (code: string, message: string, field?: string) => new HttpError(400, code, message, field ? { field } : undefined)

// ── Plan ─────────────────────────────────────────────────────────────────────

export type FieldFeature = 'cards' | 'kiosk' | 'labels' | 'map' | 'challenges'
const FEATURE_COL: Record<FieldFeature, FieldPlanFeature> = {
  cards: 'allow_business_cards', kiosk: 'allow_kiosk', labels: 'allow_warranty_labels', map: 'allow_field_map', challenges: 'allow_team_challenges',
}
const LIMIT_COL: Record<FieldFeature, FieldPlanLimit> = {
  cards: 'max_business_cards', kiosk: 'max_kiosk_devices', labels: 'max_warranty_serials_month', map: 'max_geocodes_month', challenges: 'max_active_challenges',
}

export interface FieldAccess { features: Record<FieldFeature, boolean>; limits: Record<FieldFeature, number> }

const num = (v: unknown) => { const n = parseInt(String(v ?? ''), 10); return Number.isFinite(n) ? (n < 0 ? -1 : n) : 0 }

/** Plan flags (migration 305). No Free plan configured at all → not limited (like checkPlanFeature). */
export async function fieldAccess(ownerId: string): Promise<FieldAccess> {
  const plan = await getUserPlanOrThrow(ownerId)
  const keys = Object.keys(FEATURE_COL) as FieldFeature[]
  if (!plan) return { features: Object.fromEntries(keys.map(k => [k, true])) as FieldAccess['features'], limits: Object.fromEntries(keys.map(k => [k, -1])) as FieldAccess['limits'] }
  return {
    features: Object.fromEntries(keys.map(k => [k, plan[FEATURE_COL[k]] === true])) as FieldAccess['features'],
    limits: Object.fromEntries(keys.map(k => [k, num(plan[LIMIT_COL[k]])])) as FieldAccess['limits'],
  }
}

/** -1 = unlimited. */
export const underLimit = (limit: number, used: number) => limit < 0 || used < limit

export const planFeatureError = (f: FieldFeature) => ({
  error: 'Your plan does not include this feature. Upgrade your plan to use it.', code: 'plan_feature', feature: FEATURE_COL[f], upgrade_required: true,
})
export const planLimitError = (f: FieldFeature, limit: number) => ({
  error: `Your plan allows ${limit}. Upgrade your plan for more.`, code: 'plan_limit', limit, feature: LIMIT_COL[f], upgrade_required: true,
})

export interface FieldCtx { user: JWTPayload; db: DB; ownerId: string; actorId: string; access: FieldAccess; isManager: boolean; /** What the maker of the API key may see (v1). */ records?: RecordAccess }

/** Which customers the caller may see. */
export const fieldRecords = async (ctx: Pick<FieldCtx, 'user' | 'records'>): Promise<RecordAccess> => ctx.records || recordAccess(ctx.user)

/**
 * Team access on "field_team" (view for reads, edit for writes unless
 * `opts.write` says otherwise) + the plan flag. Writes the 401/403 itself.
 * `isManager` = owner or team admin (approves rewards, sees everyone's visits).
 */
export async function requireField(req: NextApiRequest, res: NextApiResponse, feature: FieldFeature, opts: { write?: boolean } = {}): Promise<FieldCtx | null> {
  const user = await requireMemberAccess(req, res, 'field_team', opts)
  if (!user) return null
  let access: FieldAccess
  try {
    access = await fieldAccess(user.userId)
  } catch (e) {
    console.error('[field-team] plan lookup failed:', (e as Error)?.message)
    res.status(503).json({ error: 'Service unavailable' })
    return null
  }
  if (!access.features[feature]) { res.status(403).json(planFeatureError(feature)); return null }
  return {
    user, db: supabaseAdmin(), ownerId: user.userId, actorId: user.actualUserId || user.userId, access,
    isManager: !user.actualUserId || user.memberRole === 'admin',
  }
}

// ── Usage counters (migration 305 field_usage) ───────────────────────────────

export const monthKey = (now = new Date()) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString().slice(0, 10)

export async function usageThisMonth(db: DB, ownerId: string): Promise<{ geocodes: number; serials: number }> {
  const { data } = await db.from('field_usage').select('geocodes, serials').eq('user_id', ownerId).eq('month', monthKey()).maybeSingle()
  const r = (data || {}) as { geocodes?: number; serials?: number }
  return { geocodes: r.geocodes || 0, serials: r.serials || 0 }
}

export async function addUsage(db: DB, ownerId: string, kind: 'geocodes' | 'serials', n: number): Promise<void> {
  const { error } = await db.rpc('field_usage_add', { p_user: ownerId, p_kind: kind, p_n: n })
  if (error) console.error('[field-team] usage update failed:', error.message)
}

// ── People ───────────────────────────────────────────────────────────────────

export interface Person { id: string; name: string; email: string | null; role: 'owner' | 'admin' | 'agent' | 'viewer'; avatar_url: string | null }

/** The owner and active team members (users.id), for pickers and leaderboards. */
export async function accountPeople(db: DB, ownerId: string): Promise<Person[]> {
  const [{ data: owner }, { data: members }] = await Promise.all([
    db.from('users').select('id, name, email, avatar_url').eq('id', ownerId).maybeSingle(),
    db.from('team_members').select('user_id, name, email, role, status').eq('owner_id', ownerId).eq('status', 'active').not('user_id', 'is', null),
  ])
  const out: Person[] = []
  const o = owner as { id: string; name?: string | null; email?: string | null; avatar_url?: string | null } | null
  if (o) out.push({ id: o.id, name: o.name || o.email || '', email: o.email || null, role: 'owner', avatar_url: o.avatar_url || null })
  const ids = (members || []).map(m => (m as { user_id: string }).user_id)
  const avatars = new Map<string, string | null>()
  if (ids.length) {
    const { data: us } = await db.from('users').select('id, avatar_url').in('id', ids)
    for (const u of us || []) avatars.set((u as { id: string }).id, (u as { avatar_url?: string | null }).avatar_url || null)
  }
  for (const m of (members || []) as { user_id: string; name: string; email: string; role: Person['role'] }[]) {
    if (m.user_id === ownerId) continue
    out.push({ id: m.user_id, name: m.name || m.email, email: m.email, role: m.role, avatar_url: avatars.get(m.user_id) || null })
  }
  return out
}

export const isUuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)
export const str = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null)

/** JSON body that tolerates a raw string. */
export function body(req: NextApiRequest): Record<string, unknown> {
  let b: unknown = req.body
  if (typeof b === 'string') { try { b = JSON.parse(b) } catch { b = {} } }
  return b && typeof b === 'object' ? (b as Record<string, unknown>) : {}
}

/** Contact of the account (null when it is not theirs). */
export async function ownContact(db: DB, ownerId: string, contactId: unknown): Promise<{ id: string; name: string | null; phone: string } | null> {
  if (!isUuid(contactId)) return null
  const { data } = await db.from('contacts').select('id, name, phone').eq('id', contactId).eq('user_id', ownerId).maybeSingle()
  return (data as { id: string; name: string | null; phone: string } | null) || null
}

export interface Brand { name: string; logo_url: string | null; color: string | null; language: string }

/** Business name / logo / colour (CRM growth brand settings, white label logo), and the owner's language. */
export async function accountBrand(db: DB, ownerId: string): Promise<Brand> {
  const { data: u } = await db.from('users').select('name, language').eq('id', ownerId).maybeSingle()
  const user = (u || {}) as { name?: string | null; language?: string | null }
  const language = ['en', 'ar', 'fr', 'tr'].includes(String(user.language)) ? String(user.language) : 'en'
  try {
    const b = await publicBrand(ownerId, await loadGrowthSettings(ownerId))
    return { name: b.company || user.name || '', logo_url: b.logo_url || null, color: b.color || null, language }
  } catch {
    return { name: user.name || '', logo_url: null, color: null, language }
  }
}
