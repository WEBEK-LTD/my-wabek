import type { NextApiRequest, NextApiResponse } from 'next'
import { flowOut, getFlow, loadCustomDefs, refreshFromMeta } from '@/lib/wa-flows/server'
import { requireFlows, sendFlowError } from '@/lib/wa-flows/api'
import { isUuid } from '@/lib/wa-flows/types'

// POST /api/wa-flows/{id}/refresh — re-reads the status and validation errors from Meta.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireFlows(req, res, { write: true })
  if (!ctx) return
  const id = String(req.query.id || '')
  if (!isUuid(id)) return res.status(404).json({ error: 'Flow not found', code: 'not_found' })
  try {
    const flow = await refreshFromMeta(ctx.db, await getFlow(ctx.db, ctx.ownerId, id))
    return res.status(200).json({ flow: flowOut(flow, await loadCustomDefs(ctx.db, ctx.ownerId)) })
  } catch (e) {
    return sendFlowError(res, e)
  }
}
