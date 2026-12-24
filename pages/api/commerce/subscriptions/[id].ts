// PUT/DELETE /api/commerce/subscriptions/:id — edit, pause / resume ({ status }), cancel.
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireCommerce } from '@/lib/commerce/access'
import { validateSubscription } from '@/lib/commerce/validate'
import { resumeDate } from '@/lib/commerce/schedule'
import { accountTz } from '@/lib/reports/server'
import { localDay } from '@/lib/reports/core/dates'
import { allow, body, isUuid, q, sendError } from '@/lib/commerce/api'
import { outOfScope } from '@/lib/governance/scope'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allow(req, res, ['PUT', 'DELETE'])) return
  const c = await requireCommerce(req, res)
  if (!c) return
  const id = q(req, 'id')
  if (!isUuid(id)) return res.status(404).json({ error: 'Subscription not found' })
  const db = supabaseAdmin()
  try {
    const { data: sub } = await db.from('commerce_subscriptions').select('*').eq('id', id).eq('user_id', c.ownerId).maybeSingle()
    if (!sub || await outOfScope(c.user, 'contact', sub.contact_id)) return res.status(404).json({ error: 'Subscription not found' })
    if (req.method === 'DELETE') {
      const { error } = await db.from('commerce_subscriptions').delete().eq('id', id).eq('user_id', c.ownerId)
      if (error) throw error
      return res.status(200).json({ ok: true })
    }
    const b = body(req)
    let patch: Record<string, unknown>
    const today = localDay(Date.now(), await accountTz(db, c.ownerId))
    if (Object.keys(b).length === 1 && ['active', 'paused', 'cancelled'].includes(b.status)) {
      patch = { status: b.status }
      // Resuming after the date passed: next cycle from today.
      if (b.status === 'active') patch.next_run_on = resumeDate(sub.next_run_on, today)
    } else {
      const v = validateSubscription({ ...sub, ...b }, sub.next_run_on < today && b.next_run_on === undefined ? sub.next_run_on : today)
      if (!v.ok) return res.status(400).json({ error: v.error, field: v.field, code: 'invalid' })
      patch = v.values
      if (['active', 'paused', 'cancelled'].includes(b.status)) patch.status = b.status
    }
    const { data, error } = await db.from('commerce_subscriptions').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id).select('*').maybeSingle()
    if (error) throw error
    return res.status(200).json({ subscription: data })
  } catch (e) { return sendError(res, e, 'subscription') }
}
