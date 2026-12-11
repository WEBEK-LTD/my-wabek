import { withCrmApi } from '@/lib/crm/api-v1'
import { listPipelines } from '@/lib/crm/deals'

// GET /api/v1/crm/pipelines   (crm:read) → { pipelines: [{ id, name, currency, is_default, position, stages: [{ id, name, position, color, probability }] }] }
export default withCrmApi(['GET'], async (_req, res, { ownerId }) => {
  const pipelines = await listPipelines(ownerId)
  return res.status(200).json({
    pipelines: pipelines.map(p => ({
      id: p.id, name: p.name, currency: p.currency, is_default: p.is_default, position: p.position,
      stages: (p.stages || []).map(s => ({ id: s.id, name: s.name, position: s.position, color: s.color, probability: s.probability })),
    })),
  })
})
