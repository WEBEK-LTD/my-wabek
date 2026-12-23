import type { NextApiRequest, NextApiResponse } from 'next'
import { assertFlowPlace, flowOut, getFlow, loadCustomDefs, publishOnMeta } from '@/lib/wa-flows/server'
import { requireFlows, sendFlowError } from '@/lib/wa-flows/api'
import { isUuid } from '@/lib/wa-flows/types'

// POST /api/wa-flows/{id}/publish — builds the Flow JSON, uploads it to Meta and publishes it.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireFlows(req, res, { write: true })
  if (!ctx) return
  const id = String(req.query.id || '')
  if (!isUuid(id)) return res.status(404).json({ error: 'Flow not found', code: 'not_found' })
  try {
    const current = await getFlow(ctx.db, ctx.ownerId, id)
    if (current.status === 'deprecated') await assertFlowPlace(ctx.db, ctx.ownerId, ctx.plan.limits.max_wa_flows)
    const flow = await publishOnMeta(ctx.db, current)
    return res.status(200).json({ flow: flowOut(flow, await loadCustomDefs(ctx.db, ctx.ownerId)) })
  } catch (e) {
    return sendFlowError(res, e)
  }
}
