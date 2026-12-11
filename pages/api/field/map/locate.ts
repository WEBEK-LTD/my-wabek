// POST /api/field/map/locate { contact_id, lat, lng } → pin set by hand
// POST /api/field/map/locate { contact_id, address } → look the address up now
import type { NextApiRequest, NextApiResponse } from 'next'
import { geocodeAddress, loadFieldSettings, setContactLocation } from '@/lib/field-team/geo'
import { normalizeAddress } from '@/lib/field-team/core/geocode'
import { isValidPoint } from '@/lib/field-team/core/route'
import { badRequest, body, ownContact, requireField, sendError, planLimitError } from '@/lib/field-team/server'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireField(req, res, 'map')
  if (!ctx) return
  const { db, ownerId } = ctx
  try {
    const b = body(req)
    const contact = await ownContact(db, ownerId, b.contact_id)
    if (!contact) throw badRequest('invalid_contact', 'Customer not found', 'contact_id')
    const lat = Number(b.lat), lng = Number(b.lng)
    if (b.lat !== undefined && b.lng !== undefined) {
      if (!isValidPoint({ lat, lng })) throw badRequest('invalid_point', 'Invalid location')
      await setContactLocation(db, ownerId, contact.id, { lat, lng, address: normalizeAddress(b.address), source: 'manual' }, { force: true })
      return res.status(200).json({ ok: true, status: 'ok', lat, lng })
    }
    const address = normalizeAddress(b.address)
    if (!address) throw badRequest('invalid_address', 'Enter the street and city', 'address')
    const s = await loadFieldSettings(db, ownerId)
    const g = await geocodeAddress(db, ownerId, address, s, { lang: typeof b.lang === 'string' ? b.lang.slice(0, 5) : undefined })
    if (g.status === 'limit') return res.status(403).json(planLimitError('map', ctx.access.limits.map))
    if (g.status === 'busy') return res.status(429).json({ error: 'The map service is busy. Try again in a few seconds.', code: 'geocoder_busy' })
    if (g.status === 'no_provider') return res.status(400).json({ error: 'Address look-up is turned off in map settings', code: 'geocoder_off' })
    if (g.status === 'ok') {
      await setContactLocation(db, ownerId, contact.id, { lat: g.hit.lat, lng: g.hit.lng, address, source: 'manual' }, { force: true })
      return res.status(200).json({ ok: true, status: 'ok', lat: g.hit.lat, lng: g.hit.lng, label: g.hit.label })
    }
    await setContactLocation(db, ownerId, contact.id, { address, source: 'manual' }, { force: true })
    await db.from('geo_locations').update({ status: g.status === 'not_found' ? 'not_found' : 'pending' }).eq('contact_id', contact.id)
    return res.status(200).json({ ok: false, status: g.status })
  } catch (e) {
    return sendError(res, e, 'field/map/locate')
  }
}
