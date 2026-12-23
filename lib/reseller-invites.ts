// Reseller invitation links (/auth/register?code=…): the same steps for every
// way of signing up (e-mail + password, Google / Facebook / GitHub).
import type { SupabaseClient } from '@supabase/supabase-js'
import { v4 as uuidv4 } from 'uuid'

export const MAX_INVITE_TRIAL_DAYS = 30
export const INVITE_CODE_RE = /^[A-Za-z0-9-]{1,64}$/

export interface ResellerInvite {
  id: string
  reseller_id: string
  code: string
  use_count: number | null
  max_uses: number | null
  trial_days: number | null
  discount_pct: number | null
  expires_at: string | null
  reseller_plan: {
    id: string; reseller_id: string; base_plan_id: string | null; is_active: boolean | null; custom_name: string | null
    base_plan: { id: string; name: string; is_active: boolean | null } | null
  } | null
  [k: string]: unknown
}

export type InviteProblem = 'not_found' | 'expired' | 'used_up'

/** The plan a trial of this link would open; null when the link opens none. */
export function invitePlanId(i: Pick<ResellerInvite, 'reseller_id' | 'reseller_plan'>): string | null {
  const p = i.reseller_plan
  if (!p?.base_plan_id || p.reseller_id !== i.reseller_id || p.is_active === false) return null
  return p.base_plan && p.base_plan.is_active !== false ? p.base_plan_id : null
}

/** Days of trial this link really gives: a trial needs a plan to try. */
export function inviteTrialDays(i: Pick<ResellerInvite, 'reseller_id' | 'reseller_plan' | 'trial_days'>): number {
  if (!invitePlanId(i)) return 0
  return Math.min(Math.max(parseInt(String(i.trial_days || 0), 10) || 0, 0), MAX_INVITE_TRIAL_DAYS)
}

/** A link that can be used now. Only approved resellers refer people. */
export async function findInvite(db: SupabaseClient, code: unknown): Promise<{ invite: ResellerInvite } | { invite: null; problem: InviteProblem }> {
  if (typeof code !== 'string' || !INVITE_CODE_RE.test(code.trim())) return { invite: null, problem: 'not_found' }
  const { data, error } = await db.from('reseller_invites')
    .select('*, reseller_plan:reseller_plan_id(id, reseller_id, base_plan_id, is_active, custom_name, base_plan:base_plan_id(id, name, is_active))')
    .eq('code', code.trim().toUpperCase()).eq('is_active', true).maybeSingle()
  if (error) throw new Error(`invite lookup failed: ${error.message}`)
  const invite = data as unknown as ResellerInvite | null
  if (!invite) return { invite: null, problem: 'not_found' }
  if (invite.expires_at && new Date(invite.expires_at) < new Date()) return { invite: null, problem: 'expired' }
  if (invite.max_uses && (invite.use_count || 0) >= invite.max_uses) return { invite: null, problem: 'used_up' }
  const { data: rp } = await db.from('reseller_profiles').select('is_approved').eq('user_id', invite.reseller_id).maybeSingle()
  return rp?.is_approved ? { invite } : { invite: null, problem: 'not_found' }
}

/**
 * After the new account exists (its referred_by is the reseller): counts the use, links
 * the client, opens the trial. False when somebody else took the last use a moment ago:
 * the account is then an ordinary one.
 */
export async function applyInvite(db: SupabaseClient, invite: ResellerInvite, userId: string): Promise<boolean> {
  const { data: used, error: useErr } = await db.rpc('use_reseller_invite', { p_id: invite.id })
  if (useErr) console.error('[invite] use count failed:', useErr.message)
  else if (used !== true) {
    await db.from('users').update({ referred_by: null }).eq('id', userId)
    return false
  }
  const { error: refErr } = await db.from('reseller_referrals').insert({
    id: uuidv4(), reseller_id: invite.reseller_id, referred_user_id: userId, invite_code: invite.code, total_earned: 0,
  })
  if (refErr) console.error('[invite] referral insert failed:', refErr.message)

  const days = inviteTrialDays(invite)
  if (days > 0) {
    const { error } = await db.from('users').update({
      plan_id: invitePlanId(invite), plan_expires_at: new Date(Date.now() + days * 86400_000).toISOString(),
    }).eq('id', userId)
    if (error) console.error('[invite] trial failed:', error.message)
  }
  return true
}
