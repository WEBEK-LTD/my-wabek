import { withCrm, bodyOf } from '@/lib/crm/api'
import { getPipeline, updatePipeline, deletePipeline } from '@/lib/crm/deals'

// GET    → { pipeline }
// PUT    { name?, currency?, is_default?, stages?: [{ id?, name, color, probability }], stage_moves?: { [removedStageId]: targetStageId } }
// DELETE → deletes the pipeline with its stages and deals (not the last one)
export default withCrm(['GET', 'PUT', 'DELETE'], async (req, res, { ownerId }) => {
  const id = String(req.query.id || '')
  if (req.method === 'GET') return res.status(200).json({ pipeline: await getPipeline(ownerId, id) })
  if (req.method === 'PUT') return res.status(200).json({ pipeline: await updatePipeline(ownerId, id, bodyOf(req)) })
  await deletePipeline(ownerId, id)
  return res.status(200).json({ success: true })
})
