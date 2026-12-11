import type { NextApiRequest, NextApiResponse } from 'next'
import { flowsV1Auth } from '@/lib/wa-flows/api-v1'
import { dbCheck, sendOut } from '@/lib/wa-flows/server'
import { sendFlowError } from '@/lib/wa-flows/api'
import { isUuid } from '@/lib/wa-flows/types'

/**
 * GET /api/v1/whatsapp-flows/responses?flow_id&since&status&limit
 * Sends and their answers, newest first. status defaults to "responded";
 * pass status=all for every send.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await flowsV1Auth(req, res)
  if (!ctx) return
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  try {
    let q = ctx.db.from('wa_flow_sends').select('*').eq('user_id', ctx.userId)
    if (isUuid(req.query.flow_id)) q = q.eq('flow_id', req.query.flow_id)
    const status = String(req.query.status || 'responded')
    if (['sent', 'failed', 'responded'].includes(status)) q = q.eq('status', status)
    const since = Date.parse(String(req.query.since || ''))
    if (Number.isFinite(since)) q = q.gte('created_at', new Date(since).toISOString())
    const limit = Math.max(1, Math.min(200, parseInt(String(req.query.limit || '50'), 10) || 50))
    const rows = (dbCheck(await q.order('created_at', { ascending: false }).limit(limit), 'load responses') || []) as Record<string, unknown>[]
    return res.status(200).json({ responses: rows.map(sendOut) })
  } catch (e) {
    return sendFlowError(res, e)
  }
}
