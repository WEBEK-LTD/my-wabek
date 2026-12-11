import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { readRawBody, withTimeout } from '@/lib/raw-body'
import { getProvider } from '@/lib/integrations/registry'
import { SHIPPING_CONNECTORS, STORE_CONNECTORS } from '@/lib/integrations/providers'
import { categoryAllowed, contextFor, errorText, integrationGate, logEvent, type ConnectionRow } from '@/lib/integrations/server'
import { handleInbound } from '@/lib/integrations/engine'
import type { WebhookInput } from '@/lib/integrations/types'
import { parseJson } from '@/lib/integrations/util'

export const config = { api: { bodyParser: false } }

// POST /api/integrations/hooks/:provider/:token — inbound webhooks from stores and carriers.
//   :token = the connection's random webhook_token (the URL is the secret for
//            providers that do not sign deliveries: Zid, ikas, Bosta);
//   Salla sends every merchant's events to one app-level URL:
//            /api/integrations/hooks/salla/app — the merchant id picks the connection.
// Signed providers (Shopify, Salla) are also verified by signature.
// Always answers quickly; failures are logged on the connection, not retried forever.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method === 'GET' || req.method === 'HEAD') return res.status(200).json({ ok: true })
  if (req.method !== 'POST') return res.status(405).end()
  const def = getProvider(req.query.provider)
  if (!def) return res.status(404).json({ error: 'Unknown provider' })
  let raw: string
  try { raw = (await readRawBody(req, 2 * 1024 * 1024)).toString('utf8') } catch { return res.status(413).json({ error: 'Body too large' }) }
  const db = supabaseAdmin()
  const token = String(req.query.token || '')

  let row: ConnectionRow | null = null
  if (def.id === 'salla' && token === 'app') {
    const merchant = String(parseJson(raw)?.merchant ?? '')
    if (merchant) {
      const { data } = await db.from('integration_connections').select('*').eq('provider', 'salla').eq('external_account_id', merchant).neq('status', 'disconnected').maybeSingle()
      row = (data as ConnectionRow) || null
    }
  } else if (/^[A-Za-z0-9_-]{20,64}$/.test(token)) {
    const { data } = await db.from('integration_connections').select('*').eq('webhook_token', token).eq('provider', def.id).maybeSingle()
    row = (data as ConnectionRow) || null
  }
  // Unknown store / removed connection: 200 so the provider stops retrying, nothing processed.
  if (!row || row.status === 'disconnected') return res.status(200).json({ ok: true, ignored: 'unknown_connection' })

  const input: WebhookInput = { headers: req.headers, rawBody: raw, query: req.query }
  const ctx = await contextFor(row, db)
  const store = STORE_CONNECTORS[def.id]
  const carrier = SHIPPING_CONNECTORS[def.id]
  try {
    const verify = store?.verifyWebhook
    if (verify && !verify(input, ctx)) {
      await logEvent(db, { userId: row.user_id, connectionId: row.id, direction: 'in', event: 'webhook', status: 'error', detail: 'invalid_signature' })
      return res.status(401).json({ error: 'Invalid signature' })
    }
    const gate = await integrationGate(row.user_id, db)
    if (!categoryAllowed(gate, row.category)) {
      await logEvent(db, { userId: row.user_id, connectionId: row.id, direction: 'in', event: 'webhook', status: 'skipped', detail: 'plan' })
      return res.status(200).json({ ok: true, ignored: 'plan' })
    }
    const events = store ? store.parseWebhook(input, ctx) : carrier?.parseWebhook ? carrier.parseWebhook(input, ctx) : []
    const result = await withTimeout(handleInbound(db, row, events), 8000, { handled: -1 })
    return res.status(200).json({ ok: true, ...result })
  } catch (e) {
    await logEvent(db, { userId: row.user_id, connectionId: row.id, direction: 'in', event: 'webhook', status: 'error', detail: errorText(e) })
    return res.status(200).json({ ok: false })
  }
}
