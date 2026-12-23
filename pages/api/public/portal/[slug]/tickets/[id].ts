import type { NextApiRequest, NextApiResponse } from 'next'
import { requirePortalSession, sendError, logActivity } from '@/lib/portal/server'
import { loadTicketThread } from '@/lib/portal/data'
import { hitRateLimit } from '@/lib/middleware'
import { sendMobilePush } from '@/lib/mobile-push'
import { notifyTicketCustomerReply } from '@/lib/crm-support/reply-notify'
import { recordVisible } from '@/lib/governance/scope'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * GET  /api/public/portal/:slug/tickets/:id — one of MY tickets with its public replies (internal notes never)
 * POST /api/public/portal/:slug/tickets/:id { body } — reply; a solved/waiting ticket goes back to open
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!['GET', 'POST'].includes(String(req.method))) { res.setHeader('Allow', 'GET, POST'); return res.status(405).json({ error: 'Method not allowed' }) }
  const ctx = await requirePortalSession(req, res)
  if (!ctx) return
  if (!ctx.portal.sections.tickets) return res.status(404).json({ error: 'Not found' })
  const id = String(req.query.id || '')
  if (!UUID_RE.test(id)) return res.status(404).json({ error: 'Not found' })
  try {
    const thread = await loadTicketThread(ctx.db, ctx.scope, id)
    if (!thread) return res.status(404).json({ error: 'Not found' })
    if (req.method === 'GET') return res.status(200).json(thread)
    if (thread.ticket.status === 'closed') return res.status(400).json({ error: 'This ticket is closed', code: 'closed' })
    const body = String((req.body || {}).body ?? '').trim().slice(0, 5000)
    if (!body) return res.status(400).json({ error: 'Message required', code: 'invalid' })
    if (!(await hitRateLimit(`portal-reply:${ctx.scope.userId}:${ctx.scope.contactId}`, 20, 3600))) return res.status(429).json({ error: 'Too many requests', code: 'rate_limited' })
    const now = new Date().toISOString()
    const { error } = await ctx.db.from('helpdesk_ticket_events').insert({
      ticket_id: id, user_id: ctx.scope.userId, actor_id: null, type: 'comment', body, data: { from: 'customer', via: 'portal', contact_id: ctx.scope.contactId },
    })
    if (error) throw error
    const patch: Record<string, unknown> = { updated_at: now }
    if (['pending', 'on_hold', 'resolved'].includes(thread.ticket.status)) patch.status = 'open'
    await ctx.db.from('helpdesk_tickets').update(patch).eq('user_id', ctx.scope.userId).eq('contact_id', ctx.scope.contactId).eq('id', id)
    if (patch.status) {
      await ctx.db.from('helpdesk_ticket_events').insert({ ticket_id: id, user_id: ctx.scope.userId, actor_id: null, type: 'status', data: { from: thread.ticket.status, to: 'open', via: 'portal' } })
    }
    await logActivity(ctx.db, ctx.scope.userId, ctx.scope.contactId, 'ticket_reply', { ticket_id: id })
    // The team's phones (owner + members of the support desk who may see it): opens the ticket in the app.
    await sendMobilePush(ctx.scope.userId, 'portal_ticket_reply', { number: String(thread.ticket.number ?? ''), preview: body.slice(0, 160) }, { ticket_id: id }, { about: access => recordVisible(access, 'ticket', id) })
    // The owner and the assignee hear about it (bell + email; crm/gaps).
    const { data: tRow } = await ctx.db.from('helpdesk_tickets').select('assignee_id').eq('user_id', ctx.scope.userId).eq('id', id).maybeSingle()
    await notifyTicketCustomerReply({
      ownerId: ctx.scope.userId, contactId: ctx.scope.contactId, body,
      ticket: { id, number: thread.ticket.number ?? '', subject: thread.ticket.subject, assignee_id: (tRow?.assignee_id as string | null) || null },
    })
    return res.status(201).json(await loadTicketThread(ctx.db, ctx.scope, id))
  } catch (e) {
    return sendError(res, e)
  }
}
