import type { NextApiRequest, NextApiResponse } from 'next'
import { v1JourneysAuth, cleanPhone } from '@/lib/journeys/api-v1'
import { fireJourneyEvent, loadContact } from '@/lib/journeys/runtime'
import { isUuid, sendError } from '@/lib/journeys/server'

/**
 * POST /api/v1/journeys/events
 *   { event: "invoice.paid", phone?: "9665…", contact_id?: uuid, data?: { … } }
 * Starts journeys whose start step is "API event" with this name, and moves
 * contacts that a journey is waiting on for this event. `data` values are
 * available in messages as {{trigger.<key>}}.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ error: 'Method not allowed' }) }
  const ctx = await v1JourneysAuth(req, res, 'journeys', '/api/v1/journeys/events')
  if (!ctx) return
  const b = (req.body || {}) as Record<string, unknown>
  const event = String(b.event || '').trim()
  if (!/^[a-z0-9_.:-]{1,64}$/i.test(event)) return res.status(400).json({ error: 'event is required (letters, numbers, . _ : -, up to 64)', code: 'invalid_fields', fields: ['event'] })
  const phone = cleanPhone(b.phone)
  const contactId = isUuid(b.contact_id) ? b.contact_id : null
  if (!contactId && phone.length < 8) return res.status(400).json({ error: 'phone or contact_id is required', code: 'invalid_fields', fields: ['phone', 'contact_id'] })
  const raw = b.data && typeof b.data === 'object' && !Array.isArray(b.data) ? (b.data as Record<string, unknown>) : {}
  const data: Record<string, string | number | boolean> = {}
  for (const [k, v] of Object.entries(raw).slice(0, 30)) {
    if (!/^[A-Za-z0-9_]{1,40}$/.test(k)) continue
    if (typeof v === 'string') data[k] = v.slice(0, 500)
    else if (typeof v === 'number' || typeof v === 'boolean') data[k] = v
  }
  try {
    const contact = await loadContact(ctx.db, ctx.userId, { contactId, phone: phone || null })
    if (!contact) return res.status(404).json({ error: 'No contact with this phone or id', code: 'contact_not_found' })
    const r = await fireJourneyEvent(ctx.userId, { type: 'api_event', name: event, data }, { contactId: contact.id, phone: contact.phone })
    return res.status(202).json({ ok: true, contact_id: contact.id, enrolled: r.enrolled, moved: r.moved })
  } catch (e) { return sendError(res, e) }
}
