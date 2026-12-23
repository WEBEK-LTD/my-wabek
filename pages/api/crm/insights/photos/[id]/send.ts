import type { NextApiRequest, NextApiResponse } from 'next'
import { requireArea, ibDbError, bodyOf, isUuid, uuidList } from '@/lib/insights/server'
import { sendProductCards } from '@/lib/insights/photo'
import { memberMayUseInstance } from '@/lib/inbox-access'
import { outOfScope } from '@/lib/governance/scope'

// POST /api/crm/insights/photos/:id/send { product_ids: [] (≤ 5) } → { ok, sent, mode } — product cards to the customer who sent the photo.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireArea(req, res, 'insights', { feature: 'allow_photo_reco', methods: ['POST'] })
  if (!ctx) return
  const id = String(req.query.id || '')
  if (!isUuid(id)) return res.status(404).json({ error: 'Not found' })
  const productIds = uuidList(bodyOf(req).product_ids, 5)
  if (!productIds.length) return res.status(400).json({ error: 'Choose at least one product', code: 'no_products' })
  try {
    const { data: photo, error } = await ctx.db.from('crm_photo_requests').select('id, phone, contact_id, instance_id').eq('id', id).eq('user_id', ctx.ownerId).maybeSingle()
    if (error) throw error
    if (!photo || await outOfScope(ctx.user, 'contact', photo.contact_id)) return res.status(404).json({ error: 'Not found' })
    if (photo.instance_id && ctx.user.actualUserId && !(await memberMayUseInstance(ctx.db, ctx.user, photo.instance_id as string))) {
      return res.status(403).json({ error: 'You cannot send from this number', code: 'member_forbidden' })
    }
    const r = await sendProductCards({
      ownerId: ctx.ownerId, phone: photo.phone as string, productIds, instanceId: photo.instance_id as string | null,
      contactId: photo.contact_id as string | null, sentBy: ctx.user.actualUserId || undefined,
    })
    if (!r.ok) {
      const status = r.error === 'outside_window' ? 409 : r.error === 'not_found' ? 404 : 502
      return res.status(status).json({ error: r.error === 'outside_window' ? 'The customer has not written in the last 24 hours.' : 'The products could not be sent', code: r.error || 'send_failed' })
    }
    await ctx.db.from('crm_photo_requests').update({ replied_at: new Date().toISOString(), reply_error: null, updated_at: new Date().toISOString() }).eq('id', id)
    return res.status(200).json(r)
  } catch (e) { return ibDbError(res, e, 'insights photo send') }
}
