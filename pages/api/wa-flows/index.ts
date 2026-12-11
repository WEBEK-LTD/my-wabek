import type { NextApiRequest, NextApiResponse } from 'next'
import { underLimit } from '@/lib/onboarding/plan'
import { countFlows, dbCheck, flowOut, getCloudInstance, type FlowRow } from '@/lib/wa-flows/server'
import { requireFlows, sendFlowError, str, optText } from '@/lib/wa-flows/api'
import { defaultMessage } from '@/lib/wa-flows/texts'
import { isFlowKind, isFlowLang, sanitizeSettings } from '@/lib/wa-flows/types'

/**
 * GET  /api/wa-flows — the account's flows (newest first)
 * POST /api/wa-flows — { kind, name, instance_id, language, settings, header_text?, body_text?, cta_text? }
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireFlows(req, res)
  if (!ctx) return
  const { db, ownerId } = ctx
  try {
    if (req.method === 'GET') {
      const rows = dbCheck(await db.from('wa_flows').select('*').eq('user_id', ownerId).order('created_at', { ascending: false }).limit(200), 'load flows') as FlowRow[]
      return res.status(200).json({ flows: (rows || []).map(flowOut), limit: ctx.plan.limits.max_wa_flows, used: rows.filter(r => r.status !== 'deprecated').length })
    }
    if (req.method === 'POST') {
      const b = (req.body || {}) as Record<string, unknown>
      if (!isFlowKind(b.kind)) return res.status(400).json({ error: 'Choose booking or quote', code: 'invalid_fields', fields: ['kind'] })
      const name = str(b.name, 120)
      if (!name) return res.status(400).json({ error: 'Name is required', code: 'invalid_fields', fields: ['name'] })
      const language = isFlowLang(b.language) ? b.language : 'en'
      const limit = ctx.plan.limits.max_wa_flows
      if (!underLimit(limit, await countFlows(db, ownerId))) {
        return res.status(403).json({ error: `Your plan allows ${limit} WhatsApp Flows. Deprecate one or upgrade your plan.`, code: 'plan_limit', limit, upgrade_required: true })
      }
      const inst = await getCloudInstance(db, ownerId, typeof b.instance_id === 'string' ? b.instance_id : null)
      const d = defaultMessage(b.kind, language)
      const row = dbCheck(await db.from('wa_flows').insert({
        user_id: ownerId, instance_id: inst.id, kind: b.kind, name, language, status: 'draft',
        settings: sanitizeSettings(b.kind, b.settings),
        header_text: optText(b.header_text, 60) ?? d.header_text, body_text: optText(b.body_text, 1024) ?? d.body_text, cta_text: optText(b.cta_text, 30) ?? d.cta_text,
        created_by: ctx.actorId,
      }).select('*').single(), 'create the flow') as FlowRow
      return res.status(201).json({ flow: flowOut(row) })
    }
    return res.status(405).json({ error: 'Method not allowed' })
  } catch (e) {
    return sendFlowError(res, e)
  }
}
