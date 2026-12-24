import type { NextApiRequest, NextApiResponse } from 'next'
import { parseCrmFilter, VIEW_SORTS, type ViewSort } from '@/lib/crm/core'
import { CRM_LIST_COLUMNS, applyCrmFilter, orderCrm } from '@/lib/crm/query'
import { totalPastEnd } from '@/lib/contacts-query'
import { crmDbError, requireCrm, str, withFieldFormat } from '@/lib/crm/server'
import { applyAccess, recordAccess } from '@/lib/governance/scope'

/**
 * GET /api/crm/customers — the CRM customers list.
 *   ?search&tags&status&lifecycle=a,b&source=a,b&owner=<uuid|none|me>
 *   &score_min&score_max&field_key&field_op&field_value
 *   &sort=created_desc|created_asc|name_asc|score_desc|updated_desc&page&limit (≤ 200)
 * → { contacts, total, page, limit }
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireCrm(req, res)
  if (!ctx) return
  const q = { ...req.query } as Record<string, unknown>
  if (str(q.owner) === 'me') q.owner = ctx.actorId
  const sortRaw = str(req.query.sort)
  const sort: ViewSort = (VIEW_SORTS as readonly string[]).includes(sortRaw) ? (sortRaw as ViewSort) : 'created_desc'
  const page = Math.max(1, parseInt(str(req.query.page) || '1', 10) || 1)
  const limit = Math.min(Math.max(1, parseInt(str(req.query.limit) || '50', 10) || 50), 200)
  const from = (page - 1) * limit

  let filter
  try { filter = await withFieldFormat(ctx.db, ctx.ownerId, parseCrmFilter(q)) } catch (e) { return crmDbError(res, e, 'contacts list') }
  const { data, error, count } = await orderCrm(
    applyAccess(applyCrmFilter(ctx.db.from('contacts').select(CRM_LIST_COLUMNS, { count: 'exact' }), ctx.ownerId, filter), await recordAccess(ctx.user), 'contact'), sort,
  ).range(from, from + limit - 1)
  const past = totalPastEnd(error)
  if (past !== null) return res.status(200).json({ contacts: [], total: past, page, limit })
  if (error) return crmDbError(res, error, 'contacts list')
  return res.status(200).json({ contacts: data || [], total: count || 0, page, limit })
}
