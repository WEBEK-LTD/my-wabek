import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { applyOrderAction, hasStore, noOutcome, orderRisk, sendConfirmation, storeOutcome, syncOrderToStore, type OrderTransition } from '@/lib/crm-qw/cod'
import { actorOf, audit, dbError, loadSettings, qwPlan, requireQwAccess, upgradeError } from '@/lib/crm-qw/server'
import { failureReason } from '@/lib/message-logs/reasons'
import { codOrderVisible, recordAccess } from '@/lib/governance/scope'

// GET  /api/crm/cod/orders/:id → order + timeline + receipts
// POST /api/crm/cod/orders/:id { action, reason? }
// → { order, outcome: { sent, code, reason, store } }: what the customer and the store got (null = not asked for);
//   code: the sender's own words, reason: a key of lib/message-logs/reasons
//   confirm | cancel | mark_paid | mark_unpaid | flag | send (send / resend the confirmation) | sync (push to store again) | block (add phone to blocklist)
const TRANSITIONS: Record<string, OrderTransition> = { confirm: 'confirm', cancel: 'cancel', mark_paid: 'mark_paid', mark_unpaid: 'mark_unpaid', flag: 'flag' }

const withReason = (o: ReturnType<typeof noOutcome>) => ({ ...o, reason: o.sent === false ? failureReason(o.code, o.code) : null })

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const user = await requireQwAccess(req, res, 'orders')
  if (!user) return
  const id = String(req.query.id || '')
  if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(400).json({ error: 'Invalid id' })
  const db = supabaseAdmin()
  try {
    const { data: order, error } = await db.from('crm_orders').select('*').eq('id', id).eq('user_id', user.userId).maybeSingle()
    if (error) throw error
    if (!order || !(await codOrderVisible(await recordAccess(user), order))) return res.status(404).json({ error: 'Order not found' })

    if (req.method === 'GET') {
      const [{ data: events }, { data: receipts }, { data: blocked }] = await Promise.all([
        db.from('crm_qw_audit').select('id, action, actor_type, actor_id, detail, created_at').eq('user_id', user.userId).eq('entity_id', id).order('created_at', { ascending: true }).limit(100),
        db.from('crm_payment_receipts').select('id, status, amount, currency, created_at, media_url, match_confidence').eq('user_id', user.userId).eq('matched_order_id', id).order('created_at', { ascending: false }).limit(10),
        db.from('crm_phone_blocklist').select('id').eq('user_id', user.userId).eq('phone', order.phone).limit(1),
      ])
      // Names of team members in the timeline
      const actorIds = Array.from(new Set((events || []).map(e => e.actor_id).filter(Boolean)))
      const names: Record<string, string> = {}
      if (actorIds.length) {
        const { data: people } = await db.from('users').select('id, name, email').in('id', actorIds)
        for (const p of people || []) names[p.id] = p.name || p.email
      }
      return res.status(200).json({ order, events: (events || []).map(e => ({ ...e, actor_name: e.actor_id ? names[e.actor_id] || null : null })), receipts: receipts || [], blocked: !!blocked?.length })
    }
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })

    const action = String(req.body?.action || '')
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.slice(0, 300) : null
    const settings = (await loadSettings(db, user.userId)).cod
    const actor = actorOf(user)
    if (TRANSITIONS[action]) {
      const outcome = noOutcome()
      const updated = await applyOrderAction(db, order, TRANSITIONS[action], { outcome, settings, actorType: 'user', actorId: actor.actorId, reason, notifyCustomer: req.body?.notify === true })
      return res.status(200).json({ order: updated || order, outcome: withReason(outcome) })
    }
    if (action === 'send') {
      const plan = await qwPlan(user.userId)
      if (!plan.features.allow_cod_confirm) return res.status(403).json(upgradeError('allow_cod_confirm'))
      if (['confirmed', 'rescheduled', 'cancelled'].includes(order.status) || order.payment_status === 'paid') return res.status(409).json({ error: 'This order is already decided', code: 'already_decided' })
      const resend = order.status === 'awaiting_reply'
      const { order: updated, sent, code } = await sendConfirmation(db, order, settings, { reminder: resend })
      if (sent) await audit(db, { userId: user.userId, entity: 'order', entityId: id, action: resend ? 'manual_reminder' : 'manual_send', ...actor })
      return res.status(200).json({ order: updated || order, outcome: withReason({ ...noOutcome(), sent, code }) })
    }
    if (action === 'sync') {
      if (!hasStore(order)) return res.status(400).json({ error: 'This order is not from a connected store', code: 'no_store' })
      const updated = await syncOrderToStore(db, { ...order, store_sync_attempts: 0 }, settings)
      return res.status(200).json({ order: updated || order, outcome: { ...noOutcome(), store: storeOutcome(updated) } })
    }
    if (action === 'block' || action === 'unblock') {
      if (action === 'block') {
        await db.from('crm_phone_blocklist').upsert({ user_id: user.userId, phone: order.phone, reason: reason || 'order', created_by: actor.actorId }, { onConflict: 'user_id,phone' })
      } else {
        await db.from('crm_phone_blocklist').delete().eq('user_id', user.userId).eq('phone', order.phone)
      }
      const risk = await orderRisk(db, user.userId, order.phone, Number(order.total) || 0, order.id)
      const { data: updated } = await db.from('crm_orders').update({ risk_score: risk.score, risk_reasons: risk.reasons, updated_at: new Date().toISOString() }).eq('id', id).select('*').maybeSingle()
      await audit(db, { userId: user.userId, entity: 'order', entityId: id, action: action === 'block' ? 'phone_blocked' : 'phone_unblocked', ...actor })
      return res.status(200).json({ order: updated || order })
    }
    return res.status(400).json({ error: 'Unknown action' })
  } catch (e) {
    return dbError(res, e, 'cod order')
  }
}
