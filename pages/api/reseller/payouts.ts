import { NextApiRequest, NextApiResponse } from 'next'
import { requireOwnerOrRole } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { logAction, getClientIp } from '@/lib/middleware'

const PAYOUT_METHODS = ['bank_transfer', 'paypal', 'wise', 'crypto']

/**
 * POST: an approved reseller asks for a payout of (up to) their pending balance.
 * Creates one `pending` row in reseller_payouts; the admin pays it from
 * /admin/payouts (which turns that same row into the paid payout) or declines it.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireOwnerOrRole(req, res)
  if (!user) return
  const db = supabaseAdmin()

  const failed = (message: string) => {
    console.error('[reseller/payouts] request failed:', message)
    return res.status(500).json({ error: 'Could not create the payout request', code: 'server_error' })
  }
  const taken = () => res.status(409).json({ error: 'You already have a payout request in progress', code: 'payout_open' })

  const { data: profile, error: profileErr } = await db.from('reseller_profiles')
    .select('is_approved, balance_pending, payout_method').eq('user_id', user.userId).maybeSingle()
  if (profileErr) return failed(profileErr.message)
  if (!profile?.is_approved) return res.status(403).json({ error: 'Your reseller account has not been approved yet', code: 'reseller_not_approved' })

  const available = Math.round(Number(profile.balance_pending || 0) * 100) / 100
  const requested = req.body?.amount === undefined || req.body?.amount === null || req.body?.amount === ''
    ? available
    : Math.round(Number(req.body.amount) * 100) / 100
  if (!Number.isFinite(requested) || requested <= 0) return res.status(400).json({ error: 'Nothing to pay out', code: 'nothing_to_pay_out' })
  if (requested > available) return res.status(400).json({ error: `Amount exceeds your available balance ($${available.toFixed(2)})`, code: 'payout_over_balance', max: available.toFixed(2) })

  const { data: open, error: openErr } = await db.from('reseller_payouts').select('id').eq('reseller_id', user.userId).in('status', ['pending', 'processing']).limit(1)
  if (openErr) return failed(openErr.message)
  if (open?.length) return taken()

  const method = PAYOUT_METHODS.includes(profile.payout_method) ? profile.payout_method : 'bank_transfer'
  const { data: payout, error } = await db.from('reseller_payouts').insert({
    reseller_id: user.userId, amount: requested, currency: 'USD', method, status: 'pending',
  }).select('*').single()
  if (error?.code === '23505') return taken() // two requests at the same moment
  if (error) return failed(error.message)

  await logAction({
    userId: user.userId, action: 'reseller_request_payout', resource: 'reseller_payout', resourceId: payout.id,
    details: { amount: requested, method }, ipAddress: getClientIp(req),
  })
  return res.status(201).json({ payout })
}
