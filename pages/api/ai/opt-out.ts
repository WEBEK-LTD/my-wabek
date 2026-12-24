import { NextApiRequest, NextApiResponse } from 'next'
import { isUuid, requireAi, sendError } from '@/lib/ai-crm/server'
import { readAiPause, setAiPause } from '@/lib/ai-crm/pause'
import { outOfScope } from '@/lib/governance/scope'

/**
 * GET  /api/ai/opt-out?contact_id= → { opted_out, reason, until_resolved } — whether the AI is paused for this customer, and why
 * POST /api/ai/opt-out { contact_id, opted_out } — pause the AI for this customer, or switch it on again (false)
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).end()
  const ctx = await requireAi(req, res, ['contacts', 'inbox'])
  if (!ctx) return
  const id = req.method === 'GET' ? req.query.contact_id : req.body?.contact_id
  if (!isUuid(id)) return res.status(400).json({ error: 'contact_id required' })
  try {
    if (await outOfScope(ctx.user, 'contact', id)) return res.status(404).json({ error: 'Contact not found', code: 'not_found' })
    const pause = await readAiPause(ctx.db, ctx.ownerId, id)
    if (!pause) return res.status(404).json({ error: 'Contact not found', code: 'not_found' })
    if (req.method === 'GET') {
      res.setHeader('Cache-Control', 'no-store')
      return res.status(200).json(pause)
    }
    await setAiPause(ctx.db, ctx.ownerId, id, req.body.opted_out !== false ? 'manual' : null)
    return res.status(200).json({ success: true })
  } catch (e) {
    return sendError(res, e)
  }
}
