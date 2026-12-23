import type { NextApiRequest, NextApiResponse } from 'next'
import { z } from 'zod'
import { requireAi, sendError, check } from '@/lib/ai-crm/server'
import { sanitizeWorkingHours, validTz } from '@/lib/appointments/core'
import { isMissingDbObject } from '@/lib/db-compat'
import { activePeople } from '@/lib/team-people'

/**
 * GET /api/ai-crm/agent — agent config per WhatsApp number + what the setup form needs
 *   (numbers, whether the plain AI reply is on, custom fields, pipelines, people, which
 *   modules the plan has for each capability).
 * PUT /api/ai-crm/agent — create / update the config of one number.
 */
const topics = z.array(z.string().trim().min(1).max(60)).max(30)
const schema = z.object({
  instance_id: z.string().uuid(),
  enabled: z.boolean(),
  review_mode: z.enum(['auto', 'review', 'actions_review']),
  business_brief: z.string().max(4000).nullable(),
  allowed_topics: topics,
  blocked_topics: topics,
  max_discount_pct: z.coerce.number().min(0).max(90),
  confidence_threshold: z.coerce.number().min(0).max(1),
  hours_mode: z.enum(['always', 'within', 'outside']),
  working_hours: z.record(z.unknown()),
  timezone: z.string().max(64),
  qualify_enabled: z.boolean(),
  qualify_fields: z.object({ budget: z.string().max(64).nullable().optional(), need: z.string().max(64).nullable().optional(), timeline: z.string().max(64).nullable().optional() }),
  can_book: z.boolean(),
  can_send_products: z.boolean(),
  can_send_quotes: z.boolean(),
  can_payment_links: z.boolean(),
  can_manage_deals: z.boolean(),
  pipeline_id: z.string().uuid().nullable(),
  handoff_vip: z.boolean(),
  handoff_negative: z.boolean(),
  handoff_low_confidence: z.boolean(),
  handoff_assign_to: z.string().uuid().nullable(),
  max_turns_per_day: z.coerce.number().int().min(1).max(500),
}).partial().required({ instance_id: true })

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'PUT') { res.setHeader('Allow', 'GET, PUT'); return res.status(405).json({ error: 'Method not allowed' }) }
  const ctx = await requireAi(req, res, 'ai_agent')
  if (!ctx) return
  const { db, ownerId } = ctx
  try {
    if (req.method === 'PUT') {
      if (!ctx.access.features.agent) return res.status(403).json({ error: 'Your plan does not include the AI sales agent', code: 'plan_feature', feature: 'allow_ai_agent', upgrade_required: true })
      const parsed = schema.safeParse(req.body || {})
      if (!parsed.success) return res.status(400).json({ error: 'Invalid data', code: 'invalid_fields', fields: parsed.error.errors.map(e => e.path.join('.')) })
      const b = parsed.data
      const { data: inst } = await db.from('whatsapp_instances').select('id').eq('id', b.instance_id).eq('user_id', ownerId).maybeSingle()
      if (!inst) return res.status(404).json({ error: 'Number not found', code: 'not_found' })
      const row: Record<string, unknown> = { ...b, user_id: ownerId, updated_at: new Date().toISOString() }
      if (b.working_hours) row.working_hours = sanitizeWorkingHours(b.working_hours)
      if (b.timezone !== undefined && !validTz(b.timezone)) return res.status(400).json({ error: 'Invalid time zone', code: 'invalid_fields', fields: ['timezone'] })
      if (b.qualify_fields) row.qualify_fields = Object.fromEntries(Object.entries(b.qualify_fields).filter(([, v]) => typeof v === 'string' && /^[A-Za-z0-9_.-]{1,64}$/.test(v)))
      if (b.allowed_topics) row.allowed_topics = Array.from(new Set(b.allowed_topics.map(t => t.toLowerCase())))
      if (b.blocked_topics) row.blocked_topics = Array.from(new Set(b.blocked_topics.map(t => t.toLowerCase())))
      if (b.handoff_assign_to && !(await activePeople(db, ownerId)).has(b.handoff_assign_to)) row.handoff_assign_to = null // left the team
      if (b.pipeline_id && !check(await db.from('crm_pipelines').select('id').eq('id', b.pipeline_id).eq('user_id', ownerId).maybeSingle())) row.pipeline_id = null // deleted
      const saved = check(await db.from('ai_agent_configs').upsert(row, { onConflict: 'user_id,instance_id' }).select('*').single())
      return res.status(200).json({ config: saved })
    }

    const [configs, instances, ai, fields, plan, active] = await Promise.all([
      db.from('ai_agent_configs').select('*').eq('user_id', ownerId),
      db.from('whatsapp_instances').select('id, display_name, phone_number, status, instance_type').eq('user_id', ownerId).order('created_at'),
      db.from('ai_settings').select('instance_id, is_enabled, company_name').eq('user_id', ownerId),
      db.from('crm_field_definitions').select('key, label, type').eq('user_id', ownerId).order('position'),
      import('@/lib/middleware').then(m => m.getUserPlanOrThrow(ownerId)),
      activePeople(db, ownerId),
    ])
    if (configs.error && isMissingDbObject(configs.error)) return res.status(503).json({ error: 'AI features are not set up on this server yet', code: 'not_migrated' })
    for (const r of [configs, instances, ai, fields]) if (r.error) throw r.error // an empty form would replace the saved one
    let pipelines: { id: string; name: string }[] = []
    let people: { id: string; name: string }[] = []
    try {
      const { listPipelines } = await import('@/lib/crm/deals')
      pipelines = (await listPipelines(ownerId)).map(p => ({ id: p.id, name: p.name }))
    } catch { /* CRM not available */ }
    try {
      const { accountPeople } = await import('@/lib/crm/server')
      people = (await accountPeople(db, ownerId)).map(p => ({ id: p.id, name: p.name }))
    } catch { /* ignore */ }
    const has = (k: string) => !plan || plan[k] === true
    res.setHeader('Cache-Control', 'no-store')
    return res.status(200).json({
      access: ctx.access,
      configs: (configs.data || []).map(c => ({ ...c, handoff_assign_to: active.has(c.handoff_assign_to) ? c.handoff_assign_to : null })),
      instances: instances.data || [],
      ai_settings: ai.data || [],
      fields: ((fields.data || []) as { key: string; label: string; type: string }[]).filter(f => f.type !== 'file'),
      pipelines, people,
      modules: { book: has('allow_appointments'), products: has('allow_commerce'), quotes: has('allow_quotes') && has('allow_commerce'), payments: has('allow_commerce'), deals: has('allow_crm') },
    })
  } catch (e) {
    return sendError(res, e)
  }
}
