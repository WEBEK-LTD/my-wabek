// CRM server helpers: access (team section + plan), people of an account,
// lifecycle changes with history, and DB error answers. Server-only.
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireMemberAccess, type JWTPayload } from '@/lib/auth'
import { getUserPlanOrThrow } from '@/lib/middleware'
import { isMissingDbObject } from '@/lib/db-compat'
import { crmPlanFeatures, type CrmPlanFeatures } from './contacts-plan'
import { isLifecycleStage, type LifecycleStage } from './core'

export type DB = ReturnType<typeof supabaseAdmin>

export interface CrmContext {
  user: JWTPayload
  /** Account owner id: every CRM row is scoped to it. */
  ownerId: string
  /** The person acting (team member or owner). */
  actorId: string
  plan: CrmPlanFeatures
  db: DB
}

type CrmFeature = 'allow_crm_customers' | 'allow_crm_dedupe' | 'allow_lead_scoring'

export async function crmPlanFor(ownerId: string): Promise<CrmPlanFeatures> {
  return crmPlanFeatures(await getUserPlanOrThrow(ownerId))
}

/**
 * requireMemberAccess(…'crm') + the plan's CRM feature. Answers 401/403/503
 * itself and returns null when the request must stop.
 * 403 bodies: { code: 'member_forbidden' } (team role) or
 * { code: 'plan_feature', feature, upgrade_required: true } (plan).
 */
export async function requireCrm(
  req: NextApiRequest, res: NextApiResponse,
  opts: { write?: boolean; feature?: CrmFeature } = {},
): Promise<CrmContext | null> {
  const user = await requireMemberAccess(req, res, 'crm', opts.write === undefined ? {} : { write: opts.write })
  if (!user) return null
  let plan: CrmPlanFeatures
  try {
    plan = await crmPlanFor(user.userId)
  } catch (e) {
    console.error('[crm] plan lookup failed:', (e as Error).message)
    res.status(503).json({ error: 'Service unavailable' })
    return null
  }
  const feature = opts.feature || 'allow_crm_customers'
  if (!plan.allow_crm_customers || !plan[feature]) {
    res.status(403).json({ error: 'Your plan does not include this CRM feature. Upgrade to use it.', code: 'plan_feature', feature, upgrade_required: true })
    return null
  }
  return { user, ownerId: user.userId, actorId: user.actualUserId || user.userId, plan, db: supabaseAdmin() }
}

/** 503 crm_not_migrated when migration 110 is missing, else 500. Always logs. */
export function crmDbError(res: NextApiResponse, error: unknown, where: string) {
  const msg = (error as { message?: string })?.message || String(error)
  if (isMissingDbObject(error)) {
    console.warn(`[crm] ${where}: migration 110 not applied?`, msg)
    return res.status(503).json({ error: 'The CRM is being set up. Please try again shortly.', code: 'crm_not_migrated' })
  }
  console.error(`[crm] ${where}:`, msg)
  return res.status(500).json({ error: 'Something went wrong. Please try again.' })
}

export const str = (v: unknown): string => (Array.isArray(v) ? str(v[0]) : typeof v === 'string' ? v : '')

/* ── People of the account (owner + active team members) ─────────────────── */

export interface Person { id: string; name: string; email: string; avatar_url: string | null; role: 'owner' | 'admin' | 'agent' | 'viewer' }

export async function accountPeople(db: DB, ownerId: string): Promise<Person[]> {
  const [{ data: owner }, { data: members }] = await Promise.all([
    db.from('users').select('*').eq('id', ownerId).maybeSingle(),
    db.from('team_members').select('user_id, name, email, role').eq('owner_id', ownerId).eq('status', 'active').not('user_id', 'is', null).limit(200),
  ])
  const out: Person[] = []
  if (owner) out.push({ id: owner.id, name: owner.name || owner.email, email: owner.email, avatar_url: owner.avatar_url || null, role: 'owner' })
  const ids = (members || []).map(m => m.user_id as string)
  const avatars = new Map<string, string | null>()
  if (ids.length) {
    const { data: rows } = await db.from('users').select('*').in('id', ids)
    for (const r of rows || []) avatars.set(r.id, r.avatar_url || null)
  }
  for (const m of members || []) {
    const role = m.role === 'admin' || m.role === 'agent' ? m.role : 'viewer'
    out.push({ id: m.user_id as string, name: (m.name as string) || (m.email as string), email: m.email as string, avatar_url: avatars.get(m.user_id as string) ?? null, role })
  }
  return out
}

export async function isAccountPerson(db: DB, ownerId: string, id: string): Promise<boolean> {
  if (id === ownerId) return true
  const { data } = await db.from('team_members').select('id').eq('owner_id', ownerId).eq('user_id', id).eq('status', 'active').limit(1)
  return !!data?.length
}

/** The first of these people who is still in the account, else its owner. */
export async function activeOrOwner(db: DB, ownerId: string, ids: (string | null | undefined)[]): Promise<string> {
  for (const id of ids) if (id && await isAccountPerson(db, ownerId, id)) return id
  return ownerId
}

/* ── Lifecycle ────────────────────────────────────────────────────────────── */

/**
 * Move contacts to `stage`, recording one history row per contact that
 * actually changes. Returns how many changed. Throws on DB errors.
 */
export async function setLifecycle(
  db: DB, ownerId: string, contactIds: string[], stage: LifecycleStage,
  by: string | null, reason: 'manual' | 'bulk' | 'api' | 'merge' | 'auto',
): Promise<number> {
  if (!isLifecycleStage(stage) || !contactIds.length) return 0
  let changed = 0
  for (let i = 0; i < contactIds.length; i += 200) {
    const part = contactIds.slice(i, i + 200)
    const { data: rows, error } = await db.from('contacts').select('id, lifecycle_stage')
      .eq('user_id', ownerId).in('id', part).neq('lifecycle_stage', stage)
    if (error) throw error
    if (!rows?.length) continue
    const now = new Date().toISOString()
    const { error: upErr } = await db.from('contacts').update({ lifecycle_stage: stage, lifecycle_changed_at: now, updated_at: now })
      .eq('user_id', ownerId).in('id', rows.map(r => r.id))
    if (upErr) throw upErr
    const { error: hErr } = await db.from('crm_lifecycle_history').insert(rows.map(r => ({
      user_id: ownerId, contact_id: r.id, from_stage: r.lifecycle_stage || null, to_stage: stage, changed_by: by, reason,
    })))
    if (hErr) console.error('[crm] lifecycle history insert failed:', hErr.message)
    changed += rows.length
  }
  return changed
}

/** The contact of this account (selected columns) or null. */
export async function ownContact(db: DB, ownerId: string, id: string, select = '*') {
  const { data, error } = await db.from('contacts').select(select).eq('id', id).eq('user_id', ownerId).maybeSingle()
  if (error) throw error
  return data as Record<string, unknown> | null
}
