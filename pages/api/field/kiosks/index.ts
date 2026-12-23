// GET  /api/field/kiosks → tablets, queue lines, numbers, catalog categories, plan usage
// POST /api/field/kiosks { name, branch_label?, modes, queue_line_id?, instance_id?, settings?, exit_pin? } → tablet + pairing code
import type { NextApiRequest, NextApiResponse } from 'next'
import { DEVICE_COLUMNS, newPairCode, pinDigest, publicDevice, type DeviceRow } from '@/lib/field-team/kiosk'
import { isExitPin, kioskSettingsProblem, sanitizeKioskSettings, sanitizeModes } from '@/lib/field-team/core/kiosk'
import { listBranches } from '@/lib/field-team/adapters'
import { badRequest, body, check, isUuid, planLimitError, requireField, sendError, str, underLimit } from '@/lib/field-team/server'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireField(req, res, 'kiosk')
  if (!ctx) return
  const { db, ownerId } = ctx
  try {
    if (req.method === 'GET') {
      const [devices, { data: lines }, { data: numbers }, { data: cats }, branches] = await Promise.all([
        db.from('kiosk_devices').select(DEVICE_COLUMNS).eq('user_id', ownerId).order('created_at'),
        db.from('queue_lines').select('id, name, is_open').eq('user_id', ownerId).order('created_at'),
        db.from('whatsapp_instances').select('id, display_name, phone_number, status').eq('user_id', ownerId).order('created_at'),
        db.from('commerce_products').select('category').eq('user_id', ownerId).eq('is_active', true).not('category', 'is', null).limit(2000),
        listBranches(db, ownerId),
      ])
      const rows = (check(devices) || []) as DeviceRow[]
      return res.status(200).json({
        devices: rows.map(d => publicDevice(d)),
        lines: lines || [], numbers: (numbers || []).filter(n => (n as { phone_number?: string }).phone_number), branches,
        categories: Array.from(new Set(((cats || []) as { category: string }[]).map(c => c.category))).sort(),
        plan: { limit: ctx.access.limits.kiosk, used: rows.length },
      })
    }
    if (req.method === 'POST') {
      const b = body(req)
      const { count } = await db.from('kiosk_devices').select('id', { count: 'exact', head: true }).eq('user_id', ownerId)
      if (!underLimit(ctx.access.limits.kiosk, count || 0)) return res.status(403).json(planLimitError('kiosk', ctx.access.limits.kiosk))
      const name = str(b.name, 80)
      if (!name) throw badRequest('invalid_name', 'Name is required', 'name')
      const modes = sanitizeModes(b.modes)
      if (!modes.length) throw badRequest('invalid_modes', 'Turn on at least one mode', 'modes')
      if (b.exit_pin !== undefined && b.exit_pin !== '' && !isExitPin(b.exit_pin)) throw badRequest('invalid_pin', 'The PIN is 4 to 8 digits', 'exit_pin')
      const lineId = isUuid(b.queue_line_id) ? b.queue_line_id : null
      if (lineId) { const { data } = await db.from('queue_lines').select('id').eq('id', lineId).eq('user_id', ownerId).maybeSingle(); if (!data) throw badRequest('invalid_line', 'Choose a queue line', 'queue_line_id') }
      const instanceId = isUuid(b.instance_id) ? b.instance_id : null
      if (instanceId) { const { data } = await db.from('whatsapp_instances').select('id').eq('id', instanceId).eq('user_id', ownerId).maybeSingle(); if (!data) throw badRequest('invalid_number', 'Choose a WhatsApp number', 'instance_id') }
      const wrong = kioskSettingsProblem(b.settings)
      if (wrong) throw badRequest(wrong.code, 'Check this setting', `settings.${wrong.field}`)
      const code = await newPairCode(db)
      const row = check(await db.from('kiosk_devices').insert({
        user_id: ownerId, name, branch_label: str(b.branch_label, 80), branch_id: isUuid(b.branch_id) ? b.branch_id : null, modes, queue_line_id: lineId,
        instance_id: instanceId, settings: sanitizeKioskSettings(b.settings), pair_code: code.code, pair_expires_at: code.expires, created_by: ctx.actorId,
      }).select(DEVICE_COLUMNS).single()) as DeviceRow
      if (typeof b.exit_pin === 'string' && isExitPin(b.exit_pin)) {
        await db.from('kiosk_devices').update({ exit_pin_hash: pinDigest(row.id, b.exit_pin) }).eq('id', row.id)
        row.exit_pin_hash = 'set'
      }
      return res.status(201).json({ device: publicDevice(row) })
    }
    return res.status(405).json({ error: 'Method not allowed' })
  } catch (e) {
    return sendError(res, e, 'field/kiosks')
  }
}
