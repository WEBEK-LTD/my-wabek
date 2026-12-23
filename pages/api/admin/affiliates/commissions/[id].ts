// PATCH /api/admin/affiliates/commissions/<id> { action: 'approve' | 'reverse', reason? }
// approve: clears a fraud flag (the commission becomes available after its hold);
// reverse: cancels the whole commission.
import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAdmin } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { logAction, getClientIp } from '@/lib/middleware'
import { allowMethods, dbFail, fail } from '@/lib/platform-growth/http'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allowMethods(req, res, ['PATCH'])) return
  const admin = await requireAdmin(req, res)
  if (!admin) return
  const id = String(req.query.id || '')
  if (!/^[0-9a-f-]{36}$/i.test(id)) return fail(res, 400, 'invalid_id', 'Invalid id')
  const action = String(req.body?.action || '')
  if (action !== 'approve' && action !== 'reverse') return fail(res, 400, 'invalid_action', 'Invalid action')
  const db = supabaseAdmin()
  const { data: c, error } = await db.from('affiliate_commissions').select('id, status, amount, referral_id, available_at').eq('id', id).maybeSingle()
  if (error) return dbFail(res, 'commission lookup', error)
  if (!c) return fail(res, 404, 'not_found', 'Commission not found')
  if (c.status === 'reversed') return fail(res, 409, 'already_reversed', 'This commission was already reversed')

  const update = action === 'approve'
    ? { status: Date.parse(c.available_at) <= Date.now() ? 'approved' : 'pending' }
    : { status: 'reversed', reversed_amount: c.amount, reversed_at: new Date().toISOString(), reversal_reason: (typeof req.body?.reason === 'string' && req.body.reason.trim().slice(0, 200)) || 'admin' }
  const { error: uErr } = await db.from('affiliate_commissions').update(update).eq('id', id)
  if (uErr) return dbFail(res, 'commission update', uErr)
  if (action === 'approve') {
    // The admin has looked at this customer: these warnings are settled for later
    // payments too. Only a new warning starts another review.
    const { data: ref, error: refErr } = await db.from('affiliate_referrals').select('status, fraud_flags, reviewed_flags').eq('id', c.referral_id).maybeSingle()
    if (refErr) return dbFail(res, 'referral lookup', refErr)
    if (ref) {
      const { error: rErr } = await db.from('affiliate_referrals').update({
        reviewed_flags: Array.from(new Set([...(ref.reviewed_flags || []), ...(ref.fraud_flags || [])])),
        ...(ref.status === 'flagged' ? { status: 'paid' } : {}),
      }).eq('id', c.referral_id)
      if (rErr) return dbFail(res, 'referral review', rErr)
    }
  }
  await logAction({ userId: admin.userId, action: `admin_affiliate_commission_${action}`, resource: 'affiliate_commission', resourceId: id, ipAddress: getClientIp(req) })
  return res.status(200).json({ ok: true, status: update.status })
}
