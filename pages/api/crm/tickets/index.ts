// GET  /api/crm/tickets — list (filters, search, paging) + counts per status, people and categories
//      `counts=0`: the list alone (further pages, the board's columns)
// POST /api/crm/tickets — create a ticket (optionally from a conversation)
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { accountPeople, dbFail, isUuid, requireCrm, str } from '@/lib/crm-support/server'
import { TICKET_SELECT, createTicket, parsePriority, parseStatus } from '@/lib/crm-support/tickets'
import { TICKET_STATUSES } from '@/lib/crm-support/sla'
import { applyAccess, branchContact, recordAccess } from '@/lib/governance/scope'
import { escapeFilterValue } from '@/lib/security'
import { toLatinDigits } from '@/lib/bot-text'

const parseTags = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').map(x => x.trim().slice(0, 40)).filter(Boolean).slice(0, 20) : undefined)

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const caller = await requireCrm(req, res, 'allow_helpdesk')
  if (!caller) return
  const { ownerId, actorId } = caller
  const db = supabaseAdmin()
  const access = await recordAccess(caller.user)

  if (req.method === 'GET') {
    const q = req.query
    const limit = Math.min(Math.max(parseInt(String(q.limit || '50'), 10) || 50, 1), 200)
    const offset = Math.max(parseInt(String(q.offset || '0'), 10) || 0, 0)
    // Members assigned to branches (#98) see tickets of customers in those branches.
    let query = applyAccess(db.from('helpdesk_tickets').select(branchContact(TICKET_SELECT, access), { count: 'exact' }).eq('user_id', ownerId), access, 'ticket', 'contact')
    const status = String(q.status || '')
    if (status === 'active') query = query.not('status', 'in', '(resolved,closed)')
    else if (parseStatus(status)) query = query.eq('status', status)
    if (parsePriority(q.priority)) query = query.eq('priority', q.priority as string)
    if (q.assignee === 'me') query = query.eq('assignee_id', actorId)
    else if (q.assignee === 'unassigned') query = query.is('assignee_id', null)
    else if (isUuid(q.assignee)) query = query.eq('assignee_id', q.assignee)
    if (isUuid(q.category)) query = query.eq('category_id', q.category)
    if (isUuid(q.contact_id)) query = query.eq('contact_id', q.contact_id)
    if (isUuid(q.conversation_id)) query = query.eq('conversation_id', q.conversation_id)
    if (q.breached === '1') query = query.eq('sla_breached', true)
    const search = str(q.q, 100)
    if (search) {
      // Digits: the ticket's number, or a number in its subject ("Order #4821"). The column holds 32 bits.
      const typed = toLatinDigits(search)
      const n = /^#?\d+$/.test(typed) ? Number(typed.replace('#', '')) : null
      const safe = escapeFilterValue(n === null ? search : String(typed.replace('#', ''))).trim().replace(/\s+/g, '%')
      if (n !== null && n <= 2147483647) query = query.or(`number.eq.${n},subject.ilike.%${safe}%`)
      else query = query.ilike('subject', `%${safe}%`)
    }
    const sort = q.sort === 'due' ? 'resolution_due_at' : q.sort === 'created' ? 'created_at' : 'updated_at'
    query = query.order(sort, { ascending: sort === 'resolution_due_at', nullsFirst: false }).order('id').range(offset, offset + limit - 1)
    const { data, error, count } = await query
    if (error) return dbFail(res, 'tickets.list', error)

    if (q.counts === '0') return res.status(200).json({ tickets: data || [], total: count || 0 })

    // Counted by the database: an account can have more tickets than one answer carries.
    const countOf = () => applyAccess(db.from('helpdesk_tickets').select(branchContact('id', access), { count: 'exact', head: true }).eq('user_id', ownerId), access, 'ticket')
    const [perStatus, late, people, { data: categories }] = await Promise.all([
      Promise.all(TICKET_STATUSES.map(s => countOf().eq('status', s))),
      countOf().eq('sla_breached', true).not('status', 'in', '(resolved,closed)'),
      accountPeople(ownerId),
      db.from('helpdesk_categories').select('id, name, color').eq('user_id', ownerId).order('sort_order'),
    ])
    const cErr = [...perStatus, late].find(r => r.error)?.error
    if (cErr) return dbFail(res, 'tickets.counts', cErr)
    const counts: Record<string, number> = Object.fromEntries(TICKET_STATUSES.map((s, i) => [s, perStatus[i].count || 0]))
    const breached = late.count || 0
    return res.status(200).json({ tickets: data || [], total: count || 0, counts, breached, people, categories: categories || [], me: actorId })
  }

  if (req.method === 'POST') {
    const b = (req.body || {}) as Record<string, unknown>
    const subject = str(b.subject, 200)
    if (!subject) return res.status(400).json({ error: 'subject is required', code: 'invalid_subject' })
    for (const k of ['contact_id', 'conversation_id', 'instance_id', 'category_id', 'assignee_id']) {
      if (b[k] !== undefined && b[k] !== null && b[k] !== '' && !isUuid(b[k])) return res.status(400).json({ error: `Invalid ${k}` })
    }
    const opt = (k: string) => (isUuid(b[k]) ? (b[k] as string) : null)
    const r = await createTicket(ownerId, actorId, {
      subject,
      description: str(b.description, 10000),
      priority: parsePriority(b.priority) || 'normal',
      category_id: opt('category_id'),
      contact_id: opt('contact_id'),
      conversation_id: opt('conversation_id'),
      instance_id: opt('instance_id'),
      assignee_id: opt('assignee_id'),
      source: b.source === 'conversation' ? 'conversation' : b.source === 'mobile' ? 'mobile' : 'dashboard',
      tags: parseTags(b.tags),
      notify_customer: b.notify_customer === true,
    }, access)
    if (!r.ok) return r.dbError ? dbFail(res, 'tickets.create', r.dbError) : res.status(r.status).json({ error: r.error, code: r.code })
    return res.status(201).json({ ticket: r.ticket })
  }

  return res.status(405).json({ error: 'Method not allowed' })
}
