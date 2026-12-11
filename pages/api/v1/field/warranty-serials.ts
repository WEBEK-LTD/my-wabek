// Public API — printed warranty serials (#118).
//   GET /api/v1/field/warranty-serials?serial=AB-XXXXXXXX-C   (crm:read) → status of one serial (unused / registered / void) and its batch
import type { NextApiRequest, NextApiResponse } from 'next'
import { requireFieldApi } from '@/lib/field-team/v1'
import { normalizeSerial } from '@/lib/field-team/core/serials'
import { badRequest, check, sendError } from '@/lib/field-team/server'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'OPTIONS') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireFieldApi(req, res, 'labels')
  if (!ctx) return
  try {
    const serial = normalizeSerial(req.query.serial)
    if (!serial) throw badRequest('invalid_serial', 'serial is required', 'serial')
    const row = check(await ctx.db.from('warranty_serials').select('serial, status, scans, first_scan_at, last_scan_at, registered_at, warranty_id, batch:warranty_serial_batches(id, name), page:warranty_registration_pages(slug, product_name)')
      .eq('user_id', ctx.ownerId).eq('serial', serial).maybeSingle())
    if (!row) return res.status(404).json({ error: 'Unknown serial', code: 'serial_unknown' })
    return res.status(200).json({ serial: row })
  } catch (e) {
    return sendError(res, e, 'v1/field/warranty-serials')
  }
}
