import type { NextApiRequest, NextApiResponse } from 'next'
import { flowsV1Auth } from '@/lib/wa-flows/api-v1'
import { getFlow, sendFlow } from '@/lib/wa-flows/server'
import { sendFlowError } from '@/lib/wa-flows/api'
import { isUuid } from '@/lib/wa-flows/types'

// POST /api/v1/whatsapp-flows/{id}/send — { phone } or { contact_id }. Inside the 24-hour window only.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await flowsV1Auth(req, res)
  if (!ctx) return
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const id = String(req.query.id || '')
  if (!isUuid(id)) return res.status(404).json({ error: 'Flow not found', code: 'not_found' })
  const b = (req.body || {}) as Record<string, unknown>
  if (!isUuid(b.contact_id) && typeof b.phone !== 'string') return res.status(400).json({ error: 'phone or contact_id is required', code: 'invalid_fields', fields: ['phone', 'contact_id'] })
  try {
    const flow = await getFlow(ctx.db, ctx.userId, id)
    const r = await sendFlow(ctx.db, { flow, contactId: isUuid(b.contact_id) ? b.contact_id : null, phone: typeof b.phone === 'string' ? b.phone : null, sentBy: ctx.actorId, source: 'api' })
    if (!r.ok) return res.status(r.status).json({ error: r.error, code: r.code })
    return res.status(201).json({ send: r.send })
  } catch (e) {
    return sendFlowError(res, e)
  }
}
