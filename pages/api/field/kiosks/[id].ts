// GET    /api/field/kiosks/:id → tablet + last 30 days of submissions
// PATCH  /api/field/kiosks/:id { name?, branch_label?, modes?, queue_line_id?, instance_id?, settings?, exit_pin?, is_active?, new_code?, unpair? }
// DELETE /api/field/kiosks/:id
import type { NextApiRequest, NextApiResponse } from 'next'
import { DEVICE_COLUMNS, deviceStats, newPairCode, pinDigest, publicDevice, type DeviceRow } from '@/lib/field-team/kiosk'
import { isExitPin, kioskSettingsProblem, sanitizeKioskSettings, sanitizeModes } from '@/lib/field-team/core/kiosk'
import { HttpError, badRequest, body, check, isUuid, requireField, sendError, str } from '@/lib/field-team/server'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireField(req, res, 'kiosk')
  if (!ctx) return
  const { db, ownerId } = ctx
  const id = String(req.query.id || '')
  try {
    if (!isUuid(id)) throw new HttpError(404, 'not_found', 'Tablet not found')
    const d = check(await db.from('kiosk_devices').select(DEVICE_COLUMNS).eq('id', id).eq('user_id', ownerId).maybeSingle()) as DeviceRow | null
    if (!d) throw new HttpError(404, 'not_found', 'Tablet not found')
    if (req.method === 'GET') return res.status(200).json({ device: publicDevice(d), stats: await deviceStats(db, ownerId, id) })
    if (req.method === 'DELETE') {
      check(await db.from('kiosk_devices').delete().eq('id', id).eq('user_id', ownerId))
      return res.status(200).json({ ok: true })
    }
    if (req.method !== 'PATCH') return res.status(405).json({ error: 'Method not allowed' })
    const b = body(req)
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() }
    if (b.name !== undefined) { const n = str(b.name, 80); if (!n) throw badRequest('invalid_name', 'Name is required', 'name'); patch.name = n }
    if (b.branch_label !== undefined) patch.branch_label = str(b.branch_label, 80)
    if (b.modes !== undefined) { const m = sanitizeModes(b.modes); if (!m.length) throw badRequest('invalid_modes', 'Turn on at least one mode', 'modes'); patch.modes = m }
    if (b.queue_line_id !== undefined) {
      const lineId = isUuid(b.queue_line_id) ? b.queue_line_id : null
      if (lineId) { const { data } = await db.from('queue_lines').select('id').eq('id', lineId).eq('user_id', ownerId).maybeSingle(); if (!data) throw badRequest('invalid_line', 'Choose a queue line', 'queue_line_id') }
      patch.queue_line_id = lineId
    }
    if (b.instance_id !== undefined) {
      const instanceId = isUuid(b.instance_id) ? b.instance_id : null
      if (instanceId) { const { data } = await db.from('whatsapp_instances').select('id').eq('id', instanceId).eq('user_id', ownerId).maybeSingle(); if (!data) throw badRequest('invalid_number', 'Choose a WhatsApp number', 'instance_id') }
      patch.instance_id = instanceId
    }
    const wrong = kioskSettingsProblem(b.settings)
    if (wrong) throw badRequest(wrong.code, 'Check this setting', `settings.${wrong.field}`)
    if (b.settings !== undefined) patch.settings = sanitizeKioskSettings(b.settings, sanitizeKioskSettings(d.settings))
    if (b.exit_pin !== undefined) {
      if (b.exit_pin === null || b.exit_pin === '') patch.exit_pin_hash = null
      else if (isExitPin(b.exit_pin)) patch.exit_pin_hash = pinDigest(id, b.exit_pin)
      else throw badRequest('invalid_pin', 'The PIN is 4 to 8 digits', 'exit_pin')
    }
    if (typeof b.is_active === 'boolean') patch.is_active = b.is_active
    if (b.unpair === true) Object.assign(patch, { token_hash: null, paired_at: null, last_seen_at: null })
    if (b.new_code === true) { const c = await newPairCode(db); Object.assign(patch, { pair_code: c.code, pair_expires_at: c.expires }) }
    const row = check(await db.from('kiosk_devices').update(patch).eq('id', id).eq('user_id', ownerId).select(DEVICE_COLUMNS).single()) as DeviceRow
    return res.status(200).json({ device: publicDevice(row) })
  } catch (e) {
    return sendError(res, e, 'field/kiosks')
  }
}
