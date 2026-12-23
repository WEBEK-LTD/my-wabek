import { withCrm, bodyOf } from '@/lib/crm/api'
import { getPipeline, updatePipeline, deletePipeline } from '@/lib/crm/deals'
import { supabaseAdmin } from '@/lib/supabase'
import { recordScopeFor } from '@/lib/governance/scope'
import { audit } from '@/lib/governance/audit'
import { branchScope } from '@/lib/crm-branches/scope'

export const config = { maxDuration: 26 }

// GET    → { pipeline }
// PUT    { name?, currency?, is_default?, stages?: [{ id?, name, color, probability }], stage_moves?: { [removedStageId]: targetStageId } }
// DELETE → deletes the pipeline with its stages and deals (not the last one; 403 hidden_deals when the
//          caller cannot see every deal in it) → { success, deals }
export default withCrm(['GET', 'PUT', 'DELETE'], async (req, res, { ownerId, actorId, user }) => {
  const id = String(req.query.id || '')
  if (req.method === 'GET') return res.status(200).json({ pipeline: await getPipeline(ownerId, id) })
  if (req.method === 'PUT') return res.status(200).json({ pipeline: await updatePipeline(ownerId, id, bodyOf(req)) })
  const viewer = { scope: await recordScopeFor(user), branchScope: await branchScope(supabaseAdmin(), ownerId, user) }
  const { pipeline: p, deals } = await deletePipeline(ownerId, id, { actorId, viewer })
  await audit(req, user, {
    action: 'delete', entity_type: 'pipeline', entity_id: id, summary: p.name,
    before: { name: p.name, currency: p.currency, is_default: p.is_default, stages: (p.stages || []).map(s => s.name), deals },
  })
  return res.status(200).json({ success: true, deals })
})
