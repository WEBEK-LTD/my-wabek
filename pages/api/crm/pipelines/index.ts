import { withCrm, bodyOf } from '@/lib/crm/api'
import { listPipelines, createPipeline, reorderPipelines, stageDealCounts } from '@/lib/crm/deals'
import { supabaseAdmin } from '@/lib/supabase'
import { recordScopeFor } from '@/lib/governance/scope'
import { branchScope } from '@/lib/crm-branches/scope'

// GET [?counts=1]         → { pipelines } (with ordered stages; the default one is seeded on first use;
//                           counts=1 adds stages[].deal_count = deals of any status in the stage)
// POST { name, currency?, stages?: [{ name, color, probability }] } → { pipeline }   (max_pipelines)
// PUT  { ids: [...] }     → reorder pipelines
export default withCrm(['GET', 'POST', 'PUT'], async (req, res, { ownerId, user }) => {
  if (req.method === 'GET') {
    const pipelines = await listPipelines(ownerId)
    if (req.query.counts !== '1') return res.status(200).json({ pipelines })
    // Counts follow the caller's record scope (#99) and branch scope (#98), like the deal list.
    const counts = await stageDealCounts(ownerId, pipelines.flatMap(p => (p.stages || []).map(s => s.id)), {
      scope: await recordScopeFor(user), branchScope: await branchScope(supabaseAdmin(), ownerId, user),
    })
    return res.status(200).json({ pipelines: pipelines.map(p => ({ ...p, stages: (p.stages || []).map(s => ({ ...s, deal_count: counts[s.id] || 0 })) })) })
  }
  if (req.method === 'POST') return res.status(201).json({ pipeline: await createPipeline(ownerId, bodyOf(req)) })
  await reorderPipelines(ownerId, bodyOf(req).ids)
  return res.status(200).json({ pipelines: await listPipelines(ownerId) })
})
