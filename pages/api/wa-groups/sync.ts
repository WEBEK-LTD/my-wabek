import type { NextApiRequest, NextApiResponse } from 'next'
import { chDbError, requireChannels } from '@/lib/channels/plan'
import { syncGroups, usableInstance } from '@/lib/wa-groups/server'
import { isWaServerError, waServerError } from '@/lib/wa-groups/api'

// POST /api/wa-groups/sync { instance_id } — re-reads the number's groups from WhatsApp.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireChannels(req, res, { area: 'channels', feature: 'allow_wa_groups', write: true })
  if (!ctx) return
  try {
    const inst = await usableInstance(ctx.db, ctx.ownerId, ctx.actorId, req.body?.instance_id)
    if (!inst) return res.status(404).json({ error: 'Number not found', code: 'instance_not_found' })
    if (inst.status !== 'connected') return res.status(409).json({ error: 'This number is not connected', code: 'not_connected' })
    let r
    try { r = await syncGroups(ctx.db, ctx.ownerId, inst.id) } catch (e) {
      return isWaServerError(e) ? waServerError(res, e) : chDbError(res, e, 'sync')
    }
    return res.status(200).json({ ok: true, ...r })
  } catch (e) {
    return chDbError(res, e, 'sync')
  }
}
