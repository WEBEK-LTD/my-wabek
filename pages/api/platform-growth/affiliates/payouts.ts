// POST /api/platform-growth/affiliates/payouts { amount, currency } — an
// approved affiliate asks for a payout of (part of) their available balance in
// one currency. Payouts are paid manually by the platform admin
// (/admin/affiliates → Payouts); one open request at a time.
import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAuth } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { decryptSecret } from '@/lib/secret-box'
import { hitRateLimit, logAction, getClientIp } from '@/lib/middleware'
import { allowMethods, dbFail, fail, round2 } from '@/lib/platform-growth/http'
import { balances, payoutProblem } from '@/lib/platform-growth/affiliates/core'
import { getProgramSettings } from '@/lib/platform-growth/affiliates/settings'

const MESSAGES: Record<string, string> = {
  program_off: 'The affiliate program is paused', not_approved: 'Your affiliate account is not active',
  no_payout_details: 'Add your payout details first', open_request: 'You already have a payout request in progress',
  invalid_amount: 'Enter a valid amount', below_minimum: 'The amount is below the minimum payout', over_balance: 'The amount is more than your available balance',
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allowMethods(req, res, ['POST'])) return
  const user = await requireAuth(req, res)
  if (!user) return
  if (user.actualUserId) return fail(res, 403, 'member_forbidden', 'Only the account owner can request payouts')
  if (!(await hitRateLimit(`aff-payout:${user.userId}`, 10, 3600))) return fail(res, 429, 'rate_limited', 'Too many attempts')
  const db = supabaseAdmin()
  const settings = await getProgramSettings()
  const { data: aff, error } = await db.from('affiliate_profiles').select('id, status, payout_method, payout_details').eq('user_id', user.userId).maybeSingle()
  if (error) return dbFail(res, 'affiliate_profiles', error)
  if (!aff) return fail(res, 404, 'not_affiliate', 'You are not an affiliate')

  const currency = String(req.body?.currency || 'USD').toUpperCase().slice(0, 3)
  const amount = round2(Number(req.body?.amount))
  const [{ data: commissions, error: cErr }, { data: payouts, error: pErr }] = await Promise.all([
    db.from('affiliate_commissions').select('amount, reversed_amount, currency, status, available_at').eq('affiliate_id', aff.id).eq('currency', currency),
    db.from('affiliate_payouts').select('amount, currency, status').eq('affiliate_id', aff.id),
  ])
  if (cErr || pErr) return dbFail(res, 'affiliate balance', cErr || pErr)
  const bal = balances(commissions || [], (payouts || []).filter(p => p.currency === currency)).find(b => b.currency === currency)
  const problem = payoutProblem({
    amount, available: bal?.available || 0, minPayout: settings.min_payout,
    hasOpenRequest: (payouts || []).some(p => p.status === 'requested' || p.status === 'approved'),
    approved: aff.status === 'approved', programEnabled: settings.enabled,
    hasDetails: !!decryptSecret(aff.payout_details, `affiliate:${aff.id}`),
  })
  if (problem) return fail(res, problem === 'open_request' ? 409 : 400, problem, MESSAGES[problem], { available: bal?.available || 0, min_payout: settings.min_payout })

  const { data: payout, error: insErr } = await db.from('affiliate_payouts').insert({
    affiliate_id: aff.id, amount, currency, method: aff.payout_method, status: 'requested',
  }).select('*').single()
  if (insErr) return dbFail(res, 'affiliate payout request', insErr)
  await logAction({ userId: user.userId, action: 'affiliate_request_payout', resource: 'affiliate_payout', resourceId: payout.id, details: { amount, currency }, ipAddress: getClientIp(req) })
  return res.status(201).json({ payout })
}
