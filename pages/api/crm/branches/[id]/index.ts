import type { NextApiRequest, NextApiResponse } from 'next'
import { requireArea, ibDbError, bodyOf, isUuid } from '@/lib/insights/server'
import { autotagBranches, branchErrorStatus, setMembers, updateBranch } from '@/lib/crm-branches/server'
import { managedBranches } from '@/lib/crm-branches/scope'

/**
 * PATCH  /api/crm/branches/:id { any branch field, members?: [{ member_id, role: 'manager'|'member' }] } → { branch }
 *        Owner / team admins; a branch manager may edit their own branch (not its team).
 * DELETE /api/crm/branches/:id → { ok } (rows keep existing without a branch). Owner / team admins.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireArea(req, res, 'b2b', { feature: 'allow_branches', methods: ['PATCH', 'DELETE'] })
  if (!ctx) return
  const id = String(req.query.id || '')
  if (!isUuid(id)) return res.status(404).json({ error: 'Branch not found' })
  try {
    if (!ctx.isAdmin) {
      const managed = await managedBranches(ctx.db, ctx.ownerId, ctx.user)
      if (req.method === 'DELETE' || !managed?.includes(id)) return res.status(403).json({ error: 'You can only manage your own branches.', code: 'member_forbidden' })
    }
    if (req.method === 'DELETE') {
      const { data, error } = await ctx.db.from('crm_branches').delete().eq('id', id).eq('user_id', ctx.ownerId).select('id').maybeSingle()
      if (error) throw error
      return data ? res.status(200).json({ ok: true }) : res.status(404).json({ error: 'Branch not found' })
    }
    const b = bodyOf(req)
    const { members, ...fields } = b
    const branch = Object.keys(fields).length ? await updateBranch(ctx.db, ctx.ownerId, id, fields) : null
    if (branch?.instance_id) await autotagBranches(ctx.db, ctx.ownerId).catch(() => 0)
    if (Array.isArray(members) && ctx.isAdmin) {
      await setMembers(ctx.db, ctx.ownerId, id, (members as Array<Record<string, unknown>>).filter(m => isUuid(m?.member_id)).map(m => ({ member_id: String(m.member_id), role: m.role === 'manager' ? 'manager' : 'member' })))
    }
    return res.status(200).json({ branch, ok: true })
  } catch (e) {
    const m = branchErrorStatus(e)
    if (m) return res.status(m.status).json(m.body)
    return ibDbError(res, e, 'branch')
  }
}
