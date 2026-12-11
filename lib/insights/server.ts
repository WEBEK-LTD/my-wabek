// Access helpers of CRM insights & B2B (server-only).
//   requireArea(req, res, 'insights' | 'b2b', { feature, write }) =
//   session + team section (view = GET, edit = writes) + plan feature.
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireMemberAccess, type JWTPayload } from '@/lib/auth'
import { isMissingDbObject } from '@/lib/db-compat'
import { getIbPlan, PLAN_FEATURE_ERROR, type IbPlan, type IbPlanFeature } from './plan'

export type DB = ReturnType<typeof supabaseAdmin>

export interface IbContext {
  user: JWTPayload
  /** Account owner id: every row is scoped to it. */
  ownerId: string
  /** Who acts (team member or owner). */
  actorId: string
  /** Owner or team admin (sees every branch, manages settings). */
  isAdmin: boolean
  plan: IbPlan
  db: DB
}

export async function requireArea(
  req: NextApiRequest, res: NextApiResponse, area: 'insights' | 'b2b',
  opts: { feature: IbPlanFeature | IbPlanFeature[]; write?: boolean; methods?: string[] },
): Promise<IbContext | null> {
  if (opts.methods && !opts.methods.includes(String(req.method))) {
    res.setHeader('Allow', opts.methods.join(', '))
    res.status(405).json({ error: 'Method not allowed' })
    return null
  }
  const user = await requireMemberAccess(req, res, area, opts.write === undefined ? {} : { write: opts.write })
  if (!user) return null
  const features = Array.isArray(opts.feature) ? opts.feature : [opts.feature]
  // Any one of the listed features is enough (e.g. the insights page with RFM only).
  let plan: IbPlan
  try {
    plan = await getIbPlan(user.userId)
  } catch (e) {
    console.error('[insights-b2b] plan lookup failed — denying:', (e as Error)?.message)
    res.status(503).json({ error: 'Could not check your plan, please try again.', code: 'plan_unavailable' })
    return null
  }
  if (!features.some(f => plan.features[f])) { res.status(403).json(PLAN_FEATURE_ERROR(features[0])); return null }
  if (req.body && typeof req.body === 'string') { try { req.body = JSON.parse(req.body) } catch { req.body = {} } }
  return {
    user, ownerId: user.userId, actorId: user.actualUserId || user.userId,
    isAdmin: !user.actualUserId || user.memberRole === 'admin', plan, db: supabaseAdmin(),
  }
}

/** 503 ib_not_migrated when migrations 230–239 are missing, else 500. Always logs. */
export function ibDbError(res: NextApiResponse, error: unknown, where: string) {
  const msg = (error as { message?: string })?.message || String(error)
  if (isMissingDbObject(error)) {
    console.warn(`[insights-b2b] ${where}: migrations 230–239 not applied?`, msg)
    return res.status(503).json({ error: 'This feature is being set up. Please try again shortly.', code: 'ib_not_migrated' })
  }
  console.error(`[insights-b2b] ${where}:`, msg)
  return res.status(500).json({ error: 'Something went wrong. Please try again.' })
}

export const bodyOf = (req: NextApiRequest): Record<string, unknown> =>
  req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body as Record<string, unknown> : {}

export const str = (v: unknown): string => (Array.isArray(v) ? str(v[0]) : typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '')

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID_RE.test(v)
export const uuidList = (v: unknown, max = 200): string[] =>
  Array.from(new Set((Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : []).filter(isUuid))).slice(0, max) as string[]

/** Page / limit from a query string. */
export function paging(q: Record<string, unknown>, def = 50, max = 200) {
  const page = Math.max(1, parseInt(str(q.page) || '1', 10) || 1)
  const limit = Math.min(Math.max(1, parseInt(str(q.limit) || String(def), 10) || def), max)
  return { page, limit, from: (page - 1) * limit, to: (page - 1) * limit + limit - 1 }
}

/** PostgREST ilike value: wildcards and filter syntax removed. */
export const likeTerm = (s: string) => s.replace(/[%_*\\(),."]/g, ' ').trim().slice(0, 100)
