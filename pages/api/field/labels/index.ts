// GET  /api/field/labels?days=30&page_id= → registration pages (with serial mode), batches, scan analytics, plan usage
// POST /api/field/labels { page_id, name, quantity, prefix?, layout?, notes? } → new batch of unique serials
import type { NextApiRequest, NextApiResponse } from 'next'
import { createBatch, scanAnalytics } from '@/lib/field-team/serials'
import { cleanPrefix, layoutById } from '@/lib/field-team/core/serials'
import { addUsage, badRequest, body, check, isUuid, planLimitError, requireField, sendError, str, underLimit, usageThisMonth } from '@/lib/field-team/server'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireField(req, res, 'labels')
  if (!ctx) return
  const { db, ownerId } = ctx
  try {
    if (req.method === 'GET') {
      const days = [7, 30, 90, 365].includes(Number(req.query.days)) ? Number(req.query.days) : 30
      const pageId = isUuid(req.query.page_id) ? String(req.query.page_id) : null
      const [pages, batches, usage, analytics] = await Promise.all([
        db.from('warranty_registration_pages').select('id, slug, title, product_name, warranty_months, ask_serial, serial_mode, is_active, registrations').eq('user_id', ownerId).order('created_at'),
        db.from('warranty_serial_batches').select('id, page_id, name, prefix, quantity, label_layout, notes, created_at').eq('user_id', ownerId).order('created_at', { ascending: false }).limit(200),
        usageThisMonth(db, ownerId),
        scanAnalytics(db, ownerId, days, pageId),
      ])
      const list = (check(batches) || []) as { id: string }[]
      // Per batch: registered / scanned counts.
      const stats = new Map<string, { registered: number; scanned: number }>()
      for (const b of list) {
        const [{ count: reg }, { count: scanned }] = await Promise.all([
          db.from('warranty_serials').select('id', { count: 'exact', head: true }).eq('batch_id', b.id).eq('status', 'registered'),
          db.from('warranty_serials').select('id', { count: 'exact', head: true }).eq('batch_id', b.id).gt('scans', 0),
        ])
        stats.set(b.id, { registered: reg || 0, scanned: scanned || 0 })
      }
      return res.status(200).json({
        pages: check(pages) || [], batches: list.map(b => ({ ...b, ...(stats.get(b.id) || { registered: 0, scanned: 0 }) })),
        analytics, days, plan: { limit: ctx.access.limits.labels, used: usage.serials },
      })
    }
    if (req.method === 'POST') {
      const b = body(req)
      if (!isUuid(b.page_id)) throw badRequest('invalid_page', 'Choose a registration page', 'page_id')
      const { data: page } = await db.from('warranty_registration_pages').select('id').eq('id', b.page_id).eq('user_id', ownerId).eq('is_active', true).maybeSingle()
      if (!page) throw badRequest('invalid_page', 'Choose a registration page', 'page_id')
      const name = str(b.name, 120)
      if (!name) throw badRequest('invalid_name', 'Name is required', 'name')
      const qty = Number(b.quantity)
      if (!Number.isInteger(qty) || qty < 1 || qty > 5000) throw badRequest('invalid_quantity', 'Quantity is 1 to 5,000', 'quantity')
      const usage = await usageThisMonth(db, ownerId)
      const limit = ctx.access.limits.labels
      if (limit >= 0 && usage.serials + qty > limit) return res.status(403).json({ ...planLimitError('labels', limit), remaining: Math.max(0, limit - usage.serials) })
      if (!underLimit(limit, usage.serials)) return res.status(403).json(planLimitError('labels', limit))
      const batch = await createBatch(db, {
        ownerId, pageId: b.page_id, name, prefix: cleanPrefix(b.prefix), quantity: qty, layout: layoutById(b.layout).id, notes: str(b.notes, 500), actorId: ctx.actorId,
      })
      await addUsage(db, ownerId, 'serials', qty)
      return res.status(201).json({ batch })
    }
    return res.status(405).json({ error: 'Method not allowed' })
  } catch (e) {
    return sendError(res, e, 'field/labels')
  }
}
