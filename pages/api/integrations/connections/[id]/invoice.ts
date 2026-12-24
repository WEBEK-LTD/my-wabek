import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { connectorAuth, sendError } from '@/lib/integrations/api'
import { getConnection, integrationGate, planError } from '@/lib/integrations/server'
import { createInvoiceForOrder } from '@/lib/integrations/engine'
import type { NormalizedOrder } from '@/lib/integrations/types'

// POST /api/integrations/connections/:id/invoice { order_record_id, einvoice? }
// Creates an invoice in this accounting connection from a synced store order.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const user = await connectorAuth(req, res, { write: true })
  if (!user) return
  const db = supabaseAdmin()
  try {
    const acct = await getConnection(user.userId, String(req.query.id || ''), db)
    if (!acct || acct.status === 'disconnected' || acct.category !== 'accounting') return res.status(404).json({ error: 'Not found', code: 'not_found' })
    const gate = await integrationGate(user.userId, db)
    if (!gate.features.allow_accounting_connectors) return res.status(403).json(planError('allow_accounting_connectors'))
    const recordId = String(req.body?.order_record_id || '')
    const { data: rec } = await db.from('integration_records').select('id, data').eq('id', recordId).eq('user_id', user.userId).eq('kind', 'order').maybeSingle()
    if (!rec) return res.status(404).json({ error: 'Order not found', code: 'not_found' })
    const eInvoice = req.body?.einvoice === true || acct.settings?.einvoice === true
    if (eInvoice && !gate.features.allow_einvoicing) return res.status(403).json(planError('allow_einvoicing'))
    const inv = await createInvoiceForOrder(db, acct, rec.id, rec.data as NormalizedOrder, { eInvoice, takeOver: true })
    if (!inv) return res.status(409).json({ error: 'An invoice already exists for this order', code: 'already_invoiced' })
    return res.status(201).json({ invoice: inv })
  } catch (e) {
    return sendError(res, e, 'invoice')
  }
}
