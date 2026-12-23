// POST /api/v1/commerce/payment-match { amount?, currency?, reference?, phone?, text? }
// Orders a manual transfer (InstaPay / Vodafone Cash / bank receipt) may pay, best first.
// Docs: /docs/api/commerce
import type { NextApiRequest, NextApiResponse } from 'next'
import { v1Commerce } from '@/lib/commerce/v1'
import { findOrdersForPaymentMatch } from '@/lib/commerce/orders'
import { body as readBody, sendError } from '@/lib/commerce/api'
import { apiRecordAccess } from '@/lib/governance/scope'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST' && req.method !== 'OPTIONS') return res.status(405).json({ error: 'Method not allowed' })
  const c = await v1Commerce(req, res, { write: false })
  if (!c) return
  const b = readBody(req)
  try {
    const matches = await findOrdersForPaymentMatch(c.userId, {
      amount: b.amount === undefined || b.amount === '' ? null : Number(b.amount), currency: b.currency ? String(b.currency).toUpperCase() : null,
      reference: b.reference ? String(b.reference).slice(0, 40) : null, phone: b.phone ? String(b.phone).slice(0, 30) : null, text: b.text ? String(b.text).slice(0, 5000) : null,
    }, await apiRecordAccess(c.auth))
    return res.status(200).json({ matches: matches.map(m => ({ order_id: m.order.id, number: (m.order as Record<string, unknown>).number, score: m.score, reasons: m.reasons, total: m.order.total, amount_paid: m.order.amount_paid, currency: m.order.currency })) })
  } catch (e) { return sendError(res, e, 'v1 payment match') }
}
