import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAutomation, autoDbError, accountPeople } from '@/lib/crm-automation/server'
import { memberCan } from '@/lib/auth'

// GET /api/crm/automation/meta — what the automation pages need to build their
// forms: plan, people, pipelines + stages, sequences, WhatsApp numbers, usage.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireAutomation(req, res)
  if (!ctx) return
  const { db, ownerId } = ctx
  try {
    const [people, pipes, stages, seqs, insts, ruleCount] = await Promise.all([
      accountPeople(db, ownerId),
      db.from('crm_pipelines').select('id, name, position, currency').eq('user_id', ownerId).order('position'),
      db.from('crm_stages').select('id, pipeline_id, name, position, color').eq('user_id', ownerId).order('position'),
      db.from('crm_sequences').select('id, name, is_active').eq('user_id', ownerId).order('created_at', { ascending: false }).limit(200),
      db.from('whatsapp_instances').select('id, display_name, phone_number, status, instance_type, type').eq('user_id', ownerId).order('created_at').limit(20),
      db.from('crm_automation_rules').select('id', { count: 'exact', head: true }).eq('user_id', ownerId),
    ])
    if (ruleCount.error) throw ruleCount.error
    const stagesBy = new Map<string, unknown[]>()
    for (const s of stages.data || []) stagesBy.set(s.pipeline_id as string, [...(stagesBy.get(s.pipeline_id as string) || []), s])
    return res.status(200).json({
      plan: ctx.plan,
      me: ctx.actorId,
      owner_id: ownerId,
      can_edit: memberCan(ctx.user, 'crm_automation', 'POST'),
      people: people.map(p => ({ id: p.id, name: p.name, email: p.email, avatar_url: p.avatar_url, role: p.role })),
      pipelines: (pipes.data || []).map(p => ({ ...p, stages: stagesBy.get(p.id as string) || [] })),
      sequences: seqs.data || [],
      instances: (insts.data || []).map(i => ({
        id: i.id, name: (i.display_name as string) || (i.phone_number as string) || '', phone: i.phone_number || null, status: i.status,
        provider: i.instance_type === 'wa_web' || i.type === 'wa_web' ? 'wa_web' : 'cloud_api',
      })),
      usage: { rules: ruleCount.count || 0, sequences: (seqs.data || []).length },
    })
  } catch (e) {
    return autoDbError(res, e, 'meta')
  }
}
