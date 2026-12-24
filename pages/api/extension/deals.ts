import type { NextApiRequest, NextApiResponse } from 'next'
import { requireExtension, sendError, type DB } from '@/lib/extension/server'
import { assertCrmEnabled, createDeal, sendCrmError, updateDeal, CrmError } from '@/lib/crm/deals'
import { recordVisible } from '@/lib/governance/scope'

/**
 * Extensions before 1.0.1 could offer the stages of another pipeline that has a stage
 * with the same name, and do not say which pipeline they mean (no pipeline_id). The
 * deal stays in its own pipeline: the stage of the same name there, else no move.
 */
async function stageInSamePipeline(db: DB, ownerId: string, dealId: string, stageId: string): Promise<string> {
  if (!UUID_RE.test(stageId)) return stageId
  const [{ data: deal }, { data: stage }] = await Promise.all([
    db.from('crm_deals').select('pipeline_id').eq('user_id', ownerId).eq('id', dealId).maybeSingle(),
    db.from('crm_stages').select('pipeline_id, name').eq('user_id', ownerId).eq('id', stageId).maybeSingle(),
  ])
  if (!deal || !stage || stage.pipeline_id === deal.pipeline_id) return stageId
  const { data: own } = await db.from('crm_stages').select('id').eq('user_id', ownerId).eq('pipeline_id', deal.pipeline_id).eq('name', stage.name).limit(1)
  if (!own?.length) throw new CrmError(400, 'invalid', 'This stage belongs to another pipeline')
  return own[0].id as string
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * POST  /api/extension/deals { contact_id, title, value?, pipeline_id?, stage_id? }  create a deal
 * PATCH /api/extension/deals?id=… { stage_id } | { status: won|lost|open }      move / close it
 * Same rules as the dashboard (lib/crm/deals.ts): plan limits, stage validation, webhooks.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!['POST', 'PATCH'].includes(String(req.method))) { res.setHeader('Allow', 'POST, PATCH'); return res.status(405).json({ error: 'Method not allowed' }) }
  const ctx = await requireExtension(req, res, 'crm', 'edit')
  if (!ctx) return
  const b = (req.body || {}) as Record<string, unknown>
  try {
    await assertCrmEnabled(ctx.ownerId)
    if (req.method === 'POST') {
      if (!UUID_RE.test(String(b.contact_id || ''))) return res.status(400).json({ error: 'contact_id required', code: 'invalid' })
      const body: Record<string, unknown> = { contact_id: b.contact_id, title: b.title }
      for (const k of ['value', 'currency', 'pipeline_id', 'stage_id']) if (b[k] !== undefined && b[k] !== '') body[k] = b[k]
      const deal = await createDeal(ctx.ownerId, ctx.actorId, body, { source: 'chrome_extension', access: ctx.access })
      return res.status(201).json({ deal })
    }
    const id = String(req.query.id || '')
    if (!UUID_RE.test(id) || !(await recordVisible(ctx.access, 'deal', id))) return res.status(404).json({ error: 'Not found' })
    const body: Record<string, unknown> = {}
    if (b.stage_id !== undefined) body.stage_id = b.pipeline_id ? b.stage_id : await stageInSamePipeline(ctx.db, ctx.ownerId, id, String(b.stage_id))
    if (b.status !== undefined) body.status = b.status
    if (b.lost_reason !== undefined) body.lost_reason = b.lost_reason
    if (!Object.keys(body).length) return res.status(400).json({ error: 'Nothing to change', code: 'invalid' })
    const deal = await updateDeal(ctx.ownerId, ctx.actorId, id, body)
    return res.status(200).json({ deal })
  } catch (e) {
    if (e instanceof CrmError) return sendCrmError(res, e)
    return sendError(res, e)
  }
}
