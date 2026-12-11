import type { NextApiRequest, NextApiResponse } from 'next'
import { requireDelivery, getSettings, saveSettings, sendError, isManager } from '@/lib/delivery/server'
import { DEFAULT_TEXTS, EDITABLE_TEXTS } from '@/lib/delivery/messaging'
import { allow, body } from '@/lib/delivery/api'

/**
 * GET /api/delivery/settings → { settings, defaults, instances, access }
 * PUT /api/delivery/settings   proof rules, customer messages, ETA, auto-assign (owner / team admin)
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allow(req, res, ['GET', 'PUT'])) return
  const ctx = await requireDelivery(req, res)
  if (!ctx) return
  try {
    if (req.method === 'PUT') {
      if (!isManager(ctx.user)) return res.status(403).json({ error: 'Only the account owner or a team admin can change delivery settings', code: 'member_forbidden' })
      await saveSettings(ctx.db, ctx.ownerId, body(req))
    }
    const [settings, inst] = await Promise.all([
      getSettings(ctx.db, ctx.ownerId),
      ctx.db.from('whatsapp_instances').select('id, name:display_name, phone_number, status').eq('user_id', ctx.ownerId).order('created_at'),
    ])
    const defaults = Object.fromEntries(EDITABLE_TEXTS.map(k => [k, DEFAULT_TEXTS[k]]))
    return res.status(200).json({ settings, defaults, instances: inst.data || [], access: ctx.access, can_manage: isManager(ctx.user) })
  } catch (e) { return sendError(res, e) }
}
