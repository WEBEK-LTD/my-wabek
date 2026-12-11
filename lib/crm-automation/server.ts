// CRM automation — server context: team section + plan feature checks, the
// people of an account, account settings, error answers. Server-only.
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireMemberAccess, requireAuth, type JWTPayload } from '@/lib/auth'
import { getUserPlanOrThrow } from '@/lib/middleware'
import { isMissingDbObject, warnMissingOnce } from '@/lib/db-compat'
import { accountPeople, type Person } from '@/lib/crm/server'
import { automationPlanFrom, type AutomationPlan, type AutoPlanFeature } from './plan-fields'
import { parseBusinessHours, type BusinessHours } from './logic'

export type DB = ReturnType<typeof supabaseAdmin>
export type { Person }

export interface AutoCtx {
  user: JWTPayload
  /** Account owner id: every row is scoped to it. */
  ownerId: string
  /** The person acting (team member or owner). */
  actorId: string
  plan: AutomationPlan
  db: DB
}

export async function automationPlanFor(ownerId: string): Promise<AutomationPlan> {
  return automationPlanFrom(await getUserPlanOrThrow(ownerId))
}

/** Cached per runner pass: owner → plan (errors → everything off). */
export function planCache() {
  const m = new Map<string, Promise<AutomationPlan>>()
  return (ownerId: string) => {
    if (!m.has(ownerId)) m.set(ownerId, automationPlanFor(ownerId).catch(() => automationPlanFrom(null)))
    return m.get(ownerId)!
  }
}

function planDenied(res: NextApiResponse, feature: AutoPlanFeature) {
  res.status(403).json({ error: 'Your plan does not include this feature. Upgrade to use it.', code: 'plan_feature', feature, upgrade_required: true })
}

/**
 * requireMemberAccess(…'crm_automation') + (optionally) a plan feature.
 * Answers 401/403/503 itself and returns null when the request must stop.
 */
export async function requireAutomation(
  req: NextApiRequest, res: NextApiResponse,
  opts: { write?: boolean; feature?: AutoPlanFeature | AutoPlanFeature[] } = {},
): Promise<AutoCtx | null> {
  const user = await requireMemberAccess(req, res, 'crm_automation', opts.write === undefined ? {} : { write: opts.write })
  if (!user) return null
  return withPlan(user, res, opts.feature)
}

/** Any signed-in person of the account (team chat, own availability) + a plan feature. */
export async function requireAccountPerson(req: NextApiRequest, res: NextApiResponse, feature?: AutoPlanFeature): Promise<AutoCtx | null> {
  const user = await requireAuth(req, res)
  if (!user) return null
  return withPlan(user, res, feature)
}

async function withPlan(user: JWTPayload, res: NextApiResponse, feature?: AutoPlanFeature | AutoPlanFeature[]): Promise<AutoCtx | null> {
  let plan: AutomationPlan
  try {
    plan = await automationPlanFor(user.userId)
  } catch (e) {
    console.error('[crm-automation] plan lookup failed:', (e as Error).message)
    res.status(503).json({ error: 'Service unavailable' })
    return null
  }
  const needed = feature ? (Array.isArray(feature) ? feature : [feature]) : []
  // Several features: any one of them is enough (e.g. the assignment page serves #30 and #33).
  if (needed.length && !needed.some(f => plan[f])) { planDenied(res, needed[0]); return null }
  return { user, ownerId: user.userId, actorId: user.actualUserId || user.userId, plan, db: supabaseAdmin() }
}

/** 503 automation_not_migrated when migrations 190–193 are missing, else 500. Always logs. */
export function autoDbError(res: NextApiResponse, error: unknown, where: string) {
  const msg = (error as { message?: string })?.message || String(error)
  if (isMissingDbObject(error)) {
    warnMissingOnce('CRM automation tables (migrations 190–193)', error)
    return res.status(503).json({ error: 'Automation is being set up. Please try again shortly.', code: 'automation_not_migrated' })
  }
  console.error(`[crm-automation] ${where}:`, msg)
  return res.status(500).json({ error: 'Something went wrong. Please try again.' })
}

export function fieldErrors(res: NextApiResponse, errors: { field: string; code: string }[]) {
  return res.status(400).json({ error: `Invalid ${errors.map(e => e.field).join(', ')}`, code: 'invalid_fields', fields: errors })
}

export const qstr = (v: unknown): string => (Array.isArray(v) ? qstr(v[0]) : typeof v === 'string' ? v : '')

/** Throws the DB error (caught by the route's autoDbError). */
export function check<T>(r: { data: T; error: unknown }): T {
  if (r.error) throw r.error
  return r.data
}

export { accountPeople }

/** Active person ids of the account (owner + active team members). */
export async function peopleIds(db: DB, ownerId: string): Promise<string[]> {
  return (await accountPeople(db, ownerId)).map(p => p.id)
}

/* ── Account settings (crm_automation_settings) ─────────────────────────── */

export interface AutomationSettings {
  assign_enabled: boolean
  assign_strategy: 'round_robin' | 'load'
  assign_pool: string[]
  assign_conversations: boolean
  assign_deals: boolean
  respect_availability: boolean
  respect_shifts: boolean
  reassign_on_leave: boolean
  rr_cursor: string | null
  noreply_enabled: boolean
  noreply_minutes: number
  escalate_enabled: boolean
  escalate_minutes: number
  escalate_to: string | null
  noreply_business_hours: boolean
  business_hours: BusinessHours | null
}

export const DEFAULT_SETTINGS: AutomationSettings = {
  assign_enabled: false, assign_strategy: 'round_robin', assign_pool: [], assign_conversations: true, assign_deals: true,
  respect_availability: true, respect_shifts: true, reassign_on_leave: true, rr_cursor: null,
  noreply_enabled: false, noreply_minutes: 15, escalate_enabled: true, escalate_minutes: 30, escalate_to: null,
  noreply_business_hours: true, business_hours: null,
}

export function normalizeSettings(row: Record<string, unknown> | null | undefined): AutomationSettings {
  if (!row) return { ...DEFAULT_SETTINGS }
  return {
    ...DEFAULT_SETTINGS,
    ...Object.fromEntries(Object.keys(DEFAULT_SETTINGS).filter(k => row[k] !== undefined && row[k] !== null).map(k => [k, row[k]])),
    assign_pool: Array.isArray(row.assign_pool) ? (row.assign_pool as string[]) : [],
    business_hours: parseBusinessHours(row.business_hours),
  } as AutomationSettings
}

export async function loadSettings(db: DB, ownerId: string): Promise<AutomationSettings> {
  const { data, error } = await db.from('crm_automation_settings').select('*').eq('user_id', ownerId).maybeSingle()
  if (error) throw error
  return normalizeSettings(data as Record<string, unknown> | null)
}

/** Best-effort read for hooks: missing table / errors → defaults (everything off). */
export async function loadSettingsSafe(db: DB, ownerId: string): Promise<AutomationSettings> {
  try { return await loadSettings(db, ownerId) } catch (e) {
    if (isMissingDbObject(e)) warnMissingOnce('crm_automation_settings (migration 190)', e)
    else console.error('[crm-automation] settings read failed:', (e as Error).message)
    return { ...DEFAULT_SETTINGS }
  }
}

/** Display name of a person of the account (for notifications). */
export async function personName(db: DB, id: string | null | undefined): Promise<string> {
  if (!id) return ''
  const { data } = await db.from('users').select('name, email').eq('id', id).maybeSingle()
  return (data?.name as string) || (data?.email as string) || ''
}
