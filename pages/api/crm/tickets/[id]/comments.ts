// POST /api/crm/tickets/:id/comments — { body, internal?, send_to_customer? }
import type { NextApiRequest, NextApiResponse } from 'next'
import { isUuid, requireCrm, str } from '@/lib/crm-support/server'
import { commentTicket } from '@/lib/crm-support/tickets'
import { outOfScope } from '@/lib/governance/scope'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const caller = await requireCrm(req, res, 'allow_helpdesk')
  if (!caller) return
  const id = req.query.id
  if (!isUuid(id)) return res.status(400).json({ error: 'Invalid id' })
  if (await outOfScope(caller.user, 'ticket', id)) return res.status(404).json({ error: 'Ticket not found', code: 'not_found' })
  const b = (req.body || {}) as Record<string, unknown>
  const body = str(b.body, 4000)
  if (!body) return res.status(400).json({ error: 'body is required' })
  const r = await commentTicket(caller.ownerId, caller.actorId, id, body, { internal: b.internal === true, sendToCustomer: b.send_to_customer === true })
  if (!r.ok) return res.status(r.status).json({ error: r.error })
  return res.status(201).json({ ok: true, sent: r.sent, send_error: r.error || null })
}
