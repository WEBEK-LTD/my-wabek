import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAutomation, autoDbError, fieldErrors, check, qstr } from '@/lib/crm-automation/server'
import { isUuid, sanitizeRule, type RuleAction, type RuleInput } from '@/lib/crm-automation/logic'
import { checkRuleRefs, idleStart, withActivePerson, withWebhookSecrets } from '@/lib/crm-automation/rules-api'
import { activePeople } from '@/lib/team-people'
import { contactLabel } from '@/lib/channels/phone-display'
import { applyAccess, applyContactAccess, innerContact, recordAccess } from '@/lib/governance/scope'

// GET    /api/crm/automation/rules/:id?status=&before= — the rule + its execution log (50 per page)
// PATCH  /api/crm/automation/rules/:id — update (any field; is_active to pause / resume)
// DELETE /api/crm/automation/rules/:id
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!['GET', 'PATCH', 'DELETE'].includes(String(req.method))) return res.status(405).json({ error: 'Method not allowed' })
  const id = qstr(req.query.id)
  if (!isUuid(id)) return res.status(404).json({ error: 'Not found', code: 'not_found' })
  const ctx = await requireAutomation(req, res, req.method === 'PATCH' ? { feature: 'allow_deal_automation' } : {})
  if (!ctx) return
  const { db, ownerId } = ctx
  try {
    const rule = check(await db.from('crm_automation_rules').select('*').eq('id', id).eq('user_id', ownerId).maybeSingle())
    if (!rule) return res.status(404).json({ error: 'Not found', code: 'not_found' })

    if (req.method === 'GET') {
      const access = await recordAccess(ctx.user)
      let q = applyContactAccess(db.from('crm_automation_runs').select(innerContact('id, trigger, status, detail, error, deal_id, contact_id, task_id, created_at', access)).eq('rule_id', id).eq('user_id', ownerId), access)
      const status = qstr(req.query.status)
      if (['success', 'partial', 'failed', 'skipped'].includes(status)) q = q.eq('status', status)
      else if (status !== 'all') q = q.neq('status', 'skipped')
      const before = qstr(req.query.before)
      if (before && !Number.isNaN(Date.parse(before))) q = q.lt('created_at', new Date(before).toISOString())
      const runs = (check(await q.order('created_at', { ascending: false }).limit(50)) || []) as unknown as Record<string, unknown>[]
      // Labels for the log (deal titles, contact names).
      const dealIds = Array.from(new Set(runs.map(r => r.deal_id).filter(Boolean))) as string[]
      const contactIds = Array.from(new Set(runs.map(r => r.contact_id).filter(Boolean))) as string[]
      const [deals, contacts] = await Promise.all([
        dealIds.length ? applyAccess(db.from('crm_deals').select('id, title').eq('user_id', ownerId).in('id', dealIds), access, 'deal') : Promise.resolve({ data: [] as { id: string; title: string }[] }),
        contactIds.length ? db.from('contacts').select('id, name, phone').eq('user_id', ownerId).in('id', contactIds) : Promise.resolve({ data: [] as { id: string; name: string | null; phone: string }[] }),
      ])
      const dMap = new Map((deals.data || []).map(d => [d.id, d.title]))
      const cMap = new Map((contacts.data || []).map(c => [c.id, contactLabel(c) || null]))
      const people = await activePeople(db, ownerId)
      return res.status(200).json({
        rule: { ...rule, actions: ((rule.actions || []) as RuleAction[]).map(a => withActivePerson(a, ownerId, people)) },
        runs: runs.map(r => ({ ...r, deal_title: r.deal_id ? dMap.get(r.deal_id as string) ?? null : null, contact_label: r.contact_id ? cMap.get(r.contact_id as string) ?? null : null })),
      })
    }

    if (req.method === 'DELETE') {
      check(await db.from('crm_automation_rules').delete().eq('id', id).eq('user_id', ownerId))
      return res.status(200).json({ ok: true })
    }

    const body = (req.body || {}) as Record<string, unknown>
    // Changing actions or conditions without the trigger keeps the current trigger.
    const parsed = sanitizeRule({ ...body, ...(body.trigger_config !== undefined && body.trigger === undefined ? { trigger: rule.trigger } : {}) }, true, rule as unknown as RuleInput)
    if (!parsed.ok) return fieldErrors(res, parsed.errors)
    const refErr = await checkRuleRefs(db, ownerId, parsed.rule)
    if (refErr.length) return fieldErrors(res, refErr)
    if (parsed.rule.actions?.some(a => a.type === 'enroll_sequence') && !ctx.plan.allow_sequences) {
      return res.status(403).json({ error: 'Your plan does not include follow-up sequences.', code: 'plan_feature', feature: 'allow_sequences', upgrade_required: true })
    }
    const patch: Record<string, unknown> = { ...parsed.rule, updated_at: new Date().toISOString() }
    const cfg = idleStart(parsed.rule, body.include_stuck, rule as unknown as RuleInput)
    if (cfg) patch.trigger_config = cfg
    if (parsed.rule.actions) {
      const people = await activePeople(db, ownerId)
      patch.actions = withWebhookSecrets(body.actions, parsed.rule.actions.map(a => withActivePerson(a, ownerId, people)), (rule.actions || []) as RuleAction[])
    }
    const row = check(await db.from('crm_automation_rules').update(patch).eq('id', id).eq('user_id', ownerId).select('*').single())
    return res.status(200).json({ rule: row })
  } catch (e) {
    return autoDbError(res, e, 'rule')
  }
}
