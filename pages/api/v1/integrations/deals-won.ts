import type { NextApiRequest, NextApiResponse } from 'next'
import { v1Auth } from '@/lib/integrations/v1'
import { onDealWon } from '@/lib/integrations/engine'
import { normalizePhone } from '@/lib/integrations/util'
import { isMissingDbObject } from '@/lib/db-compat'

// POST /api/v1/integrations/deals-won — a deal was won elsewhere: create the sale order /
// invoice in each connected CRM / accounting system set up for it (permission contacts:write).
// { id, title, amount, currency, contact?: { name, phone, email } } — idempotent per id.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method === 'OPTIONS') return res.status(204).end()
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const auth = await v1Auth(req, res, 'contacts:write')
  if (!auth) return
  const b = (req.body || {}) as Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
  const id = String(b.id || '').slice(0, 80)
  const title = String(b.title || '').slice(0, 200)
  if (!id || !title) return res.status(400).json({ error: 'id and title are required', code: 'missing_fields' })
  try {
    const c = b.contact || {}
    const results = await onDealWon(auth.userId, {
      externalId: id, title, won: true,
      amount: { amount: Math.max(0, parseFloat(String(b.amount ?? 0)) || 0), currency: String(b.currency || 'SAR').slice(0, 3).toUpperCase() },
      contact: c.phone || c.name || c.email ? { externalId: '', name: String(c.name || '').slice(0, 120), phone: normalizePhone(c.phone), email: c.email ? String(c.email).slice(0, 200) : undefined } : undefined,
      closedAt: new Date().toISOString(),
    })
    return res.status(200).json({ results })
  } catch (e) {
    if (isMissingDbObject(e)) return res.status(503).json({ error: 'Not available yet', code: 'not_migrated' })
    console.error('[v1 deals-won]', (e as Error)?.message)
    return res.status(500).json({ error: 'Internal error' })
  }
}
