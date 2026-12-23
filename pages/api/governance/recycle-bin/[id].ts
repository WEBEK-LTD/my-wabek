import type { NextApiRequest, NextApiResponse } from 'next'
import { govFail, isUuid, requireGov } from '@/lib/governance/server'
import { RestoreError, purgeItem, restoreItem } from '@/lib/governance/recycle'
import { audit } from '@/lib/governance/audit'

// POST   /api/governance/recycle-bin/:id → restore { entity_type, entity_id, moved_to: { pipeline, stage } | null, complete }
//        complete: false = an older copy, made before linked records were kept with it
// DELETE /api/governance/recycle-bin/:id → delete the copy for good
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const c = await requireGov(req, res, { feature: 'allow_backups', adminOnly: true, methods: ['POST', 'DELETE'] })
  if (!c) return
  const id = req.query.id
  if (!isUuid(id)) return res.status(404).json({ error: 'Not found', code: 'not_found' })
  try {
    if (req.method === 'DELETE') {
      if (!(await purgeItem(c.ownerId, id))) return res.status(404).json({ error: 'Not found', code: 'not_found' })
      await audit(req, c.user, { action: 'delete', entity_type: 'recycle_bin', entity_id: id })
      return res.status(200).json({ ok: true })
    }
    const r = await restoreItem(c.ownerId, id, c.actorId)
    await audit(req, c.user, { action: 'restore', entity_type: r.entity_type, entity_id: r.entity_id })
    return res.status(200).json(r)
  } catch (e) {
    if (e instanceof RestoreError) return res.status(e.status).json({ error: e.message, code: e.code })
    return govFail(res, 'recycle-bin.item', e)
  }
}
