import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAutomation, autoDbError, fieldErrors, check, qstr } from '@/lib/crm-automation/server'
import { isUuid, sanitizeSequence } from '@/lib/crm-automation/logic'
import { enrollmentOut, saveSteps, stepStats } from '@/lib/crm-automation/sequences-api'
import { withActivePerson } from '@/lib/crm-automation/rules-api'
import { loadSteps } from '@/lib/crm-automation/sequences'
import { activePeople } from '@/lib/team-people'
import { newestAfter, nextAfter } from '@/lib/page-cursor'
import { applyContactAccess, innerContact, recordAccess } from '@/lib/governance/scope'

const PAGE = 50

// GET    /api/crm/automation/sequences/:id?status=&before= — sequence, steps (with stats), enrollments (50 per page; before = `next_before` of the answer before, null: that was all)
// PUT    /api/crm/automation/sequences/:id — update settings and/or steps
// DELETE /api/crm/automation/sequences/:id — delete (its enrollments end)
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!['GET', 'PUT', 'DELETE'].includes(String(req.method))) return res.status(405).json({ error: 'Method not allowed' })
  const id = qstr(req.query.id)
  if (!isUuid(id)) return res.status(404).json({ error: 'Not found', code: 'not_found' })
  const ctx = await requireAutomation(req, res, req.method === 'PUT' ? { feature: 'allow_sequences' } : {})
  if (!ctx) return
  const { db, ownerId } = ctx
  try {
    const seq = check(await db.from('crm_sequences').select('*').eq('id', id).eq('user_id', ownerId).maybeSingle())
    if (!seq) return res.status(404).json({ error: 'Not found', code: 'not_found' })
    if (req.method === 'DELETE') {
      check(await db.from('crm_sequences').delete().eq('id', id).eq('user_id', ownerId))
      return res.status(200).json({ ok: true })
    }
    const people = await activePeople(db, ownerId)
    if (req.method === 'PUT') {
      const parsed = sanitizeSequence(req.body, true)
      if (!parsed.ok) return fieldErrors(res, parsed.errors)
      if (parsed.seq.instance_id) {
        const { data: inst } = await db.from('whatsapp_instances').select('id').eq('id', parsed.seq.instance_id).eq('user_id', ownerId).maybeSingle()
        if (!inst) return fieldErrors(res, [{ field: 'instance_id', code: 'not_found' }])
      }
      if (Object.keys(parsed.seq).length) check(await db.from('crm_sequences').update({ ...parsed.seq, updated_at: new Date().toISOString() }).eq('id', id).eq('user_id', ownerId))
      if (parsed.steps) {
        await saveSteps(db, ownerId, id, parsed.steps.map(s => ({ ...s, config: withActivePerson(s.config, ownerId, people) })))
      }
    }
    const [fresh, steps, stats, inside] = await Promise.all([
      db.from('crm_sequences').select('*').eq('id', id).maybeSingle(),
      loadSteps(db, ownerId, id),
      stepStats(db, ownerId, id),
      db.from('crm_sequence_enrollments').select('id', { count: 'exact', head: true }).eq('sequence_id', id).eq('user_id', ownerId).eq('status', 'active'),
    ])
    const access = await recordAccess(ctx.user)
    let q = applyContactAccess(db.from('crm_sequence_enrollments').select(innerContact('*', access)).eq('sequence_id', id).eq('user_id', ownerId), access)
    const status = qstr(req.query.status)
    if (['active', 'completed', 'stopped', 'failed'].includes(status)) q = q.eq('status', status)
    const enrollments = (check(await newestAfter(q, 'enrolled_at', req.query.before).limit(PAGE)) || []) as unknown as Record<string, unknown>[]
    const contactIds = Array.from(new Set(enrollments.map(e => e.contact_id as string)))
    const { data: contacts } = contactIds.length ? await db.from('contacts').select('id, name, phone').eq('user_id', ownerId).in('id', contactIds) : { data: [] }
    const cm = new Map((contacts || []).map(c => [c.id as string, c]))
    return res.status(200).json({
      next_before: nextAfter(enrollments, 'enrolled_at', PAGE),
      sequence: check(fresh),
      active: inside.count || 0,
      steps: steps.map(s => ({ ...s, config: withActivePerson((s.config || {}) as Record<string, unknown>, ownerId, people), stats: stats[s.id] || {} })),
      enrollments: enrollments.map(e => ({ ...enrollmentOut(e), contact: cm.get(e.contact_id as string) || null })),
    })
  } catch (e) {
    return autoDbError(res, e, 'sequence')
  }
}
