// GET    /api/field/labels/:batchId?format=csv → serials of a batch (JSON, or CSV for a printing house)
// DELETE /api/field/labels/:batchId → void the batch's unused serials (registered ones stay valid)
import type { NextApiRequest, NextApiResponse } from 'next'
import { batchSerials, labelUrl } from '@/lib/field-team/serials'
import { HttpError, check, isUuid, requireField, sendError } from '@/lib/field-team/server'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireField(req, res, 'labels')
  if (!ctx) return
  const { db, ownerId } = ctx
  const id = String(req.query.id || '')
  try {
    if (!isUuid(id)) throw new HttpError(404, 'not_found', 'Batch not found')
    const batch = check(await db.from('warranty_serial_batches').select('id, name, page:warranty_registration_pages(slug, product_name)').eq('id', id).eq('user_id', ownerId).maybeSingle()) as
      { id: string; name: string; page: { slug: string; product_name: string } | { slug: string; product_name: string }[] | null } | null
    if (!batch) throw new HttpError(404, 'not_found', 'Batch not found')
    const page = Array.isArray(batch.page) ? batch.page[0] : batch.page
    if (req.method === 'GET') {
      const serials = await batchSerials(db, ownerId, id)
      if (req.query.format === 'csv') {
        const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`
        const lines = ['serial,url,status,scans,registered_at', ...serials.map(s => [s.serial, labelUrl(page?.slug || '', s.serial), s.status, s.scans, s.registered_at || ''].map(esc).join(','))]
        res.setHeader('Content-Type', 'text/csv; charset=utf-8')
        res.setHeader('Content-Disposition', `attachment; filename="serials-${id.slice(0, 8)}.csv"`)
        return res.status(200).send('﻿' + lines.join('\r\n'))
      }
      return res.status(200).json({ batch: { id: batch.id, name: batch.name }, serials: serials.slice(0, 5000) })
    }
    if (req.method === 'DELETE') {
      const r = await db.from('warranty_serials').update({ status: 'void' }).eq('user_id', ownerId).eq('batch_id', id).eq('status', 'unused').select('id')
      check(r)
      return res.status(200).json({ ok: true, voided: r.data?.length || 0 })
    }
    return res.status(405).json({ error: 'Method not allowed' })
  } catch (e) {
    return sendError(res, e, 'field/labels')
  }
}
