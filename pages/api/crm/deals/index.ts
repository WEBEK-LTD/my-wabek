import { withCrm, bodyOf } from '@/lib/crm/api'
import { listDeals, createDeal, parseDealFilters } from '@/lib/crm/deals'
import { recordAccess } from '@/lib/governance/scope'
import { audit } from '@/lib/governance/audit'

// GET ?pipeline_id&stage_id&status=open|won|lost|all&owner_member_id=<id>|none&contact_id&conversation_id
//     &q&created_from&created_to&close_from&close_to (YYYY-MM-DD)&sort&order&limit(≤500)&offset
//     → { deals, total }; with &sums=1 also { sums: [{ stage_id, currency, count, value, weighted }] } of all
//       deals the filter names and { no_deals } (nothing in this pipeline, whatever its status)
// POST { title, value?, currency?, pipeline_id?, stage_id?, probability?, expected_close_date?,
//        owner_member_id?, contact_id?, conversation_id?, source?, notes? } → { deal }   (max_open_deals)
export default withCrm(['GET', 'POST'], async (req, res, { ownerId, actorId, user }) => {
  const access = await recordAccess(user)
  // &company_id &branch=<id>|none
  if (req.method === 'GET') return res.status(200).json(await listDeals(ownerId, parseDealFilters(req.query), access, { sums: req.query.sums === '1' }))
  const body = bodyOf(req)
  const deal = await createDeal(ownerId, actorId, body, { source: body.conversation_id ? 'inbox' : 'manual', access })
  await audit(req, user, { action: 'create', entity_type: 'deal', entity_id: deal.id, summary: deal.title })
  return res.status(201).json({ deal })
})
