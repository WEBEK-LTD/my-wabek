import type { NextApiRequest, NextApiResponse } from 'next'
import { requirePortalSession, sendError, logActivity } from '@/lib/portal/server'
import { createTicket } from '@/lib/crm-support/tickets'
import { hitRateLimit } from '@/lib/middleware'

/** POST /api/public/portal/:slug/tickets { subject, description } — the customer opens a support ticket. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ error: 'Method not allowed' }) }
  const ctx = await requirePortalSession(req, res)
  if (!ctx) return
  if (!ctx.portal.sections.tickets || !ctx.portal.settings.allow_ticket_create) return res.status(403).json({ error: 'Not available', code: 'section_off' })
  const b = (req.body || {}) as Record<string, unknown>
  const subject = String(b.subject ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 200)
  const description = String(b.description ?? '').trim().slice(0, 5000)
  if (!subject) return res.status(400).json({ error: 'Subject required', code: 'invalid', field: 'subject' })
  if (!(await hitRateLimit(`portal-ticket:${ctx.scope.userId}:${ctx.scope.contactId}`, 5, 3600))) return res.status(429).json({ error: 'Too many requests', code: 'rate_limited' })
  try {
    const r = await createTicket(ctx.scope.userId, null, { subject, description: description || null, contact_id: ctx.scope.contactId, source: 'api', tags: ['portal'] })
    if (!r.ok) return res.status(r.status).json({ error: r.error, code: r.code || 'failed' })
    await logActivity(ctx.db, ctx.scope.userId, ctx.scope.contactId, 'ticket_created', { ticket_id: r.ticket.id, number: r.ticket.number })
    return res.status(201).json({ ticket: { id: r.ticket.id, number: r.ticket.number, subject: r.ticket.subject, status: r.ticket.status, created_at: r.ticket.created_at } })
  } catch (e) {
    return sendError(res, e)
  }
}
