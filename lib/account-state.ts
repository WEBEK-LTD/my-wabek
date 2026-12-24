// Suspended accounts (users.is_active = false; deleting an account sets it
// too): the check everything that sends on an account's behalf asks first, and
// what stops the moment an account is suspended. Server-side only.
import { supabaseAdmin } from './supabase'
import { isMissingDbObject } from './db-compat'
import { forgetPushTokens } from './push-tokens'

const TTL_MS = 60_000
/** Why a campaign / bulk send stopped (stored with it, shown to the owner). */
const SUSPENDED = 'account_suspended'
const stateCache = new Map<string, { admin: boolean; suspended: boolean; exp: number }>()

/** Role and state of an account, cached for a minute; `fresh` asks the database. */
export async function accountState(userId: string, opts: { fresh?: boolean } = {}): Promise<{ admin: boolean; suspended: boolean }> {
  const hit = stateCache.get(userId)
  if (hit && !opts.fresh && hit.exp > Date.now()) return hit
  try {
    const { data, error } = await supabaseAdmin().from('users').select('role, is_active').eq('id', userId).maybeSingle()
    if (error) throw new Error(error.message)
    const state = { admin: data?.role === 'admin', suspended: data?.is_active === false, exp: Date.now() + TTL_MS }
    stateCache.set(userId, state)
    return state
  } catch (e) {
    // A failed lookup must not stop the messages of an account in good standing.
    console.error('[account-state] lookup failed (treated as active):', e instanceof Error ? e.message : e)
    return { admin: false, suspended: false }
  }
}

export async function isAccountSuspended(userId: string, opts: { fresh?: boolean } = {}): Promise<boolean> {
  return (await accountState(userId, opts)).suspended
}

/** Whether a person may not sign in: their own login or, for a team member, the owner's account is suspended. */
export async function isLoginSuspended(u: { is_active?: boolean | null; sub_account_of?: string | null }): Promise<boolean> {
  return u.is_active === false || (!!u.sub_account_of && await isAccountSuspended(u.sub_account_of, { fresh: true }))
}

/**
 * Call right after an account was suspended or deleted (is_active is false by
 * then): the phones of everyone in it stop getting notifications, and
 * campaigns that wait or are being sent stop with a reason the owner sees
 * later. Nothing starts again by itself when the account is reactivated.
 * Never throws: every sender also asks isAccountSuspended itself.
 */
export async function stopSuspendedAccount(userId: string): Promise<void> {
  stateCache.delete(userId)
  await forgetPushTokens({ accountId: userId })
  const db = supabaseAdmin()
  const now = new Date().toISOString()
  const log = (what: string, error: { message?: string } | null) => {
    if (error && !isMissingDbObject(error)) console.error(`[account-state] ${what} not stopped:`, error.message)
  }
  try {
    // The status first, in one statement: a sender reads it before every message.
    const { data: paused, error } = await db.from('campaigns').update({ status: 'paused', updated_at: now })
      .eq('user_id', userId).in('status', ['scheduled', 'running']).select('id, meta')
    log('campaigns', error)
    // Then the reason, unless a sender has saved its progress since (meta.rev):
    // that one writes the reason itself when it stops.
    for (const c of (paused || []) as { id: string; meta: Record<string, unknown> | null }[]) {
      const rev = c.meta?.rev
      const q = db.from('campaigns').update({ meta: { ...c.meta, paused_reason: SUSPENDED } }).eq('id', c.id).eq('status', 'paused')
      log('campaign', (await (rev === undefined || rev === null ? q.is('meta->>rev', null) : q.eq('meta->>rev', String(rev)))).error)
    }
    // These have no paused state: they end.
    const [emails, groups, reseller] = await Promise.all([
      db.from('email_mkt_campaigns').update({ status: 'failed', last_error: SUSPENDED, completed_at: now, updated_at: now })
        .eq('user_id', userId).in('status', ['scheduled', 'sending', 'paused_limit']),
      db.from('wa_group_sends').update({ status: 'failed', error: SUSPENDED, finished_at: now, updated_at: now })
        .eq('user_id', userId).in('status', ['queued', 'sending']),
      db.from('reseller_campaigns').update({ status: 'failed', error: SUSPENDED, completed_at: now })
        .eq('reseller_id', userId).in('status', ['scheduled', 'sending']),
    ])
    log('email campaigns', emails.error)
    log('group sends', groups.error)
    log('reseller campaigns', reseller.error)
  } catch (e) {
    console.error('[account-state] stopping campaigns failed:', e instanceof Error ? e.message : e)
  }
}
