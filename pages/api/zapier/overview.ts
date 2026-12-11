import type { NextApiRequest, NextApiResponse } from 'next'
import { requireChannels, chDbError } from '@/lib/channels/plan'
import { listRestHooks } from '@/lib/automation-hooks/hooks'
import { ACTIONS, TRIGGERS } from '@/lib/automation-hooks/catalog'
import { appBaseUrl } from '@/lib/email'

// GET /api/zapier/overview — dashboard: plan flags, API base URL, the REST-hook
// subscriptions made by Zapier / Make, and the trigger / action catalog.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireChannels(req, res, { area: 'integrations', feature: ['allow_zapier_make', 'allow_google_sheets'] })
  if (!ctx) return
  const zapier = ctx.plan.features.allow_zapier_make
  try {
    const hooks = zapier ? await listRestHooks(ctx.db, ctx.ownerId) : []
    return res.status(200).json({
      plan: { zapier, sheets: ctx.plan.features.allow_google_sheets, max_sheets_syncs: ctx.plan.limits.max_sheets_syncs },
      base_url: appBaseUrl(),
      hooks: hooks.map(h => {
        let host = ''
        try { host = new URL(h.target_url).host } catch { /* shown as unknown */ }
        const { target_url: _u, ...rest } = h
        return { ...rest, target_host: host }
      }),
      triggers: TRIGGERS.map(t => ({ key: t.key, requires: t.requires })),
      actions: ACTIONS.map(a => ({ key: a.key, method: a.method, path: a.path, scope: a.scope })),
    })
  } catch (e) {
    return chDbError(res, e, 'zapier overview')
  }
}
