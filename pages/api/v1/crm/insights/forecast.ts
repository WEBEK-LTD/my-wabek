import { withIbApi } from '@/lib/insights/v1'
import { latestRun } from '@/lib/insights/compute'

// GET /api/v1/crm/insights/forecast (crm:read) → { computed_at, currency, forecast: { month, total, low, high, parts, counts, trend, drivers }, churn: { low, medium, high }, segments }
export default withIbApi('insights', 'allow_churn_forecast', ['GET'], async (_req, res, ctx) => {
  const run = await latestRun(ctx.ownerId)
  if (!run) return res.status(404).json({ error: 'Insights have not been computed yet. Open Customer insights in the dashboard once.', code: 'not_computed' })
  return res.status(200).json({ computed_at: run.created_at, currency: run.currency, forecast: run.forecast, churn: run.stats.churn || null, segments: run.segments })
})
