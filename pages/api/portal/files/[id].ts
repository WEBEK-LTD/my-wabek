import type { NextApiRequest, NextApiResponse } from 'next'
import { check, planLocked, requirePortalAdmin, sendError } from '@/lib/portal/server'
import { outOfScope } from '@/lib/governance/scope'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** PATCH /api/portal/files/:id { shared } — show / hide a customer file in their portal (portal: edit). */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'PATCH') { res.setHeader('Allow', 'PATCH'); return res.status(405).json({ error: 'Method not allowed' }) }
  const ctx = await requirePortalAdmin(req, res)
  if (!ctx) return
  if (!ctx.allowed) return planLocked(res)
  const id = String(req.query.id || '')
  if (!UUID_RE.test(id)) return res.status(404).json({ error: 'Not found' })
  const shared = (req.body || {}).shared === true
  try {
    const { data: file } = await ctx.db.from('contact_files').select('contact_id').eq('user_id', ctx.userId).eq('id', id).maybeSingle()
    if (file && await outOfScope(ctx.user, 'contact', file.contact_id)) return res.status(404).json({ error: 'Not found' })
    const rows = check(await ctx.db.from('contact_files').update({ shared_with_customer: shared }).eq('user_id', ctx.userId).eq('id', id).select('id')) as { id: string }[] | null
    if (!rows?.length) return res.status(404).json({ error: 'Not found' })
    return res.status(200).json({ id, shared })
  } catch (e) {
    return sendError(res, e)
  }
}
