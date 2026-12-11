import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { connectorAuth, sendError } from '@/lib/integrations/api'
import { categoryAllowed, contextFor, getConnection, integrationGate, logEvent, planError, errorText } from '@/lib/integrations/server'
import { CATEGORY_FEATURE } from '@/lib/integrations/registry'
import { STORE_CONNECTORS } from '@/lib/integrations/providers'
import {
  appBaseUrl, pollOrders, pullContactsFromCrm, pullWonDeals, pushContactsToCrm, runImportStep,
} from '@/lib/integrations/engine'

// POST /api/integrations/connections/:id/sync  { action }
//   import    — one bounded step of the initial import (call again until done)
//   restart   — start the initial import over
//   poll      — fetch orders changed since the last poll (Trendyol, Foodics)
//   crm       — CRM two-way sync now (push WABEK contacts, pull CRM contacts and won deals)
//   webhooks  — (re)register the store's webhooks
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const user = await connectorAuth(req, res, { write: true })
  if (!user) return
  const db = supabaseAdmin()
  try {
    const row = await getConnection(user.userId, String(req.query.id || ''), db)
    if (!row || row.status === 'disconnected') return res.status(404).json({ error: 'Not found', code: 'not_found' })
    const gate = await integrationGate(user.userId, db)
    const allowed = categoryAllowed(gate, row.category) || (row.import_only && gate.features.allow_contact_import)
    if (!allowed) return res.status(403).json(planError(CATEGORY_FEATURE[row.category]))
    const action = String((req.body || {}).action || 'import')

    if (action === 'restart') {
      await db.from('integration_connections').update({ sync_cursor: { ...(row.sync_cursor || {}), import: null, import_done_at: null } }).eq('id', row.id)
      row.sync_cursor = { ...(row.sync_cursor || {}), import: null }
      return res.status(200).json(await runImportStep(db, row, 7000))
    }
    if (action === 'import') return res.status(200).json(await runImportStep(db, row, 7000))
    if (action === 'poll') return res.status(200).json({ imported: await pollOrders(db, row) })
    if (action === 'crm') {
      if (row.category !== 'crm') return res.status(400).json({ error: 'Not a CRM connection', code: 'invalid_input' })
      if (row.import_only) return res.status(403).json(planError('allow_crm_connectors'))
      const pushed = row.settings?.two_way === false ? 0 : await pushContactsToCrm(db, row, 100)
      const pulled = await pullContactsFromCrm(db, row)
      const deals = await pullWonDeals(db, row)
      await db.from('integration_connections').update({ last_sync_at: new Date().toISOString(), last_error: null }).eq('id', row.id)
      return res.status(200).json({ pushed, pulled, deals })
    }
    if (action === 'webhooks') {
      const sc = STORE_CONNECTORS[row.provider]
      if (!sc?.registerWebhooks) return res.status(400).json({ error: 'This provider’s webhooks are set up on its side', code: 'not_supported' })
      try {
        const r = await sc.registerWebhooks(await contextFor(row, db), `${appBaseUrl()}/api/integrations/hooks/${row.provider}/${row.webhook_token}`)
        await logEvent(db, { userId: user.userId, connectionId: row.id, direction: 'out', event: 'webhooks.register', detail: r.registered.join(', ') })
        return res.status(200).json(r)
      } catch (e) {
        await logEvent(db, { userId: user.userId, connectionId: row.id, direction: 'out', event: 'webhooks.register', status: 'error', detail: errorText(e) })
        throw e
      }
    }
    return res.status(400).json({ error: 'Unknown action', code: 'invalid_input' })
  } catch (e) {
    return sendError(res, e, 'sync')
  }
}
