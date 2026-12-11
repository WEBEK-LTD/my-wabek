import type { NextApiRequest, NextApiResponse } from 'next'
import { flowsV1Auth, flowV1 } from '@/lib/wa-flows/api-v1'
import { dbCheck, type FlowRow } from '@/lib/wa-flows/server'
import { sendFlowError } from '@/lib/wa-flows/api'
import { isFlowKind } from '@/lib/wa-flows/types'

// GET /api/v1/whatsapp-flows?status&kind — the account's flows.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await flowsV1Auth(req, res)
  if (!ctx) return
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  try {
    let q = ctx.db.from('wa_flows').select('*').eq('user_id', ctx.userId)
    const status = String(req.query.status || '')
    if (['draft', 'uploaded', 'published', 'deprecated', 'error'].includes(status)) q = q.eq('status', status)
    if (isFlowKind(req.query.kind)) q = q.eq('kind', req.query.kind)
    const rows = (dbCheck(await q.order('created_at', { ascending: false }).limit(200), 'load flows') || []) as FlowRow[]
    return res.status(200).json({ flows: rows.map(flowV1) })
  } catch (e) {
    return sendFlowError(res, e)
  }
}
