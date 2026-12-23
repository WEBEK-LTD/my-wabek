// GET  /api/v1/tickets — list tickets (status, priority, phone, contact_id, limit, offset)
// POST /api/v1/tickets — create a ticket { subject, description?, priority?, phone? | contact_id?, category?, notify_customer?, tags? }
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { dbFail, isUuid, str } from '@/lib/crm-support/server'
import { jsonBody, requireCrmApi } from '@/lib/crm-support/v1'
import { createTicket, parsePriority, parseStatus } from '@/lib/crm-support/tickets'
import { publicTicket } from '@/lib/crm-support/ticket-api'
import { apiRecordAccess, applyAccess, branchContact, recordVisible } from '@/lib/governance/scope'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const caller = await requireCrmApi(req, res, 'allow_helpdesk')
  if (!caller) return
  const { ownerId } = caller
  const db = supabaseAdmin()
  const access = await apiRecordAccess(caller.auth)

  if (req.method === 'GET') {
    const q = req.query
    const limit = Math.min(Math.max(parseInt(String(q.limit || '50'), 10) || 50, 1), 100)
    const offset = Math.max(parseInt(String(q.offset || '0'), 10) || 0, 0)
    let query = applyAccess(db.from('helpdesk_tickets').select(branchContact('*, contact:contacts(id, name, phone), category:helpdesk_categories(id, name)', access), { count: 'exact' }).eq('user_id', ownerId), access, 'ticket', 'contact')
    if (parseStatus(q.status)) query = query.eq('status', q.status as string)
    if (parsePriority(q.priority)) query = query.eq('priority', q.priority as string)
    if (isUuid(q.contact_id)) query = query.eq('contact_id', q.contact_id)
    if (typeof q.phone === 'string' && q.phone.replace(/\D/g, '').length >= 6) {
      const { data: c } = await db.from('contacts').select('id').eq('user_id', ownerId).eq('phone', q.phone.replace(/\D/g, '')).maybeSingle()
      if (!c) return res.status(200).json({ data: [], total: 0 })
      query = query.eq('contact_id', c.id)
    }
    const { data, error, count } = await query.order('created_at', { ascending: false }).range(offset, offset + limit - 1)
    if (error) return dbFail(res, 'v1.tickets.list', error)
    return res.status(200).json({ data: (data || []).map(publicTicket), total: count || 0, limit, offset })
  }

  if (req.method === 'POST') {
    const b = jsonBody(req)
    const subject = str(b.subject, 200)
    if (!subject) return res.status(400).json({ error: 'subject is required', code: 'invalid_subject' })
    let contactId: string | null = isUuid(b.contact_id) ? b.contact_id : null
    const phone = typeof b.phone === 'string' || typeof b.phone === 'number' ? String(b.phone).replace(/\D/g, '') : ''
    if (!contactId && phone) {
      if (phone.length < 6 || phone.length > 15) return res.status(400).json({ error: 'Invalid phone', code: 'invalid_phone' })
      const { data: c } = await db.from('contacts').select('id').eq('user_id', ownerId).eq('phone', phone).maybeSingle()
      if (!c || !(await recordVisible(access, 'contact', c.id))) return res.status(404).json({ error: 'No contact with this phone. Create the contact first.', code: 'contact_not_found' })
      contactId = c.id
    }
    let categoryId: string | null = null
    if (typeof b.category === 'string' && b.category.trim()) {
      const { data: cat } = await db.from('helpdesk_categories').select('id').eq('user_id', ownerId).ilike('name', b.category.trim()).maybeSingle()
      categoryId = cat?.id || null
    }
    const r = await createTicket(ownerId, caller.actorId, {
      subject, description: str(b.description, 10000), priority: parsePriority(b.priority) || 'normal',
      contact_id: contactId, category_id: categoryId, source: 'api', notify_customer: b.notify_customer === true,
      tags: Array.isArray(b.tags) ? b.tags.filter((x): x is string => typeof x === 'string').slice(0, 20) : [],
    }, access)
    if (!r.ok) return r.dbError ? dbFail(res, 'v1.tickets.create', r.dbError) : res.status(r.status).json({ error: r.error, code: r.code })
    const { data } = await db.from('helpdesk_tickets').select('*, contact:contacts(id, name, phone), category:helpdesk_categories(id, name)').eq('id', r.ticket.id).single()
    return res.status(201).json({ data: publicTicket(data || r.ticket) })
  }

  return res.status(405).json({ error: 'Method not allowed' })
}
