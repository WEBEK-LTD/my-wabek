import type { NextApiRequest, NextApiResponse } from 'next'
import { v1Automation } from '@/lib/crm-automation/v1'
import { autoDbError } from '@/lib/crm-automation/server'
import { isUuid } from '@/lib/crm-automation/logic'
import { enroll } from '@/lib/crm-automation/sequences'
import { enrollmentOut } from '@/lib/crm-automation/sequences-api'
import { phoneVariants } from '@/lib/wa-smart-send'
import { apiRecordAccess } from '@/lib/governance/scope'

const STATUS: Record<string, number> = { not_found: 404, contact_not_found: 404, inactive: 409, no_steps: 409, opted_out: 409, already_enrolled: 409, plan_feature: 403 }

/**
 * POST /api/v1/automation/sequences/:id/enroll
 *   { contact_id } or { phone }  (+ deal_id?)
 * → 201 { enrollment } · 404 contact_not_found / not_found · 409 already_enrolled / opted_out / inactive / no_steps
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await v1Automation(req, res, ['POST'])
  if (!ctx) return
  const id = String(req.query.id || '')
  if (!isUuid(id)) return res.status(404).json({ error: 'Sequence not found', code: 'not_found' })
  const b = (req.body || {}) as Record<string, unknown>
  try {
    let contactId = isUuid(b.contact_id) ? b.contact_id : null
    if (!contactId && typeof b.phone === 'string') {
      const digits = b.phone.replace(/[^0-9]/g, '')
      if (digits.length >= 7) {
        const { data } = await ctx.db.from('contacts').select('id').eq('user_id', ctx.ownerId).in('phone', phoneVariants(digits)).limit(1)
        contactId = (data?.[0]?.id as string) || null
      }
      if (!contactId) return res.status(404).json({ error: 'No contact with this phone number. Create it first (POST /api/v1/crm/contacts).', code: 'contact_not_found' })
    }
    if (!contactId) return res.status(400).json({ error: 'contact_id or phone is required', code: 'invalid_fields', fields: ['contact_id'] })
    const r = await enroll(ctx.db, { ownerId: ctx.ownerId, plan: ctx.plan, sequenceId: id, contactId, dealId: isUuid(b.deal_id) ? b.deal_id : null, by: 'api', byUser: ctx.actorId, access: await apiRecordAccess(ctx.auth) })
    if (!r.ok) return res.status(STATUS[r.code] || 400).json({ error: r.code.replace(/_/g, ' '), code: r.code })
    return res.status(201).json({ enrollment: enrollmentOut(r.enrollment as unknown as Record<string, unknown>) })
  } catch (e) {
    return autoDbError(res, e, 'v1 enroll')
  }
}
