import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAdmin } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { getClientIp, logAction } from '@/lib/middleware'
import { ManualActivationError, activateManualPlan, parseManualActivation } from '@/lib/billing/manual-activation'

/**
 * Manual plan activation (support flow) — Admin → Users → "Activate paid plan".
 *
 *   POST { user_id, plan_id, billing_cycle, period_end, amount?, currency?, method, reference?, note? }
 *     → { ok, payment_id, plan_name }   (sets the plan, the subscriptions row and the ledger; audited)
 *   GET ?user_id=… → { payments: [...] }  (the user's manual payments, newest first)
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const admin = await requireAdmin(req, res)
  if (!admin) return
  const db = supabaseAdmin()

  if (req.method === 'GET') {
    const userId = String(req.query.user_id || '')
    if (!/^[0-9a-f-]{36}$/i.test(userId)) return res.status(400).json({ error: 'user_id required' })
    const { data, error } = await db.from('manual_payments')
      .select('id, plan_id, billing_cycle, period_start, period_end, amount, currency, method, reference, note, created_at, plans(name)')
      .eq('user_id', userId).order('created_at', { ascending: false }).limit(20)
    if (error) return res.status(200).json({ payments: [], unavailable: true })
    return res.status(200).json({ payments: data || [] })
  }

  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  try {
    const input = parseManualActivation(req.body)
    const r = await activateManualPlan(db, input, admin.userId)
    await logAction({
      userId: admin.userId, action: 'admin_manual_activation', resource: 'user', resourceId: input.user_id,
      details: {
        plan_id: input.plan_id, plan: r.plan_name, billing_cycle: input.billing_cycle, period_end: input.period_end,
        amount: input.amount, currency: input.currency, method: input.method, reference: input.reference,
        payment_id: r.payment_id,
      },
      ipAddress: getClientIp(req),
    })
    return res.status(200).json({ ok: true, ...r })
  } catch (e) {
    if (e instanceof ManualActivationError) return res.status(e.status).json({ error: e.message, code: e.code })
    console.error('[admin manual-activation] failed:', (e as Error)?.message)
    return res.status(500).json({ error: 'Could not activate the plan' })
  }
}
