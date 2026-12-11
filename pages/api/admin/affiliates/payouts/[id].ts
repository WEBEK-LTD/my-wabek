// PATCH /api/admin/affiliates/payouts/<id> { action: 'approve' | 'pay' | 'reject', reference?, note? }
// Manual payouts: the admin sends the money outside WABEK (bank, PayPal, Wise…)
// and records the transfer reference here. requested → approved → paid, or rejected.
import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAdmin } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { logAction, getClientIp } from '@/lib/middleware'
import { allowMethods, dbFail, fail } from '@/lib/platform-growth/http'

const NEXT: Record<string, string[]> = { approve: ['requested'], pay: ['requested', 'approved'], reject: ['requested', 'approved'] }

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allowMethods(req, res, ['PATCH'])) return
  const admin = await requireAdmin(req, res)
  if (!admin) return
  const id = String(req.query.id || '')
  if (!/^[0-9a-f-]{36}$/i.test(id)) return fail(res, 400, 'invalid_id', 'Invalid id')
  const action = String(req.body?.action || '')
  if (!NEXT[action]) return fail(res, 400, 'invalid_action', 'Invalid action')
  const reference = typeof req.body?.reference === 'string' ? req.body.reference.trim().slice(0, 200) : ''
  const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 500) : ''
  if (action === 'pay' && !reference) return fail(res, 400, 'reference_required', 'Enter the transfer reference')
  const db = supabaseAdmin()
  const now = new Date().toISOString()
  const update: Record<string, unknown> = { decided_by: admin.userId, decided_at: now }
  if (action === 'approve') update.status = 'approved'
  if (action === 'pay') Object.assign(update, { status: 'paid', paid_at: now, reference })
  if (action === 'reject') update.status = 'rejected'
  if (note) update.admin_note = note
  // Conditional on the current status, so two admins cannot pay one request twice.
  const { data, error } = await db.from('affiliate_payouts').update(update).eq('id', id).in('status', NEXT[action]).select('id, status').maybeSingle()
  if (error) return dbFail(res, 'payout update', error)
  if (!data) return fail(res, 409, 'payout_state', 'This payout request was already handled')
  await logAction({ userId: admin.userId, action: `admin_affiliate_payout_${action}`, resource: 'affiliate_payout', resourceId: id, details: { reference: reference || undefined }, ipAddress: getClientIp(req) })
  return res.status(200).json({ payout: data })
}
