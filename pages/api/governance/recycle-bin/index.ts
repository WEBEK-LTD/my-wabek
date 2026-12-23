import type { NextApiRequest, NextApiResponse } from 'next'
import { accountPeople, govFail, requireGov } from '@/lib/governance/server'
import { listBin } from '@/lib/governance/recycle'
import type { BinEntity } from '@/lib/governance/audit'

// GET /api/governance/recycle-bin?type=deal|contact|task|ticket&page → { items, total, page, limit, people }
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const c = await requireGov(req, res, { feature: 'allow_backups', adminOnly: true, methods: ['GET'] })
  if (!c) return
  const t = String(req.query.type || '')
  const entity = (['deal', 'contact', 'task', 'ticket'] as const).includes(t as BinEntity) ? t as BinEntity : null
  try {
    const [bin, people] = await Promise.all([listBin(c.ownerId, { entity, page: parseInt(String(req.query.page || '1'), 10) || 1 }), accountPeople(c.ownerId)])
    return res.status(200).json({ ...bin, people })
  } catch (e) {
    return govFail(res, 'recycle-bin', e)
  }
}
