import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { logAction } from '@/lib/middleware'
import { connectorAuth, sendError, str } from '@/lib/integrations/api'
import { categoryAllowed, getConnection, integrationGate, logEvent, planError, publicConnection } from '@/lib/integrations/server'
import { appBaseUrl } from '@/lib/integrations/engine'
import { NOTIFY_DEFS, MSG_LANGS } from '@/lib/integrations/messages'
import { ADVANCED_SETTINGS, CATEGORY_FEATURE } from '@/lib/integrations/registry'

// GET    /api/integrations/connections/:id — detail, counters, recent activity, webhook URL
// PATCH  /api/integrations/connections/:id — settings (notifications, templates, sync options)
// DELETE /api/integrations/connections/:id — disconnect (credentials wiped, history kept)
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!['GET', 'PATCH', 'DELETE'].includes(String(req.method))) return res.status(405).json({ error: 'Method not allowed' })
  const user = await connectorAuth(req, res)
  if (!user) return
  const db = supabaseAdmin()
  const ownerId = user.userId
  try {
    const row = await getConnection(ownerId, String(req.query.id || ''), db)
    if (!row || row.status === 'disconnected') return res.status(404).json({ error: 'Not found', code: 'not_found' })

    if (req.method === 'GET') {
      const kinds = ['order', 'customer', 'cart', 'product', 'invoice', 'contact', 'deal']
      const counts: Record<string, number> = {}
      await Promise.all(kinds.map(async k => {
        const { count } = await db.from('integration_records').select('id', { count: 'exact', head: true }).eq('connection_id', row.id).eq('kind', k)
        counts[k] = count || 0
      }))
      const { count: shipments } = await db.from('integration_shipments').select('id', { count: 'exact', head: true }).eq('connection_id', row.id)
      counts.shipment = shipments || 0
      const { count: sent } = await db.from('integration_events').select('id', { count: 'exact', head: true }).eq('connection_id', row.id).eq('direction', 'notify').eq('status', 'ok')
      counts.notified = sent || 0
      const { data: events } = await db.from('integration_events').select('id, direction, event, status, external_id, detail, created_at')
        .eq('connection_id', row.id).order('created_at', { ascending: false }).limit(40)
      const { data: instances } = await db.from('whatsapp_instances').select('id, name:display_name, phone_number, status').eq('user_id', ownerId).order('created_at', { ascending: true })
      const gate = await integrationGate(ownerId, db)
      return res.status(200).json({
        connection: publicConnection(row),
        counts,
        events: events || [],
        instances: instances || [],
        gate,
        webhook_url: `${appBaseUrl()}/api/integrations/hooks/${row.provider}/${row.webhook_token}`,
        import: row.sync_cursor?.import || null,
        import_done_at: row.sync_cursor?.import_done_at || null,
      })
    }

    if (req.method === 'DELETE') {
      const { error: failed } = await db.from('integration_connections').update({
        status: 'disconnected', credentials: {}, external_account_id: null, updated_at: new Date().toISOString(),
      }).eq('id', row.id)
      if (failed) throw failed
      await logEvent(db, { userId: ownerId, connectionId: row.id, direction: 'sync', event: 'disconnected' })
      await logAction({ userId: user.actualUserId || ownerId, action: 'integration_disconnected', resource: 'integration_connections', resourceId: row.id, details: { provider: row.provider } })
      return res.status(200).json({ ok: true })
    }

    // PATCH — only known settings; texts capped.
    const b = (req.body || {}) as Record<string, unknown>
    const next: Record<string, unknown> = { ...(row.settings || {}) }
    if (b.notify && typeof b.notify === 'object') {
      const n: Record<string, boolean> = { ...(next.notify as Record<string, boolean> || {}) }
      for (const d of NOTIFY_DEFS) if (typeof (b.notify as Record<string, unknown>)[d.key] === 'boolean') n[d.key] = (b.notify as Record<string, boolean>)[d.key]
      next.notify = n
    }
    if (b.templates && typeof b.templates === 'object') {
      const t: Record<string, string> = { ...(next.templates as Record<string, string> || {}) }
      for (const d of NOTIFY_DEFS) {
        const v = (b.templates as Record<string, unknown>)[d.key]
        if (typeof v === 'string') { if (v.trim()) t[d.key] = v.slice(0, 1000); else delete t[d.key] }
      }
      next.templates = t
    }
    if (typeof b.language === 'string' && (b.language === 'auto' || (MSG_LANGS as string[]).includes(b.language))) next.language = b.language
    if (b.instance_id === null || typeof b.instance_id === 'string') {
      if (b.instance_id) {
        const { data: inst } = await db.from('whatsapp_instances').select('id').eq('id', b.instance_id).eq('user_id', ownerId).maybeSingle()
        if (!inst) return res.status(400).json({ error: 'Unknown WhatsApp number', code: 'invalid_input' })
      }
      next.instance_id = b.instance_id || null
    }
    if (b.cart_delay_minutes !== undefined) next.cart_delay_minutes = Math.min(1440, Math.max(15, parseInt(String(b.cart_delay_minutes), 10) || 60))
    if (typeof b.sync_contacts === 'boolean') next.sync_contacts = b.sync_contacts
    if (typeof b.two_way === 'boolean') next.two_way = b.two_way
    if (typeof b.cod_handoff === 'boolean') next.cod_handoff = b.cod_handoff
    if (typeof b.einvoice === 'boolean') next.einvoice = b.einvoice
    if (typeof b.auto_invoice_on === 'string' && ['off', 'confirmed', 'delivered'].includes(b.auto_invoice_on)) next.auto_invoice_on = b.auto_invoice_on
    if (typeof b.deal_won === 'string' && ['off', 'sale_order', 'invoice'].includes(b.deal_won)) next.deal_won = b.deal_won
    if (typeof b.default_weight_kg === 'number' || typeof b.default_weight_kg === 'string') next.default_weight_kg = Math.min(100, Math.max(0.1, parseFloat(String(b.default_weight_kg)) || 1))
    if (b.advanced && typeof b.advanced === 'object') {
      const adv: Record<string, string | boolean> = { ...(next.advanced as Record<string, string | boolean> || {}) }
      for (const f of ADVANCED_SETTINGS[row.provider] || []) {
        const v = (b.advanced as Record<string, unknown>)[f.key]
        if (f.type === 'checkbox' && typeof v === 'boolean') adv[f.key] = v
        else if (typeof v === 'string') {
          const t = v.trim().slice(0, 200)
          if (f.options && t && !f.options.some(o => o.value === t)) continue
          if (t) adv[f.key] = t; else delete adv[f.key]
        }
      }
      next.advanced = adv
    }
    // Connected for the contact import: "Turn on sync" makes it a full connection.
    const syncOn = b.import_only === false && row.import_only
    if (syncOn && !categoryAllowed(await integrationGate(ownerId, db), row.category)) return res.status(403).json(planError(CATEGORY_FEATURE[row.category]))
    const displayName = str(b.display_name, 120)
    const { data: updated, error } = await db.from('integration_connections').update({
      settings: next, ...(syncOn ? { import_only: false } : {}), ...(displayName ? { display_name: displayName } : {}), updated_at: new Date().toISOString(),
    }).eq('id', row.id).select('*').single()
    if (error) throw error
    return res.status(200).json({ connection: publicConnection(updated) })
  } catch (e) {
    return sendError(res, e, 'connection')
  }
}
