import type { NextApiRequest, NextApiResponse } from 'next'
import { requireArea, ibDbError, paging, str } from '@/lib/insights/server'
import { getAllowedInstances } from '@/lib/inbox-access'
import { applyContactAccess, innerContact, recordAccess } from '@/lib/governance/scope'

/**
 * GET /api/crm/insights/photos?status=&page&limit — customer photos and their catalog matches
 * (members limited to some numbers: the photos sent to those numbers).
 * → { photos: [{ ..., contact, products: { [id]: { id, name, price, currency, image_url, sku } } }], total, page, limit }
 */
const STATUSES = ['queued', 'processing', 'matched', 'no_match', 'not_product', 'failed', 'quota']

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireArea(req, res, 'insights', { feature: 'allow_photo_reco', methods: ['GET'] })
  if (!ctx) return
  const q = req.query as Record<string, unknown>
  const { page, limit, from, to } = paging(q, 20, 50)
  try {
    const allowed = await getAllowedInstances(ctx.db, ctx.user.actualUserId || ctx.ownerId, ctx.ownerId)
    const access = await recordAccess(ctx.user)
    let query = applyContactAccess(ctx.db.from('crm_photo_requests')
      .select(innerContact('id, contact_id, phone, media_url, mode, status, description, attributes, matches, replied_at, reply_error, error, created_at, contact:contacts(id, name, phone)', access), { count: 'exact' })
      .eq('user_id', ctx.ownerId), access, 'contact')
    if (allowed) query = query.in('instance_id', allowed)
    const status = str(q.status)
    if (STATUSES.includes(status)) query = query.eq('status', status)
    const { data: rows, error, count } = await query.order('created_at', { ascending: false }).range(from, to)
    if (error) throw error
    const data = rows as unknown as Record<string, unknown>[] | null
    const ids = Array.from(new Set((data || []).flatMap(r => (Array.isArray(r.matches) ? r.matches : []).map((m: { product_id: string }) => m.product_id))))
    const products: Record<string, unknown> = {}
    if (ids.length) {
      const { data: ps } = await ctx.db.from('commerce_products').select('id, name, price, currency, image_url, sku, is_active').eq('user_id', ctx.ownerId).in('id', ids.slice(0, 300))
      for (const p of ps || []) products[p.id as string] = p
    }
    return res.status(200).json({ photos: data || [], products, total: count || 0, page, limit })
  } catch (e) { return ibDbError(res, e, 'insights photos') }
}
