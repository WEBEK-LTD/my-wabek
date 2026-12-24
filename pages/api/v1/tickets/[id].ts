// GET   /api/v1/tickets/:id — one ticket with its public timeline (comments and status changes; no internal notes)
// PATCH /api/v1/tickets/:id — { status?, priority?, comment?, send_to_customer? }
//       with send_to_customer the answer says whether the comment was sent: { data, sent, send_error }
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { dbFail, isUuid, str } from '@/lib/crm-support/server'
import { jsonBody, requireCrmApi } from '@/lib/crm-support/v1'
import { commentTicket, parsePriority, parseStatus, updateTicket } from '@/lib/crm-support/tickets'
import { publicTicket } from '@/lib/crm-support/ticket-api'
import { apiOutOfScope } from '@/lib/governance/scope'

const SELECT = '*, contact:contacts(id, name, phone), category:helpdesk_categories(id, name)'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const caller = await requireCrmApi(req, res, 'allow_helpdesk')
  if (!caller) return
  const { ownerId, actorId } = caller
  const db = supabaseAdmin()
  const raw = String(req.query.id || '')
  // Accept the uuid or the ticket number.
  const byNumber = /^\d{1,9}$/.test(raw)
  if (!byNumber && !isUuid(raw)) return res.status(400).json({ error: 'Invalid id' })
  const load = () => (byNumber ? db.from('helpdesk_tickets').select(SELECT).eq('user_id', ownerId).eq('number', Number(raw)) : db.from('helpdesk_tickets').select(SELECT).eq('user_id', ownerId).eq('id', raw)).maybeSingle()
  const { data: ticket, error } = await load()
  if (error) return dbFail(res, 'v1.tickets.get', error)
  if (!ticket || await apiOutOfScope(caller.auth, 'ticket', ticket.id)) return res.status(404).json({ error: 'Ticket not found', code: 'not_found' })

  if (req.method === 'GET') {
    const { data: events } = await db.from('helpdesk_ticket_events').select('type, body, data, created_at').eq('ticket_id', ticket.id).neq('type', 'note').order('created_at')
    return res.status(200).json({ data: { ...publicTicket(ticket), events: (events || []).map(e => ({ type: e.type, body: e.body, data: e.data, created_at: e.created_at })) } })
  }

  if (req.method === 'PATCH') {
    const b = jsonBody(req)
    if (b.status !== undefined && !parseStatus(b.status)) return res.status(400).json({ error: 'Invalid status' })
    if (b.priority !== undefined && !parsePriority(b.priority)) return res.status(400).json({ error: 'Invalid priority' })
    const comment = str(b.comment, 4000)
    let delivery: { sent: boolean; send_error: string | null } | null = null
    if (comment) {
      const c = await commentTicket(ownerId, actorId, ticket.id, comment, { sendToCustomer: b.send_to_customer === true, viaApi: true })
      if (!c.ok) return res.status(c.status).json({ error: c.error })
      if (b.send_to_customer === true) delivery = { sent: c.sent, send_error: c.sent ? null : c.code || c.error || 'no_contact' }
    }
    if (b.status !== undefined || b.priority !== undefined) {
      const r = await updateTicket(ownerId, actorId, ticket.id, { status: parseStatus(b.status), priority: parsePriority(b.priority), via_api: true })
      if (!r.ok) return r.dbError ? dbFail(res, 'v1.tickets.update', r.dbError) : res.status(r.status).json({ error: r.error })
    }
    const { data } = await load()
    return res.status(200).json({ data: publicTicket(data || ticket), ...delivery })
  }

  return res.status(405).json({ error: 'Method not allowed' })
}
