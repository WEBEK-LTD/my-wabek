import { withCrm, bodyOf } from '@/lib/crm/api'
import { listDeals, createDeal, parseDealFilters } from '@/lib/crm/deals'
import { recordScopeFor } from '@/lib/governance/scope'
import { audit } from '@/lib/governance/audit'
import { branchScope } from '@/lib/crm-branches/scope'
import { supabaseAdmin } from '@/lib/supabase'

// GET ?pipeline_id&stage_id&status=open|won|lost|all&owner_member_id=<id>|none&contact_id&conversation_id
//     &q&created_from&created_to&close_from&close_to (YYYY-MM-DD)&sort&order&limit(≤500)&offset
//     → { deals, total }
// POST { title, value?, currency?, pipeline_id?, stage_id?, probability?, expected_close_date?,
//        owner_member_id?, contact_id?, conversation_id?, source?, notes? } → { deal }   (max_open_deals)
export default withCrm(['GET', 'POST'], async (req, res, { ownerId, actorId, user }) => {
  // &company_id &branch=<id>|none; members assigned to branches see their branches only (crm/insights-b2b)
  if (req.method === 'GET') return res.status(200).json(await listDeals(ownerId, { ...parseDealFilters(req.query), branch_scope: await branchScope(supabaseAdmin(), ownerId, user) }, await recordScopeFor(user)))
  const body = bodyOf(req)
  const deal = await createDeal(ownerId, actorId, body, { source: body.conversation_id ? 'inbox' : 'manual' })
  await audit(req, user, { action: 'create', entity_type: 'deal', entity_id: deal.id, summary: deal.title })
  return res.status(201).json({ deal })
})
