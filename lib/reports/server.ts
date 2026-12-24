// CRM reports — plan access, request guards and account settings. Server-only.
// Every query is scoped to the account owner (user_id). Team members act through
// requireMemberAccess('reports'); personal endpoints (my brief, my statement,
// my subscriptions) only need a signed-in person of the account.
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireAuth, requireMemberAccess, type JWTPayload } from '@/lib/auth'
import { getUserPlanOrThrow } from '@/lib/middleware'
import { isMissingDbObject } from '@/lib/db-compat'
import { makeConverter } from './core/money'
import type { Converter } from './core/sales'
import { safeTz } from './core/dates'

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

/** Like check() but a missing table (another area not migrated yet) reads as empty. */
export function soft<T>(r: { data: T | null; error: unknown }, empty: T): T {
  if (r.error) {
    if (isMissingDbObject(r.error)) return empty
    throw new Error((r.error as { message?: string })?.message || 'db error')
  }
  return r.data ?? empty
}

export function sendError(res: NextApiResponse, e: unknown) {
  if (e instanceof NotMigrated) return res.status(503).json({ error: 'Reports are not set up on this server yet', code: 'not_migrated' })
  console.error('[reports] error:', (e as Error)?.message)
  return res.status(500).json({ error: 'Something went wrong' })
}

export function allow(req: NextApiRequest, res: NextApiResponse, methods: string[]): boolean {
  if (methods.includes(String(req.method))) return true
  res.setHeader('Allow', methods.join(', '))
  res.status(405).json({ error: 'Method not allowed' })
  return false
}

// ── Plan access ───────────────────────────────────────────────────────────────

export interface ReportsAccess {
  sales: boolean; advanced: boolean; weekly: boolean; brief: boolean
  dashboards: boolean; maxDashboards: number; goals: boolean; bi: boolean
}
export type ReportsFeature = 'sales' | 'advanced' | 'weekly' | 'brief' | 'dashboards' | 'goals' | 'bi'

const FULL: ReportsAccess = { sales: true, advanced: true, weekly: true, brief: true, dashboards: true, maxDashboards: -1, goals: true, bi: true }

/** Plan flags (migration 203). No Free plan configured at all → not limited (like checkPlanFeature). */
export function accessFromPlan(plan: Record<string, unknown> | null): ReportsAccess {
  if (!plan) return FULL
  const on = (k: string) => plan[k] === true
  const n = parseInt(String(plan.max_dashboards ?? ''), 10)
  const sales = on('allow_sales_reports')
  return {
    sales, advanced: sales && on('allow_advanced_reports'),
    weekly: on('allow_weekly_report'), brief: on('allow_morning_brief'),
    dashboards: on('allow_custom_dashboards'), maxDashboards: Number.isFinite(n) ? n : 0,
    goals: on('allow_sales_goals'), bi: on('allow_bi_connectors'),
  }
}

export async function reportsAccess(ownerId: string): Promise<ReportsAccess> {
  return accessFromPlan(await getUserPlanOrThrow(ownerId))
}

export interface Ctx {
  user: JWTPayload; db: DB; access: ReportsAccess
  /** Account owner (every row's user_id). */
  ownerId: string
  /** The signed-in person: the owner or a team member. */
  personId: string
  /** owner · admin · agent · viewer */
  role: 'owner' | 'admin' | 'agent' | 'viewer'
}

async function finish(user: JWTPayload, res: NextApiResponse, feature: ReportsFeature | null): Promise<Ctx | null> {
  let access: ReportsAccess
  try {
    access = await reportsAccess(user.userId)
  } catch (e) {
    console.error('[reports] plan lookup failed:', (e as Error)?.message)
    res.status(503).json({ error: 'Service unavailable' })
    return null
  }
  if (feature && !access[feature]) {
    const col: Record<ReportsFeature, string> = {
      sales: 'allow_sales_reports', advanced: 'allow_advanced_reports', weekly: 'allow_weekly_report', brief: 'allow_morning_brief',
      dashboards: 'allow_custom_dashboards', goals: 'allow_sales_goals', bi: 'allow_bi_connectors',
    }
    res.status(403).json({ error: 'Your plan does not include this feature', code: 'plan_feature', feature: col[feature], upgrade_required: true })
    return null
  }
  const role = !user.actualUserId ? 'owner' : (user.memberRole === 'admin' || user.memberRole === 'agent' ? user.memberRole : 'viewer')
  return { user, db: supabaseAdmin(), access, ownerId: user.userId, personId: user.actualUserId || user.userId, role }
}

