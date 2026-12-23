import type { NextApiRequest, NextApiResponse } from 'next'
import { v1Automation } from '@/lib/crm-automation/v1'
import { autoDbError, check } from '@/lib/crm-automation/server'
import { isUuid } from '@/lib/crm-automation/logic'
import { stopEnrollments } from '@/lib/crm-automation/sequences'
import { enrollmentOut } from '@/lib/crm-automation/sequences-api'
import { apiOutOfScope } from '@/lib/governance/scope'

/**
 * GET    /api/v1/automation/enrollments/:id — status, next step, step history
 * DELETE /api/v1/automation/enrollments/:id — stop it (stop_reason "api")
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await v1Automation(req, res, ['GET', 'DELETE'])
  if (!ctx) return
  const id = String(req.query.id || '')
  if (!isUuid(id)) return res.status(404).json({ error: 'Enrollment not found', code: 'not_found' })
  try {
    const e = check(await ctx.db.from('crm_sequence_enrollments').select('*').eq('id', id).eq('user_id', ctx.ownerId).maybeSingle())
    if (!e || await apiOutOfScope(ctx.auth, 'contact', e.contact_id)) return res.status(404).json({ error: 'Enrollment not found', code: 'not_found' })
    if (req.method === 'DELETE') await stopEnrollments(ctx.db, ctx.ownerId, [e as never], 'api')
    const [fresh, history] = await Promise.all([
      ctx.db.from('crm_sequence_enrollments').select('*').eq('id', id).maybeSingle(),
      ctx.db.from('crm_sequence_deliveries').select('step_id, status, error, created_at').eq('enrollment_id', id).order('created_at'),
    ])
    return res.status(200).json({ enrollment: enrollmentOut(check(fresh) as Record<string, unknown>), history: check(history) || [] })
  } catch (err) {
    return autoDbError(res, err, 'v1 enrollment')
  }
}
