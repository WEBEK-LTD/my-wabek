// GET /api/crm/tickets/settings — business hours, SLA per priority, escalation, customer status messages, categories
// PUT /api/crm/tickets/settings — same shape
//   People who left or are suspended are not shown, and dropped when posted.
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { accountPeople, dbFail, getHelpdeskSettings, requireCrm, saveHelpdeskSettings } from '@/lib/crm-support/server'
import { loadSlaTargets } from '@/lib/crm-support/tickets'
import { TICKET_PRIORITIES, TICKET_STATUSES, isPriority, parseBusinessHours, parseMinutes } from '@/lib/crm-support/sla'
import { activePeople } from '@/lib/team-people'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const caller = await requireCrm(req, res, 'allow_helpdesk')
  if (!caller) return
  const { ownerId } = caller
  const db = supabaseAdmin()
  let active: Set<string>
  try { active = await activePeople(db, ownerId) } catch (e) { return dbFail(res, 'tickets.settings', e as Error) }
  const person = (id: unknown) => (typeof id === 'string' && active.has(id) ? id : null)

  if (req.method === 'GET') {
    const [settings, sla, people, cats] = await Promise.all([
      getHelpdeskSettings(ownerId), loadSlaTargets(ownerId, db), accountPeople(ownerId),
      db.from('helpdesk_categories').select('id, name, color, sort_order').eq('user_id', ownerId).order('sort_order'),
    ])
    if (cats.error) return dbFail(res, 'tickets.settings', cats.error)
    return res.status(200).json({
      business_hours: settings.business_hours,
      notify_customer: settings.notify_customer,
      status_messages: settings.status_messages,
      escalate_to: person(settings.escalate_to),
      sla: TICKET_PRIORITIES.map(p => ({ ...sla[p], escalate_to: person(sla[p].escalate_to) })),
      people,
      categories: cats.data || [],
    })
  }

  if (req.method === 'PUT') {
    const b = (req.body || {}) as Record<string, unknown>
    const patch: Record<string, unknown> = {}
    if (b.business_hours !== undefined) {
      const h = parseBusinessHours(b.business_hours)
      if (!h) return res.status(400).json({ error: 'Invalid business hours' })
      patch.business_hours = h
    }
    if (typeof b.notify_customer === 'boolean') patch.notify_customer = b.notify_customer
    if (b.status_messages && typeof b.status_messages === 'object') {
      const src = b.status_messages as Record<string, unknown>
      const out: Record<string, string> = {}
      for (const s of TICKET_STATUSES) if (typeof src[s] === 'string' && (src[s] as string).trim()) out[s] = (src[s] as string).trim().slice(0, 1000)
      patch.status_messages = out
    }
    if (b.escalate_to !== undefined) patch.escalate_to = person(b.escalate_to)
    if (Object.keys(patch).length) {
      const { error } = await saveHelpdeskSettings(ownerId, patch)
      if (error) return dbFail(res, 'tickets.settings.save', error)
    }
    if (Array.isArray(b.sla)) {
      const rows = []
      for (const r of b.sla as Record<string, unknown>[]) {
        if (!r || !isPriority(r.priority)) return res.status(400).json({ error: 'Invalid SLA priority' })
        rows.push({
          user_id: ownerId, priority: r.priority,
          first_response_minutes: parseMinutes(r.first_response_minutes),
          resolution_minutes: parseMinutes(r.resolution_minutes),
          business_hours: r.business_hours !== false,
          escalate_to: person(r.escalate_to), updated_at: new Date().toISOString(),
        })
      }
      if (rows.length) {
        const { error } = await db.from('helpdesk_sla_policies').upsert(rows, { onConflict: 'user_id,priority' })
        if (error) return dbFail(res, 'tickets.sla.save', error)
      }
    }
    return res.status(200).json({ ok: true })
  }

  return res.status(405).json({ error: 'Method not allowed' })
}
