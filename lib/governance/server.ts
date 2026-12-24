// Access wrapper of the governance API (pages/api/governance/*).
//   - audit trail, consent log, data requests: team permission section
//     "governance" (view = GET, edit = writes), owners / team admins always
//   - security, record access, backups, retention, workspaces: owner or team
//     admin only (`adminOnly`)
//   - plan flag per feature (403 plan_feature, like the other CRM areas)
import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAuth, memberCan, type JWTPayload } from '../auth'
import { isMissingDbObject } from '../db-compat'
import { govPlanOf } from './audit'
import type { GovPlan } from './settings'

export interface GovCaller {
  user: JWTPayload
  ownerId: string
  actorId: string
  plan: GovPlan
}

type Feature = Exclude<keyof GovPlan, 'max_linked_workspaces'>

export const planFeatureError = (feature: string) => ({
  error: 'Your plan does not include this feature. Upgrade your plan to use it.',
  code: 'plan_feature', upgrade_required: true, feature,
})

export async function requireGov(
  req: NextApiRequest, res: NextApiResponse,
  opts: { feature?: Feature | null; adminOnly?: boolean; write?: boolean; methods?: string[] } = {},
): Promise<GovCaller | null> {
  if (opts.methods && !opts.methods.includes(String(req.method))) {
    res.setHeader('Allow', opts.methods.join(', '))
    res.status(405).json({ error: 'Method not allowed' })
    return null
  }
  const user = await requireAuth(req, res)
  if (!user) return null
  const write = opts.write ?? !['GET', 'HEAD', 'OPTIONS'].includes(String(req.method || 'GET').toUpperCase())
  if (user.actualUserId && user.memberRole !== 'admin') {
    const ok = opts.adminOnly ? false : memberCan(user, 'governance', write ? 'POST' : 'GET')
    if (!ok) {
      res.status(403).json({ error: 'Only the account owner or a team admin can do this', code: 'member_forbidden', role: user.memberRole || 'viewer' })
      return null
    }
  }
  let plan: GovPlan
  try {
    plan = await govPlanOf(user.userId)
  } catch {
    res.status(500).json({ error: 'Could not check your plan. Try again.' })
    return null
  }
  if (opts.feature && !plan[opts.feature]) {
    res.status(403).json(planFeatureError(opts.feature))
    return null
  }
  return { user, ownerId: user.userId, actorId: user.actualUserId || user.userId, plan }
}

/** 503 not_migrated for a missing table, 500 otherwise. */
export function govFail(res: NextApiResponse, tag: string, error: unknown) {
  const e = error as { message?: string; code?: string } | null
  if (e && isMissingDbObject(e)) {
    return res.status(503).json({ error: 'This feature is being set up. Try again shortly.', code: 'not_migrated' })
  }
  console.error(`[governance:${tag}]`, e?.message || error)
  return res.status(500).json({ error: 'Something went wrong. Try again.' })
}

export const isUuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)
export const str = (v: unknown, max: number): string | null => {
  if (typeof v !== 'string') return null
  const s = v.trim()
  return s ? s.slice(0, max) : null
}
export const bodyOf = (req: NextApiRequest): Record<string, unknown> =>
  req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body as Record<string, unknown> : {}

/** Account people (owner + active members) for names in lists. */
export async function accountPeople(ownerId: string): Promise<{ id: string; name: string; email: string; role: string }[]> {
  const { supabaseAdmin } = await import('../supabase')
  const db = supabaseAdmin()
  const [{ data: owner }, { data: members }] = await Promise.all([
    db.from('users').select('id, name, email').eq('id', ownerId).maybeSingle(),
    db.from('team_members').select('user_id, name, email, role').eq('owner_id', ownerId).eq('status', 'active').not('user_id', 'is', null).limit(500),
  ])
  const out: { id: string; name: string; email: string; role: string }[] = []
  if (owner) out.push({ id: owner.id, name: owner.name || owner.email, email: owner.email, role: 'owner' })
  for (const m of (members || []) as { user_id: string; name: string | null; email: string; role: string }[]) {
    out.push({ id: m.user_id, name: m.name || m.email, email: m.email, role: m.role })
  }
  return out
}

/** Everybody the audit trail can be filtered by: the people of the account, then whoever else is in it (former members, an agency). */
export async function accountActors(ownerId: string): Promise<{ id: string; name: string; email: string; role: string }[]> {
  const { supabaseAdmin } = await import('../supabase')
  const db = supabaseAdmin()
  const people = await accountPeople(ownerId)
  let q = db.from('audit_events').select('actor_id').eq('user_id', ownerId).not('actor_id', 'is', null).is('impersonated_by', null)
  if (people.length) q = q.not('actor_id', 'in', `(${people.map(p => p.id).join(',')})`)
  const { data } = await q.order('created_at', { ascending: false }).limit(1000)
  const others = Array.from(new Set((data || []).map(r => r.actor_id as string))).filter(id => !people.some(p => p.id === id)).slice(0, 100)
  if (!others.length) return people
  const { data: users } = await db.from('users').select('id, name, email').in('id', others)
  return [...people, ...(users || []).map(u => ({ id: u.id as string, name: String(u.name || u.email), email: String(u.email), role: 'former' }))]
}
