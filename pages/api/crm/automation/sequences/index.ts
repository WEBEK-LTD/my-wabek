import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAutomation, autoDbError, fieldErrors, check } from '@/lib/crm-automation/server'
import { sanitizeSequence } from '@/lib/crm-automation/logic'
import { withinLimit } from '@/lib/crm-automation/plan-fields'
import { enrollmentCounts, saveSteps } from '@/lib/crm-automation/sequences-api'
import { withActivePerson } from '@/lib/crm-automation/rules-api'
import { activePeople } from '@/lib/team-people'

// GET  /api/crm/automation/sequences — sequences with step count + enrollment counts
// POST /api/crm/automation/sequences — create with steps (plan: allow_sequences, max_sequences)
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireAutomation(req, res, req.method === 'POST' ? { feature: 'allow_sequences' } : {})
  if (!ctx) return
  const { db, ownerId, plan } = ctx
  try {
    if (req.method === 'GET') {
      const [seqs, steps, counts] = await Promise.all([
        db.from('crm_sequences').select('*').eq('user_id', ownerId).order('created_at', { ascending: false }).limit(200),
        db.from('crm_sequence_steps').select('sequence_id, kind, delay_minutes').eq('user_id', ownerId).limit(5000),
        enrollmentCounts(db, ownerId),
      ])
      const list = check(seqs) || []
      const stepRows = check(steps) || []
      return res.status(200).json({
        sequences: list.map(s => {
          const st = stepRows.filter(x => x.sequence_id === s.id)
          return { ...s, step_count: st.length, total_minutes: st.reduce((a, x) => a + (Number(x.delay_minutes) || 0), 0), kinds: Array.from(new Set(st.map(x => x.kind))), counts: counts.get(s.id as string) || {} }
        }),
        limit: plan.max_sequences,
      })
    }
    const parsed = sanitizeSequence(req.body)
    if (!parsed.ok) return fieldErrors(res, parsed.errors)
    const { count } = await db.from('crm_sequences').select('id', { count: 'exact', head: true }).eq('user_id', ownerId)
    if (!withinLimit(plan.max_sequences, count || 0)) return res.status(403).json({ error: `Your plan allows ${plan.max_sequences} sequences.`, code: 'plan_limit', limit: plan.max_sequences, upgrade_required: true })
    if (parsed.seq.instance_id) {
      const { data: inst } = await db.from('whatsapp_instances').select('id').eq('id', parsed.seq.instance_id).eq('user_id', ownerId).maybeSingle()
      if (!inst) return fieldErrors(res, [{ field: 'instance_id', code: 'not_found' }])
    }
    const people = await activePeople(db, ownerId)
    const row = check(await db.from('crm_sequences').insert({ ...parsed.seq, is_active: parsed.seq.is_active ?? true, user_id: ownerId, created_by: ctx.actorId }).select('*').single())
    await saveSteps(db, ownerId, row.id as string, (parsed.steps || []).map(s => ({ ...s, config: withActivePerson(s.config, ownerId, people) })))
    return res.status(201).json({ sequence: row })
  } catch (e) {
    return autoDbError(res, e, 'sequences')
  }
}
