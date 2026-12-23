import type { NextApiRequest, NextApiResponse } from 'next'
import { requireChannels, chDbError } from '@/lib/channels/plan'
import { unsubscribeHook } from '@/lib/automation-hooks/hooks'
import { invalidateWebhookCache, resumeDeliveries } from '@/lib/outgoing-webhooks'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// PUT    /api/zapier/hooks { id, is_active }  pause / resume a Zapier / Make subscription
// DELETE /api/zapier/hooks?id=                 remove it (the Zap stops receiving data)
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'PUT' && req.method !== 'DELETE') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireChannels(req, res, { area: 'integrations', feature: 'allow_zapier_make', write: true })
  if (!ctx) return
  const id = String(req.method === 'DELETE' ? req.query.id : req.body?.id || '')
  if (!UUID_RE.test(id)) return res.status(400).json({ error: 'Invalid id', code: 'invalid_id' })
  try {
    if (req.method === 'DELETE') {
      if (!(await unsubscribeHook(ctx.ownerId, id))) return res.status(404).json({ error: 'Subscription not found' })
      return res.status(200).json({ deleted: true })
    }
    const active = req.body?.is_active
    if (typeof active !== 'boolean') return res.status(400).json({ error: 'is_active must be a boolean' })
    const { data, error } = await ctx.db.from('zapier_hooks')
      .update(active ? { is_active: true, failure_count: 0, last_error: null } : { is_active: false })
      .eq('id', id).eq('user_id', ctx.ownerId).neq('source', 'manual').select('id, is_active').maybeSingle()
    if (error) throw error
    if (!data) return res.status(404).json({ error: 'Subscription not found' })
    invalidateWebhookCache(ctx.ownerId)
    if (active) await resumeDeliveries(id)
    return res.status(200).json({ hook: data })
  } catch (e) {
    return chDbError(res, e, 'zapier hooks')
  }
}
