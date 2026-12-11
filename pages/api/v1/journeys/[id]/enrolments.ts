import type { NextApiRequest, NextApiResponse } from 'next'
import { v1JourneysAuth, cleanPhone } from '@/lib/journeys/api-v1'
import { enrolContact, loadContact, type JourneyRow } from '@/lib/journeys/runtime'
import { check, isUuid, sendError } from '@/lib/journeys/server'

/**
 * GET  /api/v1/journeys/:id/enrolments?status=&limit=     recent enrolments
 * POST /api/v1/journeys/:id/enrolments { phone? | contact_id?, data? }   enrol one contact now
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await v1JourneysAuth(req, res, 'journeys', '/api/v1/journeys/enrolments')
  if (!ctx) return
  const id = String(req.query.id || '')
  if (!isUuid(id)) return res.status(404).json({ error: 'Journey not found', code: 'not_found' })
  try {
    const j = check(await ctx.db.from('journeys').select('id, user_id, name, status, published_version, trigger_type, trigger_config, trigger_cursor, settings').eq('id', id).eq('user_id', ctx.userId).maybeSingle()) as JourneyRow | null
    if (!j) return res.status(404).json({ error: 'Journey not found', code: 'not_found' })
    if (req.method === 'GET') {
      const limit = Math.max(1, Math.min(200, parseInt(String(req.query.limit || '50'), 10) || 50))
      let q = ctx.db.from('journey_enrolments').select('id, version, contact_id, phone, status, current_node, wait_until, entered_at, finished_at').eq('journey_id', id).eq('user_id', ctx.userId).order('entered_at', { ascending: false }).limit(limit)
      const st = String(req.query.status || '')
      if (['active', 'waiting', 'completed', 'converted', 'exited', 'failed', 'cancelled'].includes(st)) q = q.eq('status', st)
      return res.status(200).json({ enrolments: check(await q) })
    }
    if (req.method === 'POST') {
      const b = (req.body || {}) as Record<string, unknown>
      const phone = cleanPhone(b.phone)
      const contactId = isUuid(b.contact_id) ? b.contact_id : null
      if (!contactId && phone.length < 8) return res.status(400).json({ error: 'phone or contact_id is required', code: 'invalid_fields', fields: ['phone', 'contact_id'] })
      const c = await loadContact(ctx.db, ctx.userId, { contactId, phone: phone || null })
      if (!c) return res.status(404).json({ error: 'No contact with this phone or id', code: 'contact_not_found' })
      const raw = b.data && typeof b.data === 'object' ? (b.data as Record<string, unknown>) : {}
      const vars = Object.fromEntries(Object.entries(raw).slice(0, 30).filter(([k, v]) => /^[A-Za-z0-9_]{1,40}$/.test(k) && ['string', 'number', 'boolean'].includes(typeof v)).map(([k, v]) => [k, typeof v === 'string' ? v.slice(0, 500) : v]))
      const r = await enrolContact(ctx.db, j, c, { source: 'api', vars })
      if (!r.ok) return res.status(409).json({ error: 'The contact could not be enrolled', code: `enrol_${r.reason}` })
      return res.status(201).json({ enrolment_id: r.id, status: r.status, contact_id: c.id })
    }
    res.setHeader('Allow', 'GET, POST')
    return res.status(405).json({ error: 'Method not allowed' })
  } catch (e) { return sendError(res, e) }
}
