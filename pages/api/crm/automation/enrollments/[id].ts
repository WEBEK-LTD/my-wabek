import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAutomation, autoDbError, check, qstr } from '@/lib/crm-automation/server'
import { isUuid } from '@/lib/crm-automation/logic'
import { stopEnrollments } from '@/lib/crm-automation/sequences'
import { enrollmentOut } from '@/lib/crm-automation/sequences-api'
import { outOfScope } from '@/lib/governance/scope'

// GET   /api/crm/automation/enrollments/:id — the enrollment and its step history
// PATCH /api/crm/automation/enrollments/:id { action: 'stop' }
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'PATCH') return res.status(405).json({ error: 'Method not allowed' })
  const id = qstr(req.query.id)
  if (!isUuid(id)) return res.status(404).json({ error: 'Not found', code: 'not_found' })
  const ctx = await requireAutomation(req, res)
  if (!ctx) return
  const { db, ownerId } = ctx
  try {
    const e = check(await db.from('crm_sequence_enrollments').select('*').eq('id', id).eq('user_id', ownerId).maybeSingle())
    if (!e || await outOfScope(ctx.user, 'contact', e.contact_id)) return res.status(404).json({ error: 'Not found', code: 'not_found' })
    if (req.method === 'PATCH') {
      if (req.body?.action !== 'stop') return res.status(400).json({ error: 'Unknown action', code: 'invalid_fields' })
      await stopEnrollments(db, ownerId, [e as never], 'manual')
    }
    const [fresh, deliveries] = await Promise.all([
      db.from('crm_sequence_enrollments').select('*').eq('id', id).maybeSingle(),
      db.from('crm_sequence_deliveries').select('step_id, status, error, created_at').eq('enrollment_id', id).order('created_at'),
    ])
    return res.status(200).json({ enrollment: enrollmentOut(check(fresh) as Record<string, unknown>), history: check(deliveries) || [] })
  } catch (err) {
    return autoDbError(res, err, 'enrollment')
  }
}
