import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAutomation, autoDbError, check, qstr } from '@/lib/crm-automation/server'
import { applyAccess, applyScope, branchContact, recordAccess } from '@/lib/governance/scope'
import { applyBranch } from '@/lib/crm-branches/scope'
import { contactLabel } from '@/lib/channels/phone-display'

// GET /api/crm/automation/assignments?before= — recent automatic assignments (50 per page)
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireAutomation(req, res)
  if (!ctx) return
  const { db, ownerId } = ctx
  try {
    const access = await recordAccess(ctx.user)
    let q = applyScope(db.from('crm_assignment_log').select(branchContact('id, conversation_id, deal_id, contact_id, member_id, from_member_id, reason, rule_id, created_at', access)).eq('user_id', ownerId), access.scope, ['member_id'])
    q = applyBranch(q, access.branches, null, 'contacts.branch_id')
    const before = qstr(req.query.before)
    if (before && !Number.isNaN(Date.parse(before))) q = q.lt('created_at', new Date(before).toISOString())
    const rows = (check(await q.order('created_at', { ascending: false }).limit(50)) || []) as unknown as Record<string, unknown>[]
    const contactIds = Array.from(new Set(rows.map(r => r.contact_id).filter(Boolean))) as string[]
    const dealIds = Array.from(new Set(rows.map(r => r.deal_id).filter(Boolean))) as string[]
    const ruleIds = Array.from(new Set(rows.map(r => r.rule_id).filter(Boolean))) as string[]
    const [contacts, deals, rules] = await Promise.all([
      contactIds.length ? db.from('contacts').select('id, name, phone').eq('user_id', ownerId).in('id', contactIds) : Promise.resolve({ data: [] as Record<string, unknown>[] }),
      dealIds.length ? applyAccess(db.from('crm_deals').select('id, title').eq('user_id', ownerId).in('id', dealIds), access, 'deal') : Promise.resolve({ data: [] as Record<string, unknown>[] }),
      ruleIds.length ? db.from('crm_routing_rules').select('id, name').eq('user_id', ownerId).in('id', ruleIds) : Promise.resolve({ data: [] as Record<string, unknown>[] }),
    ])
    const c = new Map((contacts.data || []).map(x => [x.id as string, contactLabel(x as { name?: string | null; phone?: string | null }) || null]))
    const d = new Map((deals.data || []).map(x => [x.id as string, x.title as string]))
    const r = new Map((rules.data || []).map(x => [x.id as string, x.name as string]))
    return res.status(200).json({
      items: rows.map(x => ({ ...x, contact_label: x.contact_id ? c.get(x.contact_id as string) ?? null : null, deal_title: x.deal_id ? d.get(x.deal_id as string) ?? null : null, rule_name: x.rule_id ? r.get(x.rule_id as string) ?? null : null })),
    })
  } catch (e) {
    return autoDbError(res, e, 'assignments')
  }
}
