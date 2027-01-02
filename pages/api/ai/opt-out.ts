import { NextApiRequest, NextApiResponse } from 'next'
import { isUuid, requireAi, sendError } from '@/lib/ai-crm/server'
import { aiThread, readAiPause, setAiPause } from '@/lib/ai-crm/pause'
import { resumeNow, staffHold } from '@/lib/ai-crm/staff'
import { outOfScope } from '@/lib/governance/scope'

/**
 * GET  /api/ai/opt-out?contact_id=&conversation_id= → { opted_out, reason, until_resolved, staff } — whether the AI is paused for this
 *      customer, and why; `staff` (with conversation_id): the team answers there and the AI waits { wait_minutes }
 * POST /api/ai/opt-out { contact_id, opted_out, conversation_id? } — pause the AI for this customer, or switch it on again (false),
 *      in this conversation also when the team is answering
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).end()
  const ctx = await requireAi(req, res, ['contacts', 'inbox'])
  if (!ctx) return
  const id = req.method === 'GET' ? req.query.contact_id : req.body?.contact_id
  if (!isUuid(id)) return res.status(400).json({ error: 'contact_id required' })
  const conversationId = req.method === 'GET' ? req.query.conversation_id : req.body?.conversation_id
  try {
    if (await outOfScope(ctx.user, 'contact', id)) return res.status(404).json({ error: 'Contact not found', code: 'not_found' })
    const pause = await readAiPause(ctx.db, ctx.ownerId, id)
    if (!pause) return res.status(404).json({ error: 'Contact not found', code: 'not_found' })
    if (req.method === 'GET') {
      res.setHeader('Cache-Control', 'no-store')
      const ai = isUuid(conversationId) && !pause.opted_out ? await aiThread(ctx.db, ctx.ownerId, id, conversationId) : null
      return res.status(200).json({ ...pause, staff: ai && await staffHold(ctx.db, ai.thread) ? { wait_minutes: ai.wait_minutes } : null })
    }
    const off = req.body.opted_out !== false
    await setAiPause(ctx.db, ctx.ownerId, id, off ? 'manual' : null)
    const ai = !off && isUuid(conversationId) ? await aiThread(ctx.db, ctx.ownerId, id, conversationId) : null
    if (ai) await resumeNow(ctx.db, ai.thread, conversationId)
    return res.status(200).json({ success: true })
  } catch (e) {
    return sendError(res, e)
  }
}
