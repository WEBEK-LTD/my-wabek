import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAutomation, autoDbError, fieldErrors, check } from '@/lib/crm-automation/server'
import { sanitizeRule, type RuleAction } from '@/lib/crm-automation/logic'
import { checkRuleRefs, idleStart, withActivePerson, withWebhookSecrets } from '@/lib/crm-automation/rules-api'
import { withinLimit } from '@/lib/crm-automation/plan-fields'
import { activePeople } from '@/lib/team-people'

// GET  /api/crm/automation/rules — rules with their last run
// POST /api/crm/automation/rules — create (plan: allow_deal_automation, max_automation_rules);
//      `include_stuck: true` (trigger deal_idle) also runs for deals that are already stuck
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireAutomation(req, res, req.method === 'POST' ? { feature: 'allow_deal_automation' } : {})
  if (!ctx) return
  const { db, ownerId } = ctx
  try {
    if (req.method === 'GET') {
      const people = await activePeople(db, ownerId)
      const rules = check(await db.from('crm_automation_rules').select('*').eq('user_id', ownerId).order('created_at', { ascending: false }).limit(500)) || []
      const ids = rules.map(r => r.id as string)
      const last = new Map<string, Record<string, unknown>>()
      const fails = new Map<string, number>()
      if (ids.length) {
        const recent = check(await db.from('crm_automation_runs').select('rule_id, status, created_at').eq('user_id', ownerId).in('rule_id', ids)
          .neq('status', 'skipped').gte('created_at', new Date(Date.now() - 7 * 86400_000).toISOString()).order('created_at', { ascending: false }).limit(2000)) || []
        for (const r of recent) {
          if (!last.has(r.rule_id as string)) last.set(r.rule_id as string, r)
          if (r.status === 'failed' || r.status === 'partial') fails.set(r.rule_id as string, (fails.get(r.rule_id as string) || 0) + 1)
        }
      }
      return res.status(200).json({
        rules: rules.map(r => ({ ...r, actions: ((r.actions || []) as RuleAction[]).map(a => withActivePerson(a, ownerId, people)), last_run: last.get(r.id as string) || null, failures_7d: fails.get(r.id as string) || 0 })),
        limit: ctx.plan.max_automation_rules,
      })
    }
    const parsed = sanitizeRule(req.body)
    if (!parsed.ok) return fieldErrors(res, parsed.errors)
    const refErr = await checkRuleRefs(db, ownerId, parsed.rule)
    if (refErr.length) return fieldErrors(res, refErr)
    const people = await activePeople(db, ownerId)
    if (parsed.rule.actions?.some(a => a.type === 'enroll_sequence') && !ctx.plan.allow_sequences) {
      return res.status(403).json({ error: 'Your plan does not include follow-up sequences.', code: 'plan_feature', feature: 'allow_sequences', upgrade_required: true })
    }
    const { count } = await db.from('crm_automation_rules').select('id', { count: 'exact', head: true }).eq('user_id', ownerId)
    if (!withinLimit(ctx.plan.max_automation_rules, count || 0)) {
      return res.status(403).json({ error: `Your plan allows ${ctx.plan.max_automation_rules} automation rules.`, code: 'plan_limit', limit: ctx.plan.max_automation_rules, upgrade_required: true })
    }
    const actions = withWebhookSecrets((req.body as Record<string, unknown>)?.actions, (parsed.rule.actions || []).map(a => withActivePerson(a, ownerId, people)))
    const row = check(await db.from('crm_automation_rules').insert({ ...parsed.rule, trigger_config: idleStart(parsed.rule, (req.body as Record<string, unknown>)?.include_stuck), actions, user_id: ownerId, created_by: ctx.actorId }).select('*').single())
    return res.status(201).json({ rule: row })
  } catch (e) {
    return autoDbError(res, e, 'rules')
  }
}
