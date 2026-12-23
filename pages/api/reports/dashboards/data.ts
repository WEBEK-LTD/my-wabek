import type { NextApiRequest, NextApiResponse } from 'next'
import { allow, requireReports, sendError } from '@/lib/reports/server'
import { sanitizeWidgets } from '@/lib/reports/core/widgets'
import { widgetResults } from '@/lib/reports/widget-data'
import { recordAccess } from '@/lib/governance/scope'

/** POST /api/reports/dashboards/data { widgets: Widget[] } → { results: { [widgetId]: … } } (read-only). */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allow(req, res, ['POST'])) return
  const ctx = await requireReports(req, res, 'dashboards', { write: false })
  if (!ctx) return
  try {
    const widgets = sanitizeWidgets((req.body as { widgets?: unknown })?.widgets)
    return res.status(200).json({ results: await widgetResults(ctx.db, ctx.ownerId, widgets, ctx.access.advanced, await recordAccess(ctx.user)) })
  } catch (e) { return sendError(res, e) }
}