/** requireMemberAccess('reports') + the plan flag. Writes 401/403 itself and returns null when refused. */
export async function requireReports(req: NextApiRequest, res: NextApiResponse, feature: ReportsFeature | null, opts: { write?: boolean } = {}): Promise<Ctx | null> {
  const user = await requireMemberAccess(req, res, 'reports', opts)
  if (!user) return null
  return finish(user, res, feature)
}

/** Any signed-in person of the account (personal data only) + the plan flag. */
export async function requirePerson(req: NextApiRequest, res: NextApiResponse, feature: ReportsFeature | null): Promise<Ctx | null> {
  const user = await requireAuth(req, res)
  if (!user) return null
  return finish(user, res, feature)
}

/** Owner or a team admin (account-wide settings, paying commissions). */
export const isManager = (ctx: Pick<Ctx, 'role'>) => ctx.role === 'owner' || ctx.role === 'admin'

// ── Settings ──────────────────────────────────────────────────────────────────

export interface ReportSettings {
  user_id: string
  report_currency: string | null
  instance_id: string | null
  weekly_template_name: string | null
  weekly_template_lang: string | null
  brief_template_name: string | null
  brief_template_lang: string | null
  unanswered_after_min: number
  hot_lead_score: number
}
export const SETTINGS_DEFAULTS: Omit<ReportSettings, 'user_id'> = {
  report_currency: null, instance_id: null, weekly_template_name: null, weekly_template_lang: null,
  brief_template_name: null, brief_template_lang: null, unanswered_after_min: 60, hot_lead_score: 60,
}

export async function getSettings(db: DB, ownerId: string): Promise<ReportSettings> {
  const { data, error } = await db.from('report_settings').select('*').eq('user_id', ownerId).maybeSingle()
  if (error) {
    if (isMissingDbObject(error)) return { user_id: ownerId, ...SETTINGS_DEFAULTS }
    throw error
  }
  return { user_id: ownerId, ...SETTINGS_DEFAULTS, ...(data || {}) } as ReportSettings
}

export interface Money {
  currency: string; conv: Converter; base: string; ratesUpdatedAt: string | null
  /** Converter to another currency than the report's, with the same rates. */
  to: (currency: string) => Converter
}

/** Report currency and converter (commerce base currency + its exchange rates). */
export async function moneyFor(db: DB, ownerId: string, settings?: ReportSettings): Promise<Money> {
  const s = settings || await getSettings(db, ownerId)
  const cs = soft(await db.from('commerce_settings').select('base_currency, fx_rates, fx_updated_at').eq('user_id', ownerId).maybeSingle(), null as null | { base_currency: string; fx_rates: Record<string, unknown>; fx_updated_at: string | null })
  const base = cs?.base_currency || 'USD'
  const currency = s.report_currency || base
  const to = (c: string) => makeConverter(c, base, cs?.fx_rates || {})
  return { currency, base, conv: to(currency), to, ratesUpdatedAt: cs?.fx_updated_at || null }
}

/** The account's time zone (users.timezone), validated. */
export async function accountTz(db: DB, ownerId: string): Promise<string> {
  const { data } = await db.from('users').select('timezone').eq('id', ownerId).maybeSingle()
  return safeTz((data as { timezone?: string } | null)?.timezone)
}

// ── People ────────────────────────────────────────────────────────────────────

export interface Person { id: string; name: string; email: string | null; role: 'owner' | 'admin' | 'agent' | 'viewer'; active: boolean }

/** The owner + active team members (users.id), for owner names and leaderboards. */
export async function people(db: DB, ownerId: string): Promise<Person[]> {
  const [{ data: owner }, { data: members }] = await Promise.all([
    db.from('users').select('id, name, email').eq('id', ownerId).maybeSingle(),
    db.from('team_members').select('user_id, name, email, role, status').eq('owner_id', ownerId),
  ])
  const out: Person[] = []
  if (owner) out.push({ id: owner.id, name: owner.name || owner.email || '—', email: owner.email || null, role: 'owner', active: true })
  for (const m of members || []) {
    if (!m.user_id || out.some(p => p.id === m.user_id)) continue
    out.push({ id: m.user_id, name: m.name || m.email || '—', email: m.email || null, role: (['admin', 'agent', 'viewer'].includes(m.role) ? m.role : 'agent') as Person['role'], active: m.status === 'active' })
  }
  return out
}

export const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '')
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID_RE.test(v)

/** Fetch every row of a query in pages of 1000 (up to `max`). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function selectAll<T = Record<string, any>>(q: any, max = 50000): Promise<T[]> {
  const out: T[] = []
  for (let offset = 0; offset < max; offset += 1000) {
    const { data, error } = await q.range(offset, offset + 999)
    if (error) {
      if (isMissingDbObject(error)) return out
      throw error
    }
    out.push(...(data || []))
    if (!data || data.length < 1000) break
  }
  return out
}
