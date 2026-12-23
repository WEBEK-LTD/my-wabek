import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAutomation, autoDbError, qstr } from '@/lib/crm-automation/server'
import { isUuid } from '@/lib/crm-automation/logic'
import { enroll } from '@/lib/crm-automation/sequences'
import { recordAccess } from '@/lib/governance/scope'

// POST /api/crm/automation/sequences/:id/enroll { contact_ids: [..≤100], deal_id? }
// → { enrolled: n, results: [{ contact_id, ok, code? }] }
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const id = qstr(req.query.id)
  if (!isUuid(id)) return res.status(404).json({ error: 'Not found', code: 'not_found' })
  const ctx = await requireAutomation(req, res, { feature: 'allow_sequences', write: true })
  if (!ctx) return
  const ids = Array.from(new Set((Array.isArray(req.body?.contact_ids) ? req.body.contact_ids : []).filter(isUuid))).slice(0, 100) as string[]
  if (!ids.length) return res.status(400).json({ error: 'contact_ids is required', code: 'invalid_fields', fields: [{ field: 'contact_ids', code: 'required' }] })
  const dealId = isUuid(req.body?.deal_id) && ids.length === 1 ? req.body.deal_id : null
  try {
    const access = await recordAccess(ctx.user)
    const results: { contact_id: string; ok: boolean; code?: string }[] = []
    for (const contactId of ids) {
      const r = await enroll(ctx.db, { ownerId: ctx.ownerId, plan: ctx.plan, sequenceId: id, contactId, dealId, by: 'manual', byUser: ctx.actorId, access })
      results.push(r.ok ? { contact_id: contactId, ok: true } : { contact_id: contactId, ok: false, code: r.code })
      if (!r.ok && ['not_found', 'inactive', 'no_steps'].includes(r.code)) {
        return res.status(r.code === 'not_found' ? 404 : 409).json({ error: 'This sequence cannot take enrollments', code: r.code })
      }
    }
    return res.status(200).json({ enrolled: results.filter(r => r.ok).length, results })
  } catch (e) {
    return autoDbError(res, e, 'enroll')
  }
}
