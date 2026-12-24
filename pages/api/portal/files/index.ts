import type { NextApiRequest, NextApiResponse } from 'next'
import { check, requirePortalAdmin, sendError, NotMigrated } from '@/lib/portal/server'
import { outOfScope } from '@/lib/governance/scope'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** GET /api/portal/files?contact_id=… — ids of this customer's files shown in their portal. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return res.status(405).json({ error: 'Method not allowed' }) }
  const ctx = await requirePortalAdmin(req, res)
  if (!ctx) return
  const cid = String(req.query.contact_id || '')
  if (!UUID_RE.test(cid)) return res.status(400).json({ error: 'contact_id required' })
  try {
    if (await outOfScope(ctx.user, 'contact', cid)) return res.status(404).json({ error: 'Not found' })
    const rows = check(await ctx.db.from('contact_files').select('id').eq('user_id', ctx.userId).eq('contact_id', cid).eq('shared_with_customer', true).limit(500)) as { id: string }[] | null
    return res.status(200).json({ available: ctx.allowed, shared: (rows || []).map(r => r.id) })
  } catch (e) {
    if (e instanceof NotMigrated) return res.status(200).json({ available: false, shared: [] })
    return sendError(res, e)
  }
}
