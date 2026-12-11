import type { NextApiRequest, NextApiResponse } from 'next'
import { govFail, isUuid, requireGov } from '@/lib/governance/server'
import { backupDownloadUrl, deleteBackup } from '@/lib/governance/backup'
import { audit } from '@/lib/governance/audit'

// GET    /api/governance/backups/:id → { url } (signed, 5 minutes)
// DELETE /api/governance/backups/:id
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const c = await requireGov(req, res, { feature: 'allow_backups', adminOnly: true, methods: ['GET', 'DELETE'] })
  if (!c) return
  const id = req.query.id
  if (!isUuid(id)) return res.status(404).json({ error: 'Backup not found', code: 'not_found' })
  try {
    if (req.method === 'DELETE') {
      if (!(await deleteBackup(c.ownerId, id))) return res.status(404).json({ error: 'Backup not found', code: 'not_found' })
      await audit(req, c.user, { action: 'delete', entity_type: 'backup', entity_id: id })
      return res.status(200).json({ ok: true })
    }
    const url = await backupDownloadUrl(c.ownerId, id)
    if (!url) return res.status(404).json({ error: 'Backup not found', code: 'not_found' })
    await audit(req, c.user, { action: 'download', entity_type: 'backup', entity_id: id })
    return res.status(200).json({ url })
  } catch (e) {
    return govFail(res, 'backups.item', e)
  }
}
