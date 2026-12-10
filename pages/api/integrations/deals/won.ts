import type { NextApiRequest, NextApiResponse } from 'next'
import { connectorAuth, sendError, str } from '@/lib/integrations/api'
import { onDealWon } from '@/lib/integrations/engine'
import { normalizePhone } from '@/lib/integrations/util'

// POST /api/integrations/deals/won — deal adapter (#49 / #65).
// { deal: { id, title, amount, currency, contact?: { name, phone, email } } }
// Creates the sale order / invoice in every connected CRM / accounting system
// whose "When a deal is won" option is on. lib/crm/deals.ts (crm/deals) calls
// onDealWon() from lib/integrations/engine directly; this endpoint is for the UI
// and other callers. Idempotent per deal id and connection.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const user = await connectorAuth(req, res, { write: true })
  if (!user) return
  try {
    const d = (req.body?.deal || {}) as Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
    const id = str(d.id, 80)
    const title = str(d.title, 200)
    if (!id || !title) return res.status(400).json({ error: 'deal.id and deal.title are required', code: 'missing_fields' })
    const amount = Math.max(0, parseFloat(String(d.amount ?? 0)) || 0)
    const c = d.contact || {}
    const results = await onDealWon(user.userId, {
      externalId: id, title, won: true, amount: { amount, currency: str(d.currency, 3).toUpperCase() || 'SAR' },
      contact: c && (c.phone || c.name || c.email) ? { externalId: '', name: str(c.name, 120), phone: normalizePhone(c.phone), email: str(c.email, 200) || undefined } : undefined,
      closedAt: new Date().toISOString(),
    })
    return res.status(200).json({ results })
  } catch (e) {
    return sendError(res, e, 'deals.won')
  }
}
