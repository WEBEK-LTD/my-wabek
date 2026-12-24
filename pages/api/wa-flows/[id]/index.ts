import type { NextApiRequest, NextApiResponse } from 'next'
import { assertFlowPlace, dbCheck, flowOut, getCloudInstance, getFlow, deprecateOnMeta, internalSettings, loadCustomDefs, sendOut } from '@/lib/wa-flows/server'
import { requireFlows, sendFlowError, str, optText } from '@/lib/wa-flows/api'
import { isFlowLang, isUuid, sanitizeSettings } from '@/lib/wa-flows/types'
import { applyContactAccess, innerContact, recordAccess } from '@/lib/governance/scope'

/**
 * GET    /api/wa-flows/{id} — the flow and its last 50 sends
 * PUT    /api/wa-flows/{id} — { name?, instance_id?, language?, settings?, header_text?, body_text?, cta_text? }
 *        (a published flow keeps running; "Publish" again puts changes of the screens live. A flow
 *        moves to another number while it is not published, or when its number was removed)
 * DELETE /api/wa-flows/{id} — deprecates it on Meta when published, then deletes it
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireFlows(req, res)
  if (!ctx) return
  const { db, ownerId } = ctx
  const id = String(req.query.id || '')
  if (!isUuid(id)) return res.status(404).json({ error: 'Flow not found', code: 'not_found' })
  try {
    const flow = await getFlow(db, ownerId, id)
    if (req.method === 'GET') {
      const access = await recordAccess(ctx.user)
      const sends = dbCheck(await applyContactAccess(db.from('wa_flow_sends').select(innerContact('*', access)).eq('user_id', ownerId).eq('flow_id', id), access).order('created_at', { ascending: false }).limit(50), 'load sends') as unknown as Record<string, unknown>[]
      return res.status(200).json({ flow: flowOut(flow, await loadCustomDefs(db, ownerId)), sends: (sends || []).map(sendOut) })
    }
    if (req.method === 'PUT') {
      const b = (req.body || {}) as Record<string, unknown>
      const patch: Record<string, unknown> = { updated_at: new Date().toISOString() }
      if (b.name !== undefined) {
        const name = str(b.name, 120)
        if (!name) return res.status(400).json({ error: 'Name is required', code: 'invalid_fields', fields: ['name'] })
        patch.name = name
      }
      if (b.language !== undefined) {
        if (!isFlowLang(b.language)) return res.status(400).json({ error: 'Invalid language', code: 'invalid_fields', fields: ['language'] })
        patch.language = b.language
      }
      if (b.instance_id !== undefined && b.instance_id !== flow.instance_id) {
        if (flow.status === 'published' && flow.instance_id) return res.status(409).json({ error: 'Deprecate this flow before moving it to another number', code: 'published_number' })
        if (flow.status === 'deprecated') await assertFlowPlace(db, ownerId, ctx.plan.limits.max_wa_flows)
        const inst = await getCloudInstance(db, ownerId, typeof b.instance_id === 'string' ? b.instance_id : null)
        patch.instance_id = inst.id
        patch.meta_flow_id = null
        patch.status = 'draft'
      }
      if (b.settings !== undefined) {
        patch.settings = { ...sanitizeSettings(flow.kind, b.settings), ...internalSettings(flow.settings) }
      }
      for (const [k, max] of [['header_text', 60], ['body_text', 1024], ['cta_text', 30]] as const) {
        const v = optText(b[k], max)
        if (v !== undefined) patch[k] = v
      }
      if (patch.body_text === null || patch.cta_text === null) return res.status(400).json({ error: 'Message text and button text are required', code: 'invalid_fields', fields: ['body_text', 'cta_text'] })
      const row = dbCheck(await db.from('wa_flows').update(patch).eq('id', id).eq('user_id', ownerId).select('*').single(), 'save the flow')
      return res.status(200).json({ flow: flowOut(row as typeof flow, await loadCustomDefs(db, ownerId)) })
    }
    if (req.method === 'DELETE') {
      if (flow.status === 'published') await deprecateOnMeta(db, flow).catch(() => null)
      dbCheck(await db.from('wa_flows').delete().eq('id', id).eq('user_id', ownerId), 'delete the flow')
      return res.status(200).json({ ok: true })
    }
    return res.status(405).json({ error: 'Method not allowed' })
  } catch (e) {
    return sendFlowError(res, e)
  }
}
