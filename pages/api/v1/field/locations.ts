// Public API — customer map points (#120).
//   POST /api/v1/field/locations { contact_id, lat, lng } | { contact_id, address }   (crm:write)
//   An address is queued and looked up by the geocoder (status "pending"), coordinates are stored at once.
import type { NextApiRequest, NextApiResponse } from 'next'
import { requireFieldApi } from '@/lib/field-team/v1'
import { setContactLocation } from '@/lib/field-team/geo'
import { normalizeAddress } from '@/lib/field-team/core/geocode'
import { isValidPoint } from '@/lib/field-team/core/route'
import { badRequest, body, ownContact, sendError } from '@/lib/field-team/server'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST' && req.method !== 'OPTIONS') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireFieldApi(req, res, 'map')
  if (!ctx) return
  try {
    const b = body(req)
    const contact = await ownContact(ctx.db, ctx.ownerId, b.contact_id)
    if (!contact) throw badRequest('invalid_contact', 'Contact not found', 'contact_id')
    const address = normalizeAddress(b.address)
    if (b.lat !== undefined || b.lng !== undefined) {
      const lat = Number(b.lat), lng = Number(b.lng)
      if (!isValidPoint({ lat, lng })) throw badRequest('invalid_point', 'lat / lng are not valid', 'lat')
      await setContactLocation(ctx.db, ctx.ownerId, contact.id, { lat, lng, address, source: 'import' }, { force: true })
      return res.status(200).json({ ok: true, status: 'ok' })
    }
    if (!address) throw badRequest('invalid_address', 'Send lat + lng or an address', 'address')
    await setContactLocation(ctx.db, ctx.ownerId, contact.id, { address, source: 'import' }, { force: true })
    return res.status(202).json({ ok: true, status: 'pending' })
  } catch (e) {
    return sendError(res, e, 'v1/field/locations')
  }
}
