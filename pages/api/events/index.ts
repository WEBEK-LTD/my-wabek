import type { NextApiRequest, NextApiResponse } from 'next'
import { randomBytes } from 'crypto'
import { ensureSettings, check, requireScheduling, sendError, underLimit } from '@/lib/appointments/server'
import { eventPageUrl, type EventRow } from '@/lib/appointments/events'
import { eventSlugBase, parseEvent } from '@/lib/appointments/event-input'
import { monthStartInTz } from '@/lib/tz-dates'

// GET /api/events · POST create (plan: max_events_month created per calendar month)
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireScheduling(req, res, 'events')
  if (!ctx) return
  const { db, userId, access } = ctx
  try {
    if (req.method === 'GET') {
      const events = (check(await db.from('crm_events').select('*').eq('user_id', userId).order('starts_at', { ascending: false }).limit(200)) || []) as EventRow[]
      const ids = events.map(e => e.id)
      const { data: regs } = ids.length ? await db.from('event_registrations').select('event_id, status').in('event_id', ids) : { data: [] }
      const count = (id: string, st: string[]) => (regs || []).filter((r: { event_id: string; status: string }) => r.event_id === id && st.includes(r.status)).length
      return res.status(200).json({
        events: events.map(e => ({ ...e, price: Number(e.price) || 0, url: eventPageUrl(e.slug), registered: count(e.id, ['registered', 'checked_in']), checked_in: count(e.id, ['checked_in']), pending: count(e.id, ['pending_payment']) })),
        limit: access.maxEventsMonth,
      })
    }
    if (req.method === 'POST') {
      const p = parseEvent(req.body || {}, true)
      if (!p.ok) return res.status(400).json({ error: `Invalid value: ${p.fields.join(', ')}`, code: 'invalid_fields', fields: p.fields })
      const settings = await ensureSettings(db, userId)
      const { count } = await db.from('crm_events').select('id', { count: 'exact', head: true }).eq('user_id', userId).gte('created_at', monthStartInTz(new Date(), settings.timezone).toISOString())
      if (!underLimit(access.maxEventsMonth, count || 0)) return res.status(403).json({ error: `Your plan allows ${access.maxEventsMonth} events per month`, code: 'plan_limit', limit: access.maxEventsMonth, upgrade_required: true })
      if (Number(p.value.price) > 0 && !access.deposits) return res.status(403).json({ error: 'Your plan does not include paid registrations', code: 'plan_feature', feature: 'allow_booking_deposits', upgrade_required: true })
      let slug = (p.value.slug as string) || `${eventSlugBase(String(p.value.title))}-${randomBytes(3).toString('hex')}`
      const { data: taken } = await db.from('crm_events').select('id').eq('slug', slug).maybeSingle()
      if (taken) slug = `${slug.slice(0, 30)}-${randomBytes(3).toString('hex')}`
      const row = check(await db.from('crm_events').insert({ currency: settings.currency, ...p.value, slug, user_id: userId }).select('*').single()) as EventRow
      return res.status(201).json({ event: { ...row, url: eventPageUrl(row.slug) } })
    }
    return res.status(405).json({ error: 'Method not allowed' })
  } catch (e) {
    return sendError(res, e)
  }
}
