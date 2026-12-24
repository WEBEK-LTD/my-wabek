// GET    /api/crm/tickets/:id — ticket + timeline
// PATCH  /api/crm/tickets/:id — status, priority, assignee, category, subject…
// DELETE /api/crm/tickets/:id
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { accountPeople, dbFail, isUuid, requireCrm, str } from '@/lib/crm-support/server'
import { TICKET_SELECT, parsePriority, parseStatus, updateTicket, type UpdateTicketInput } from '@/lib/crm-support/tickets'
import { outOfScope } from '@/lib/governance/scope'
import { auditChange, deleteFailed, governDelete, snapshotRecord } from '@/lib/governance/audit'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const caller = await requireCrm(req, res, 'allow_helpdesk')
  if (!caller) return
  const { ownerId, actorId } = caller
  const id = req.query.id
  if (!isUuid(id)) return res.status(400).json({ error: 'Invalid id' })
  if (await outOfScope(caller.user, 'ticket', id)) return res.status(404).json({ error: 'Ticket not found', code: 'not_found' })
  const db = supabaseAdmin()

  if (req.method === 'GET') {
    const { data: ticket, error } = await db.from('helpdesk_tickets').select(TICKET_SELECT).eq('id', id).eq('user_id', ownerId).maybeSingle()
    if (error) return dbFail(res, 'tickets.get', error)
    if (!ticket) return res.status(404).json({ error: 'Ticket not found' })
    const [{ data: events }, people, { data: categories }, { data: surveys }] = await Promise.all([
      db.from('helpdesk_ticket_events').select('id, type, body, data, actor_id, created_at').eq('ticket_id', id).order('created_at', { ascending: true }).limit(500),
      accountPeople(ownerId),
      db.from('helpdesk_categories').select('id, name, color').eq('user_id', ownerId).order('sort_order'),
      db.from('helpdesk_surveys').select('id, kind, status, score, comment, sent_at, answered_at').eq('ticket_id', id).order('sent_at', { ascending: false }).limit(5),
    ])
    return res.status(200).json({ ticket, events: events || [], people, categories: categories || [], surveys: surveys || [], me: actorId })
  }

  if (req.method === 'PATCH') {
    const b = (req.body || {}) as Record<string, unknown>
    const input: UpdateTicketInput = {}
    if (b.subject !== undefined) { const s = str(b.subject, 200); if (!s) return res.status(400).json({ error: 'Invalid subject' }); input.subject = s }
    if (b.description !== undefined) input.description = str(b.description, 10000)
    if (b.status !== undefined) { const s = parseStatus(b.status); if (!s) return res.status(400).json({ error: 'Invalid status' }); input.status = s }
    if (b.priority !== undefined) { const p = parsePriority(b.priority); if (!p) return res.status(400).json({ error: 'Invalid priority' }); input.priority = p }
    for (const k of ['category_id', 'assignee_id'] as const) {
      if (b[k] === undefined) continue
      if (b[k] === null || b[k] === '') input[k] = null
      else if (isUuid(b[k])) input[k] = b[k] as string
      else return res.status(400).json({ error: `Invalid ${k}` })
    }
    if (Array.isArray(b.tags)) input.tags = b.tags.filter((x): x is string => typeof x === 'string').map(x => x.trim().slice(0, 40)).filter(Boolean)
    if (typeof b.notify_customer === 'boolean') input.notify_customer = b.notify_customer
    const before = await snapshotRecord(ownerId, 'ticket', id)
    const r = await updateTicket(ownerId, actorId, id, input)
    if (!r.ok) return r.dbError ? dbFail(res, 'tickets.update', r.dbError) : res.status(r.status).json({ error: r.error, code: r.code })
    await auditChange(req, caller.user, 'ticket', id, before, r.ticket as unknown as Record<string, unknown>)
    return res.status(200).json({ ticket: r.ticket })
  }

  if (req.method === 'DELETE') {
    if (!(await governDelete(req, caller.user, 'ticket', id))) return deleteFailed(res) // recycle bin + audit (governance)
    const { data, error } = await db.from('helpdesk_tickets').delete().eq('id', id).eq('user_id', ownerId).select('id')
    if (error) return dbFail(res, 'tickets.delete', error)
    if (!data?.length) return res.status(404).json({ error: 'Ticket not found' })
    return res.status(200).json({ ok: true })
  }

  return res.status(405).json({ error: 'Method not allowed' })
}
