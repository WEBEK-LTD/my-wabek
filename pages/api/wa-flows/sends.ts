import type { NextApiRequest, NextApiResponse } from 'next'
import { dbCheck, sendOut } from '@/lib/wa-flows/server'
import { requireFlows, sendFlowError } from '@/lib/wa-flows/api'
import { isUuid } from '@/lib/wa-flows/types'
import { applyContactAccess, innerContact, recordAccess } from '@/lib/governance/scope'

// GET /api/wa-flows/sends?flow_id&status=sent|failed|responded&limit&cursor — sends and answers, newest first.
// `next_cursor` (null at the end) gives the next page.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireFlows(req, res)
  if (!ctx) return
  const { db, ownerId } = ctx
  try {
    const access = await recordAccess(ctx.user)
    let q = applyContactAccess(db.from('wa_flow_sends').select(innerContact('*', access)).eq('user_id', ownerId), access)
    if (isUuid(req.query.flow_id)) q = q.eq('flow_id', req.query.flow_id)
    const status = String(req.query.status || '')
    if (['sent', 'failed', 'responded'].includes(status)) q = q.eq('status', status)
    const limit = Math.max(1, Math.min(200, parseInt(String(req.query.limit || '100'), 10) || 100))
    const [at, after] = String(req.query.cursor || '').split('_')
    if (at && isUuid(after) && Number.isFinite(Date.parse(at))) q = q.or(`created_at.lt."${at}",and(created_at.eq."${at}",id.lt.${after})`)
    const found = (dbCheck(await q.order('created_at', { ascending: false }).order('id', { ascending: false }).limit(limit + 1), 'load sends') || []) as unknown as Record<string, unknown>[]
    const rows = found.slice(0, limit)
    const last = found.length > limit ? rows[rows.length - 1] : null
    const flowIds = Array.from(new Set(rows.map(r => r.flow_id as string)))
    const contactIds = Array.from(new Set(rows.map(r => r.contact_id as string).filter(Boolean)))
    const { data: flows } = flowIds.length ? await db.from('wa_flows').select('id, name, kind').eq('user_id', ownerId).in('id', flowIds) : { data: [] }
    const { data: contacts } = contactIds.length ? await db.from('contacts').select('id, name, phone').eq('user_id', ownerId).in('id', contactIds) : { data: [] }
    const fMap = new Map(((flows || []) as { id: string; name: string; kind: string }[]).map(f => [f.id, f]))
    const cMap = new Map(((contacts || []) as { id: string; name: string | null; phone: string }[]).map(c => [c.id, c]))
    return res.status(200).json({
      next_cursor: last ? `${last.created_at}_${last.id}` : null,
      sends: rows.map(r => ({ ...sendOut(r), flow: fMap.get(r.flow_id as string) || null, contact: r.contact_id ? cMap.get(r.contact_id as string) || null : null })),
    })
  } catch (e) {
    return sendFlowError(res, e)
  }
}
