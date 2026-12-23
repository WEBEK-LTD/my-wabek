import { withCrm, bodyOf } from '@/lib/crm/api'
import { listPipelines, createPipeline, reorderPipelines, dealCounts } from '@/lib/crm/deals'
import { supabaseAdmin } from '@/lib/supabase'
import { memberCan } from '@/lib/auth'
import { recordScopeFor } from '@/lib/governance/scope'
import { recycleBinDays } from '@/lib/governance/audit'
import { branchScope } from '@/lib/crm-branches/scope'

// GET [?counts=1]         → { pipelines } (with ordered stages; the default one is seeded on first use;
//                           counts=1 adds stages[].deal_count = deals of any status in the stage, and for
//                           people who may change pipelines hidden_deals and bin_days, see below)
// POST { name, currency?, stages?: [{ name, color, probability }] } → { pipeline }   (max_pipelines)
// PUT  { ids: [...] }     → reorder pipelines
export default withCrm(['GET', 'POST', 'PUT'], async (req, res, { ownerId, user }) => {
  if (req.method === 'GET') {
    const pipelines = await listPipelines(ownerId)
    if (req.query.counts !== '1') return res.status(200).json({ pipelines })
    // Removing a stage or a pipeline concerns every deal in it, so whoever may do that gets the
    // full numbers; for others they follow the record scope (#99) and branch scope (#98), like the deal list.
    const viewer = { scope: await recordScopeFor(user), branchScope: await branchScope(supabaseAdmin(), ownerId, user) }
    const manages = memberCan(user, 'crm', 'PUT')
    const counts = await dealCounts(ownerId, 'stage_id', pipelines.flatMap(p => (p.stages || []).map(s => s.id)), manages ? {} : viewer)
    const seen = manages && (viewer.scope.mode !== 'all' || viewer.branchScope) ? await dealCounts(ownerId, 'pipeline_id', pipelines.map(p => p.id), viewer) : null
    const bin_days = manages ? await recycleBinDays(ownerId) : null
    return res.status(200).json({
      pipelines: pipelines.map(p => {
        const stages = (p.stages || []).map(s => ({ ...s, deal_count: counts[s.id] }))
        if (!manages) return { ...p, stages }
        // hidden_deals: deals of others the caller cannot see (then only an owner / admin may delete the pipeline);
        // bin_days: how long its deals can be restored after a deletion, null = they are gone for good.
        return { ...p, stages, hidden_deals: seen ? Math.max(0, stages.reduce((n, s) => n + s.deal_count, 0) - seen[p.id]) : 0, bin_days }
      }),
    })
  }
  if (req.method === 'POST') return res.status(201).json({ pipeline: await createPipeline(ownerId, bodyOf(req)) })
  await reorderPipelines(ownerId, bodyOf(req).ids)
  return res.status(200).json({ pipelines: await listPipelines(ownerId) })
})
