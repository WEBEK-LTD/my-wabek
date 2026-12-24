// What people do with orders, for the audit trail (dashboard and API routes). Server-only.
import type { NextApiRequest } from 'next'
import { audit, auditChange } from '../governance/audit'
import type { OrderRow } from './orders'

type Actor = Parameters<typeof audit>[1]
const FIELDS = ['status', 'payment_status', 'approval_status', 'amount_paid', 'total', 'delivery_fee', 'discount_total', 'address', 'notes'] as const
const fields = (o: OrderRow) => Object.fromEntries(FIELDS.map(k => [k, o[k] ?? null]))

export const auditNewOrder = (req: NextApiRequest, actor: Actor, order: OrderRow) => audit(req, actor, order.user_id, {
  action: 'create', entity_type: 'order', entity_id: order.id, summary: `#${order.number}`,
  after: { ...fields(order), currency: order.currency, source: order.source },
})

/** Only what differs is stored; nothing changed → no event. */
export const auditOrderChange = (req: NextApiRequest, actor: Actor, before: OrderRow, after: OrderRow) =>
  auditChange(req, actor, 'order', after.id, fields(before), fields(after), { ownerId: after.user_id, summary: `#${after.number}` })
