import { NextApiRequest, NextApiResponse } from 'next'
import { requireOwnerOrRole, bumpTokenVersion } from '@/lib/auth'
import { stopSuspendedAccount } from '@/lib/account-state'
import { supabaseAdmin } from '@/lib/supabase'
import { checkPlanLimit, forgetSubAccountLink, ownerSubAccountCaps, parseSubAccountLimits, SubAccountLimits } from '@/lib/middleware'
import { isMissingDbObject } from '@/lib/db-compat'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const user = await requireOwnerOrRole(req, res)
  if (!user) return
  const db = supabaseAdmin()
  const { id } = req.query
  if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) return res.status(400).json({ error: 'Invalid id', code: 'invalid_input' })

  // Verify ownership (owner_id; parent_id before migration 043)
  let found = await db.from('sub_accounts').select('*').eq('id', id).eq('owner_id', user.userId).maybeSingle()
  if (found.error && isMissingDbObject(found.error)) {
    found = await db.from('sub_accounts').select('*').eq('id', id).eq('parent_id', user.userId).maybeSingle()
  }
  if (found.error) {
    console.error('[sub-accounts] lookup failed:', found.error.message)
    return res.status(500).json({ error: 'Could not load sub-account', code: 'server_error' })
  }
  const sub = found.data as Record<string, any> | null
  if (!sub) return res.status(404).json({ error: 'Sub-account not found', code: 'not_found' })
  const wasActive = sub.is_active !== false && sub.status !== 'suspended'

  if (req.method === 'PUT') {
    const body = (req.body || {}) as Record<string, unknown>
    const { is_active } = body
    // Limits are capped by the owner's own plan (-1 only when that plan is unlimited).
    let caps: SubAccountLimits | null = null
    if (user.role !== 'admin') {
      try {
        caps = await ownerSubAccountCaps(user.userId)
      } catch (e) {
        console.error('[sub-accounts PUT] plan lookup failed:', e)
        return res.status(500).json({ error: 'Could not load your plan', code: 'server_error' })
      }
    }
    const limits = parseSubAccountLimits(body, caps, false)
    if (!limits.ok) {
      const { ok: _ok, ...err } = limits
      return res.status(400).json(err)
    }
    const updates: Record<string, unknown> = { ...limits.values }
    if (typeof is_active === 'boolean') updates.is_active = is_active
    if (!Object.keys(updates).length) return res.status(400).json({ error: 'Nothing to update', code: 'invalid_input' })

    // Reactivating takes a seat again.
    if (is_active === true && !wasActive && user.role !== 'admin') {
      const lim = await checkPlanLimit(user.userId, 'sub_accounts')
      if (!lim.allowed) {
        return res.status(403).json({
          error: 'Sub-account limit reached for your plan',
          code: lim.limit > 0 ? 'sub_account_limit' : 'sub_accounts_not_in_plan',
          upgrade_required: true, limit: lim.limit, current: lim.current,
        })
      }
    }

    const { data, error } = await db.from('sub_accounts').update(updates).eq('id', id).select().single()
    if (error) {
      console.error('[sub-accounts PUT] failed:', error.message)
      if (isMissingDbObject(error)) return res.status(503).json({ error: 'Sub-accounts need database migration 043.', code: 'migration_required' })
      return res.status(500).json({ error: 'Could not update sub-account', code: 'server_error' })
    }

    if (typeof is_active === 'boolean' && sub.user_id) {
      const { error: uErr } = await db.from('users').update({ is_active }).eq('id', sub.user_id)
      if (uErr) {
        console.error('[sub-accounts PUT] user update failed:', uErr.message)
        return res.status(500).json({ error: 'Could not update sub-account', code: 'server_error' })
      }
      if (!is_active) {
        await bumpTokenVersion(sub.user_id)
        await stopSuspendedAccount(sub.user_id)
      }
    }
    if (sub.user_id) forgetSubAccountLink(sub.user_id)

    return res.status(200).json({ account: data })
  }

  if (req.method === 'DELETE') {
    // Suspend the user account and revoke its sessions
    if (sub.user_id) {
      const { error: uErr } = await db.from('users').update({ is_active: false }).eq('id', sub.user_id)
      if (uErr) {
        console.error('[sub-accounts DELETE] user update failed:', uErr.message)
        return res.status(500).json({ error: 'Could not suspend sub-account', code: 'server_error' })
      }
    }
    const { error } = await db.from('sub_accounts').update({ is_active: false }).eq('id', id)
    if (error && !isMissingDbObject(error)) console.error('[sub-accounts DELETE] row update failed:', error.message)
    if (sub.user_id) {
      await bumpTokenVersion(sub.user_id)
      await stopSuspendedAccount(sub.user_id)
      forgetSubAccountLink(sub.user_id)
    }
    return res.status(200).json({ success: true })
  }

  return res.status(405).json({ error: 'Method not allowed' })
}
