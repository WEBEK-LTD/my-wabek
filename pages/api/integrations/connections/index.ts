import type { NextApiRequest, NextApiResponse } from 'next'
import { randomUUID } from 'crypto'
import { supabaseAdmin } from '@/lib/supabase'
import { assertPublicUrl } from '@/lib/security'
import { logAction } from '@/lib/middleware'
import { connectorAuth, sendError, str } from '@/lib/integrations/api'
import { CATEGORY_FEATURE, PROVIDERS, getProvider, missingFields } from '@/lib/integrations/registry'
import { anyConnector, STORE_CONNECTORS } from '@/lib/integrations/providers'
import {
  canAddConnection, categoryAllowed, contextFor, encryptCredentials, errorText, integrationGate, listConnections,
  logEvent, newWebhookToken, oauthClientFor, planError, publicConnection, type ConnectionRow,
} from '@/lib/integrations/server'
import { appBaseUrl } from '@/lib/integrations/engine'
import { ConnectorError } from '@/lib/integrations/types'

// GET  /api/integrations/connections — the account's connectors + plan gate + which OAuth apps are configured.
// POST /api/integrations/connections — connect a credentials-based provider { provider, fields, import_only? }.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const user = await connectorAuth(req, res)
  if (!user) return
  const db = supabaseAdmin()
  const ownerId = user.userId
  try {
    if (req.method === 'GET') {
      const [rows, gate] = await Promise.all([listConnections(ownerId, db), integrationGate(ownerId, db)])
      const oauthReady = Object.fromEntries(await Promise.all(PROVIDERS.filter(p => p.auth === 'oauth').map(async p => [p.id, !!(await oauthClientFor(p))] as const)))
      return res.status(200).json({ connections: rows.map(publicConnection), gate, oauth_ready: oauthReady })
    }

    const body = (req.body || {}) as { provider?: string; fields?: Record<string, unknown> }
    const def = getProvider(body.provider)
    if (!def) return res.status(400).json({ error: 'Unknown provider', code: 'invalid_input' })
    if (def.auth === 'oauth') return res.status(400).json({ error: 'This provider connects through OAuth', code: 'use_oauth' })
    const gate = await integrationGate(ownerId, db)
    if (!categoryAllowed(gate, def.category)) return res.status(403).json(planError(CATEGORY_FEATURE[def.category]))
    if (!canAddConnection(gate)) return res.status(403).json(planError('max_integration_connections', gate.maxConnections))

    const values: Record<string, string> = {}
    for (const f of def.fields) values[f.key] = str(body.fields?.[f.key], 2000)
    const missing = missingFields(def, values)
    if (missing.length) return res.status(400).json({ error: 'Missing required fields', code: 'missing_fields', fields: missing })
    // Normalise the fields users commonly paste in another form.
    if (def.id === 'shopify') {
      const d = values.shop_domain.toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '')
      values.shop_domain = d.includes('.') ? d : `${d}.myshopify.com`
      if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(values.shop_domain)) return res.status(400).json({ error: 'Use your store’s .myshopify.com domain', code: 'invalid_input', fields: ['shop_domain'] })
    }
    if (def.id === 'odoo') {
      try { values.url = (await assertPublicUrl(values.url, { httpsOnly: true })).origin } catch { return res.status(400).json({ error: 'The Odoo URL must be a public https address', code: 'invalid_url', fields: ['url'] }) }
    }
    if (def.id === 'daftra') values.subdomain = values.subdomain.toLowerCase().replace(/^https?:\/\//, '').replace(/\.daftra\.com.*$/, '').replace(/[^a-z0-9-]/g, '')
    if (def.id === 'ikas') values.store_name = values.store_name.toLowerCase().replace(/^https?:\/\//, '').replace(/\.myikas\.com.*$/, '').replace(/[^a-z0-9-]/g, '')

    const id = randomUUID()
    const settings: Record<string, string> = {}
    const secrets: Record<string, string> = {}
    for (const f of def.fields) {
      if (!values[f.key]) continue
      if (f.public) settings[f.key] = values[f.key]
      else secrets[f.key] = values[f.key]
    }
    const row = {
      id, user_id: ownerId, provider: def.id, category: def.category, status: 'pending', display_name: def.name,
      credentials: encryptCredentials(id, secrets), settings, webhook_token: newWebhookToken(), created_by: user.actualUserId || null,
    }
    const { data: inserted, error: insErr } = await db.from('integration_connections').insert(row).select('*').single()
    if (insErr) throw insErr
    const conn = inserted as ConnectionRow

    let verified: { accountId: string; accountName: string }
    try {
      const connector = anyConnector(def.id)
      if (!connector) throw new ConnectorError('not_supported', 'Provider not available')
      verified = await connector.verify(await contextFor(conn, db))
    } catch (e) {
      await db.from('integration_connections').delete().eq('id', id)
      return sendError(res, e instanceof ConnectorError ? e : new ConnectorError('auth_failed', errorText(e)), 'connect.verify')
    }

    const { data: updated, error: upErr } = await db.from('integration_connections').update({
      status: 'connected', external_account_id: verified.accountId || null, display_name: verified.accountName || def.name,
      updated_at: new Date().toISOString(),
    }).eq('id', id).select('*').single()
    if (upErr) {
      await db.from('integration_connections').delete().eq('id', id)
      if (upErr.code === '23505') return res.status(409).json({ error: 'This account is already connected to a WABEK account', code: 'account_already_linked' })
      throw upErr
    }
    await logEvent(db, { userId: ownerId, connectionId: id, direction: 'sync', event: 'connected', detail: verified.accountName })
    await logAction({ userId: user.actualUserId || ownerId, action: 'integration_connected', resource: 'integration_connections', resourceId: id, details: { provider: def.id } })

    // Webhooks the store API lets us register (best-effort; the detail page can retry).
    const sc = STORE_CONNECTORS[def.id]
    let webhooks: string[] = []
    if (sc?.registerWebhooks && def.webhooks === 'auto') {
      try {
        const ctx = await contextFor(updated as ConnectionRow, db)
        webhooks = (await sc.registerWebhooks(ctx, `${appBaseUrl()}/api/integrations/hooks/${def.id}/${conn.webhook_token}`)).registered
        await logEvent(db, { userId: ownerId, connectionId: id, direction: 'out', event: 'webhooks.register', detail: webhooks.join(', ') })
      } catch (e) {
        await logEvent(db, { userId: ownerId, connectionId: id, direction: 'out', event: 'webhooks.register', status: 'error', detail: errorText(e) })
      }
    }
    return res.status(201).json({ connection: publicConnection(updated as ConnectionRow), webhooks })
  } catch (e) {
    return sendError(res, e, 'connections')
  }
}
