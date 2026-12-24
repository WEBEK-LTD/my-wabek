// Seats of the team: open invitations and the plan's limit, read the same way
// when someone is invited, accepts or is made active again. Server-only.
import type { supabaseAdmin } from './supabase'
import { getFreePlan, getUserPlanOrThrow } from './middleware'
import { planLimitValue } from './plan-limits'

type Db = ReturnType<typeof supabaseAdmin>

export const INVITE_TTL_DAYS = 7

/** An invitation nobody accepted in time (rows from before migration 027 have no invite_expires_at). */
export function inviteExpired(r: { status?: string | null; invite_expires_at?: string | null; invited_at?: string | null; created_at?: string | null }): boolean {
  if (r.status && r.status !== 'pending') return false
  const until = r.invite_expires_at ? Date.parse(r.invite_expires_at) : Date.parse(r.invited_at || r.created_at || '') + INVITE_TTL_DAYS * 86400_000
  return !(until >= Date.now())
}

/**
 * People the plan allows besides the owner (-1 = unlimited; no or expired plan
 * = the Free plan) and how many are taken by active members and open
 * invitations. Throws when it cannot be read.
 */
export async function teamSeats(db: Db, ownerId: string, exceptId?: string): Promise<{ limit: number; used: number }> {
  const [plan, owner, team] = await Promise.all([
    getUserPlanOrThrow(ownerId),
    db.from('users').select('role').eq('id', ownerId).maybeSingle(),
    db.from('team_members').select('*').eq('owner_id', ownerId).in('status', ['pending', 'active']),
  ])
  if (owner.error || team.error) throw owner.error || team.error
  const used = (team.data || []).filter(r => r.id !== exceptId && !inviteExpired(r)).length
  if (owner.data?.role === 'admin') return { limit: -1, used }
  const p = plan || await getFreePlan(db)
  return { limit: p ? planLimitValue({ max_team_members: p.max_team_members ?? 1 }, 'max_team_members') : -1, used }
}

/** 403 answer when one more person does not fit into the plan, else null. */
export async function noSeatLeft(db: Db, ownerId: string, exceptId?: string) {
  const { limit, used } = await teamSeats(db, ownerId, exceptId)
  if (limit < 0 || used < limit) return null
  return {
    error: limit > 0 ? `Your plan allows ${limit} team members. Upgrade your plan to have more people on the team.` : 'Team members are not included in your plan.',
    code: 'team_limit', upgrade_required: true, limit, current: used + 1,
  }
}
