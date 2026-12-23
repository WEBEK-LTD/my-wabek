// GET /api/field/labels/:batchId/pdf?layout=a4_3x8&part=1&outline=1&lang=en → printable label sheets (PDF),
// LABELS_PER_PART labels per part so each file stays small and quick to build.
import type { NextApiRequest, NextApiResponse } from 'next'
import { batchSerials, labelUrl } from '@/lib/field-team/serials'
import { LABELS_PER_PART, buildLabelSheet } from '@/lib/field-team/labels-pdf'
import { layoutById } from '@/lib/field-team/core/serials'
import { loadPdfFonts } from '@/lib/crm-support/contracts'
import { translate } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/field-team/labels'
import { HttpError, check, isUuid, requireField, sendError } from '@/lib/field-team/server'

export const config = { api: { responseLimit: '30mb' } }

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireField(req, res, 'labels', { write: false })
  if (!ctx) return
  const { db, ownerId } = ctx
  const id = String(req.query.id || '')
  try {
    if (!isUuid(id)) throw new HttpError(404, 'not_found', 'Batch not found')
    const batch = check(await db.from('warranty_serial_batches').select('id, name, label_layout, page:warranty_registration_pages(slug, product_name)').eq('id', id).eq('user_id', ownerId).maybeSingle()) as
      { id: string; name: string; label_layout: string; page: { slug: string; product_name: string } | { slug: string; product_name: string }[] | null } | null
    if (!batch) throw new HttpError(404, 'not_found', 'Batch not found')
    const page = Array.isArray(batch.page) ? batch.page[0] : batch.page
    if (!page) throw new HttpError(404, 'not_found', 'Registration page not found')
    const all = (await batchSerials(db, ownerId, id)).filter(s => req.query.all === '1' || s.status !== 'void')
    const parts = Math.max(1, Math.ceil(all.length / LABELS_PER_PART))
    const part = Math.max(1, parseInt(String(req.query.part || '1'), 10) || 1)
    const serials = all.slice((part - 1) * LABELS_PER_PART, part * LABELS_PER_PART)
    if (!serials.length) throw new HttpError(404, 'no_labels', all.length ? 'This part does not exist' : 'This batch has no labels to print')
    const lang = ['en', 'ar', 'fr', 'tr'].includes(String(req.query.lang)) ? String(req.query.lang) : 'en'
    const pdf = await buildLabelSheet({
      layout: layoutById(req.query.layout || batch.label_layout).id, product: page.product_name, caption: translate(messages, lang, 'label_caption'),
      items: serials.map(s => ({ serial: s.serial, url: labelUrl(page.slug, s.serial) })), fonts: await loadPdfFonts(),
      title: `${page.product_name} — ${batch.name}`, outline: req.query.outline === '1',
    })
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `${req.query.download === '1' ? 'attachment' : 'inline'}; filename="labels-${id.slice(0, 8)}${parts > 1 ? `-${part}` : ''}.pdf"`)
    res.setHeader('X-Label-Parts', String(parts))
    res.setHeader('Cache-Control', 'private, no-store')
    return res.status(200).send(Buffer.from(pdf))
  } catch (e) {
    return sendError(res, e, 'field/labels/pdf')
  }
}
