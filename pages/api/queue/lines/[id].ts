import type { NextApiRequest, NextApiResponse } from 'next'
import { ensureSettings, check, isUuid, requireScheduling, sendError, str } from '@/lib/appointments/server'
import { callNext, lineSummary, lineUrl, setTicketStatus, takeTicket, todaysTickets, ticketUrl, type LineRow, type TicketRow } from '@/lib/appointments/queue'
import { ticketLabel } from '@/lib/appointments/core'
import { typedPhone } from '@/lib/country-code'

const STATUSES: TicketRow['status'][] = ['waiting', 'called', 'done', 'skipped', 'cancelled']
const intIn = (v: unknown, min: number, max: number) => { const n = parseInt(String(v ?? ''), 10); return Number.isInteger(n) && n >= min && n <= max ? n : null }

/**
 * GET    /api/queue/lines/:id      line + today's tickets + summary (staff screen)
 * PUT    /api/queue/lines/:id      { name, prefix, avg_service_min, notify_ahead, welcome_text, is_open }
 * POST   /api/queue/lines/:id      { action: 'call_next' } | { action: 'add', name?, phone? } | { action: 'ticket', ticket_id, status }
 * DELETE /api/queue/lines/:id
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireScheduling(req, res, 'queue')
  if (!ctx) return
  const { db, userId, user } = ctx
  const id = String(req.query.id || '')
  if (!isUuid(id)) return res.status(404).json({ error: 'Not found' })
  try {
    const line = check(await db.from('queue_lines').select('*').eq('id', id).eq('user_id', userId).maybeSingle()) as LineRow | null
    if (!line) return res.status(404).json({ error: 'Not found' })
    const settings = await ensureSettings(db, userId)
    const view = async (l: LineRow) => {
      const tickets = await todaysTickets(db, l, settings.timezone)
      return {
        line: { ...l, url: lineUrl(l) },
        tickets: tickets.map(t => ({ ...t, label: ticketLabel(l.prefix, t.number), url: ticketUrl(t) })),
        summary: lineSummary(l, tickets),
      }
    }
    if (req.method === 'GET') return res.status(200).json(await view(line))
    if (req.method === 'PUT') {
      const b = (req.body || {}) as Record<string, unknown>
      const patch: Record<string, unknown> = { updated_at: new Date().toISOString() }
      if ('name' in b) { const n = str(b.name, 80); if (!n) return res.status(400).json({ error: 'Name is required', code: 'invalid_fields', fields: ['name'] }); patch.name = n }
      if ('prefix' in b) patch.prefix = str(b.prefix, 3).toUpperCase().replace(/[^A-Z0-9]/g, '')
      if ('avg_service_min' in b) { const n = intIn(b.avg_service_min, 1, 240); if (n === null) return res.status(400).json({ error: 'Invalid value', code: 'invalid_fields', fields: ['avg_service_min'] }); patch.avg_service_min = n }
      if ('notify_ahead' in b) { const n = intIn(b.notify_ahead, 0, 50); if (n === null) return res.status(400).json({ error: 'Invalid value', code: 'invalid_fields', fields: ['notify_ahead'] }); patch.notify_ahead = n }
      if ('welcome_text' in b) patch.welcome_text = str(b.welcome_text, 500) || null
      if (typeof b.is_open === 'boolean') patch.is_open = b.is_open
      const row = check(await db.from('queue_lines').update(patch).eq('id', id).eq('user_id', userId).select('*').single()) as LineRow
      return res.status(200).json(await view(row))
    }
    if (req.method === 'POST') {
      const b = (req.body || {}) as Record<string, unknown>
      const by = user.actualUserId || user.userId
      if (b.action === 'call_next') {
        const called = await callNext(db, line, settings.timezone, by)
        return res.status(200).json({ ...(await view(line)), called: called ? { ...called, label: ticketLabel(line.prefix, called.number) } : null })
      }
      if (b.action === 'add') {
        const raw = str(b.phone, 30)
        const phone = raw ? await typedPhone(db, userId, raw) : null
        if (raw && !phone) return res.status(400).json({ error: 'Invalid phone', code: 'invalid_fields', fields: ['phone'] })
        const t = await takeTicket(db, line, { name: str(b.name, 120) || null, phone })
        return res.status(200).json({ ...(await view(line)), added: { label: ticketLabel(line.prefix, t.number), existing: !!t.existing, sent: phone ? !!t.message_sent_at : null } })
      }
      if (b.action === 'ticket') {
        if (!isUuid(b.ticket_id) || !STATUSES.includes(b.status as TicketRow['status'])) return res.status(400).json({ error: 'Invalid ticket', code: 'invalid_fields' })
        const t = await setTicketStatus(db, line, settings.timezone, b.ticket_id, b.status as TicketRow['status'], by)
        if (!t) return res.status(404).json({ error: 'Not found' })
        return res.status(200).json(await view(line))
      }
      return res.status(400).json({ error: 'Unknown action' })
    }
    if (req.method === 'DELETE') {
      check(await db.from('queue_lines').delete().eq('id', id).eq('user_id', userId).select('id'))
      return res.status(200).json({ deleted: true })
    }
    return res.status(405).json({ error: 'Method not allowed' })
  } catch (e) {
    return sendError(res, e)
  }
}
