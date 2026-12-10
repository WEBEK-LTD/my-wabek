import type { NextApiRequest, NextApiResponse } from 'next'
import { VIEW_SORTS, parseCrmFilter } from '@/lib/crm/core'
import { underLimit } from '@/lib/crm/contacts-plan'
import { crmDbError, requireCrm } from '@/lib/crm/server'

/**
 * GET  /api/crm/views → { views, limit }   (saved filters of the customers list, shared by the team)
 * POST /api/crm/views { name, filters, sort } → { view }   plan: max_crm_saved_views
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireCrm(req, res)
  if (!ctx) return
  const { db, ownerId } = ctx
  if (req.method === 'GET') {
    const { data, error } = await db.from('crm_saved_views').select('*').eq('user_id', ownerId).order('position').order('created_at')
    if (error) return crmDbError(res, error, 'views list')
    return res.status(200).json({ views: data || [], limit: ctx.plan.max_crm_saved_views })
  }
  const b = (req.body || {}) as Record<string, unknown>
  const name = typeof b.name === 'string' ? b.name.trim().slice(0, 60) : ''
  if (!name) return res.status(400).json({ error: 'Name is required', code: 'invalid_name' })
  const sort = (VIEW_SORTS as readonly unknown[]).includes(b.sort) ? (b.sort as string) : 'created_desc'
  const filters = parseCrmFilter((b.filters && typeof b.filters === 'object' ? b.filters : {}) as Record<string, unknown>)
  const { count, error: cErr } = await db.from('crm_saved_views').select('id', { count: 'exact', head: true }).eq('user_id', ownerId)
  if (cErr) return crmDbError(res, cErr, 'views count')
  if (!underLimit(count || 0, ctx.plan.max_crm_saved_views)) {
    return res.status(403).json({ error: 'Saved views limit reached for your plan. Upgrade to save more.', code: 'plan_limit', upgrade_required: true, limit: ctx.plan.max_crm_saved_views })
  }
  const { data, error } = await db.from('crm_saved_views').insert({ user_id: ownerId, created_by: ctx.actorId, name, filters, sort, position: count || 0 }).select().single()
  if (error) return crmDbError(res, error, 'view create')
  return res.status(201).json({ view: data })
}
