import type { NextApiRequest, NextApiResponse } from 'next'
import { flowsV1Auth } from '@/lib/wa-flows/api-v1'
import { getFlow, sendFlow } from '@/lib/wa-flows/server'
import { sendFlowError } from '@/lib/wa-flows/api'
import { isUuid } from '@/lib/wa-flows/types'
import { apiSendContext, withApiSendLog } from '@/lib/message-logs/record'

// POST /api/v1/whatsapp-flows/{id}/send — { phone } or { contact_id }. Inside the 24-hour window only.
async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await flowsV1Auth(req, res)
  if (!ctx) return
  // Message logs: failed requests are recorded with this key (withApiSendLog below).
  const logCtx = apiSendContext(req)
  logCtx.userId = ctx.userId
  logCtx.apiKeyId = ctx.apiKeyId
  logCtx.content = '[WhatsApp Flow]'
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

// Message logs (Dashboard → Logs): failed sends of an authenticated caller.
export default withApiSendLog('/api/v1/whatsapp-flows/send', handler, req => req.method === 'POST')
