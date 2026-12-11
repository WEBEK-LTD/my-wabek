// PATCH /api/field/labels/pages { page_id, serial_mode: 'free' | 'validated' } — serial validation on a registration page.
import type { NextApiRequest, NextApiResponse } from 'next'
import { badRequest, body, check, isUuid, requireField, sendError } from '@/lib/field-team/server'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'PATCH') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireField(req, res, 'labels')
  if (!ctx) return
  try {
    const b = body(req)
    if (!isUuid(b.page_id)) throw badRequest('invalid_page', 'Choose a registration page', 'page_id')
    if (b.serial_mode !== 'free' && b.serial_mode !== 'validated') throw badRequest('invalid_mode', 'Invalid serial mode', 'serial_mode')
    // Validated serials need the serial field on the page.
    const patch: Record<string, unknown> = { serial_mode: b.serial_mode, updated_at: new Date().toISOString() }
    if (b.serial_mode === 'validated') patch.ask_serial = true
    const row = check(await ctx.db.from('warranty_registration_pages').update(patch).eq('id', b.page_id).eq('user_id', ctx.ownerId).select('id, serial_mode, ask_serial').maybeSingle())
    if (!row) throw badRequest('invalid_page', 'Choose a registration page', 'page_id')
    return res.status(200).json({ page: row })
  } catch (e) {
    return sendError(res, e, 'field/labels/pages')
  }
}
