// GET /api/field/map → located customers, settings, people, lifecycle stages and tags for filters, counts
//   (also queues addresses that are not looked up yet — at most once an hour per account)
import type { NextApiRequest, NextApiResponse } from 'next'
import { hitRateLimit } from '@/lib/middleware'
import { discoverAddresses, loadFieldSettings, mapPoints, publicSettings } from '@/lib/field-team/geo'
import { listCompaniesForMap } from '@/lib/field-team/adapters'
import { accountPeople, requireField, sendError, usageThisMonth } from '@/lib/field-team/server'
import { recordAccess } from '@/lib/governance/scope'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireField(req, res, 'map')
  if (!ctx) return
  const { db, ownerId } = ctx
  try {
    const settings = await loadFieldSettings(db, ownerId)
    let queued = 0
    if (settings.auto_geocode && settings.geocoder !== 'off' && (await hitRateLimit(`field:discover:${ownerId}`, 1, 3600))) {
      queued = await discoverAddresses(db, ownerId, settings, 500).catch(e => { console.error('[field-map] discover failed:', (e as Error)?.message); return 0 })
    }
    const [data, people, usage, companies] = await Promise.all([mapPoints(db, ownerId, await recordAccess(ctx.user)), accountPeople(db, ownerId), usageThisMonth(db, ownerId), listCompaniesForMap(db, ownerId)])
    const stages = Array.from(new Set(data.points.map(p => p.lifecycle_stage).filter((s): s is string => !!s))).sort()
    const tags = Array.from(new Set(data.points.flatMap(p => p.tags))).sort().slice(0, 300)
    return res.status(200).json({
      ...data, companies, queued, stages, tags, people, settings: publicSettings(settings),
      tiles: {
        url: process.env.NEXT_PUBLIC_MAP_TILE_URL || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
        attribution: process.env.NEXT_PUBLIC_MAP_TILE_ATTRIBUTION || '© OpenStreetMap contributors',
      },
      plan: { geocodes_limit: ctx.access.limits.map, geocodes_used: usage.geocodes },
      me: ctx.actorId, is_manager: ctx.isManager,
    })
  } catch (e) {
    return sendError(res, e, 'field/map')
  }
}
