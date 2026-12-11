import type { NextApiRequest, NextApiResponse } from 'next'
import { v1Automation } from '@/lib/crm-automation/v1'
import { autoDbError, check } from '@/lib/crm-automation/server'
import { enrollmentCounts } from '@/lib/crm-automation/sequences-api'

/**
 * GET /api/v1/automation/sequences — follow-up sequences of the account
 * → { sequences: [{ id, name, description, is_active, step_count, active_enrollments, created_at }] }
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await v1Automation(req, res, ['GET'])
  if (!ctx) return
  try {
    const [seqs, steps, counts] = await Promise.all([
      ctx.db.from('crm_sequences').select('id, name, description, is_active, created_at').eq('user_id', ctx.ownerId).order('created_at', { ascending: false }).limit(200),
      ctx.db.from('crm_sequence_steps').select('sequence_id').eq('user_id', ctx.ownerId).limit(5000),
      enrollmentCounts(ctx.db, ctx.ownerId),
    ])
    const st = check(steps) || []
    return res.status(200).json({
      sequences: (check(seqs) || []).map(s => ({
        ...s, step_count: st.filter(x => x.sequence_id === s.id).length, active_enrollments: counts.get(s.id as string)?.active || 0,
      })),
    })
  } catch (e) {
    return autoDbError(res, e, 'v1 sequences')
  }
}
