import type { NextApiRequest, NextApiResponse } from 'next'
import { getFlow, sendFlow } from '@/lib/wa-flows/server'
import { requireFlows, sendFlowError } from '@/lib/wa-flows/api'
import { isUuid } from '@/lib/wa-flows/types'

// POST /api/wa-flows/{id}/send — { contact_id } or { phone }. Inside the 24-hour window only.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireFlows(req, res, { write: true })
  if (!ctx) return
  const id = String(req.query.id || '')
  if (!isUuid(id)) return res.status(404).json({ error: 'Flow not found', code: 'not_found' })
  const b = (req.body || {}) as Record<string, unknown>
  if (!isUuid(b.contact_id) && typeof b.phone !== 'string') return res.status(400).json({ error: 'Choose a contact or enter a number', code: 'invalid_fields', fields: ['contact_id', 'phone'] })
  try {
    const flow = await getFlow(ctx.db, ctx.ownerId, id)
    const r = await sendFlow(ctx.db, { flow, contactId: isUuid(b.contact_id) ? b.contact_id : null, phone: typeof b.phone === 'string' ? b.phone : null, sentBy: ctx.actorId, source: 'dashboard' })
    if (!r.ok) return res.status(r.status).json({ error: r.error, code: r.code })
    return res.status(201).json({ send: r.send })
  } catch (e) {
    return sendFlowError(res, e)
  }
}
