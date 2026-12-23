import { withCrmApi } from '@/lib/crm/api-v1'
import { listDeals, createDeal, parseDealFilters, serializeDeal } from '@/lib/crm/deals'
import { apiRecordAccess } from '@/lib/governance/scope'

// GET  /api/v1/crm/deals   (crm:read)  → { deals, total, limit, offset }
//      ?pipeline_id &stage_id &status=open|won|lost|all &owner_member_id &contact_id &conversation_id
//      &q &created_from &created_to &close_from &close_to (YYYY-MM-DD) &sort &order &limit (≤500) &offset
// POST /api/v1/crm/deals   (crm:write) → 201 { deal }   fires deal.created
export default withCrmApi(['GET', 'POST'], async (req, res, { ownerId, actorId, body, auth }) => {
  const access = await apiRecordAccess(auth)
  if (req.method === 'GET') {
    const f = parseDealFilters(req.query)
    const limit = f.limit || 100
    const offset = f.offset || 0
    const { deals, total } = await listDeals(ownerId, { status: 'all', sort: 'created_at', order: 'desc', ...f, limit, offset }, access)
    return res.status(200).json({ deals: deals.map(serializeDeal), total, limit, offset })
  }
  const deal = await createDeal(ownerId, actorId, body, { source: 'api', access })
  return res.status(201).json({ deal: serializeDeal(deal) })
})
