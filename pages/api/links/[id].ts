import { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { dayKeyInTz, dayStartInTz, validTimeZone } from '@/lib/tz-dates'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const CHART_DAYS = 14

/**
 * GET    → { link, clicks (latest 100), daily: [{ date: 'YYYY-MM-DD', count }] }
 *          `daily` covers the last 14 days in the account's time zone and is
 *          counted in the database (not limited to the latest 100 clicks).
 * DELETE → removes the link.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const user = await requireMemberAccess(req, res, 'links')
  if (!user) return
  const db = supabaseAdmin()
  const id = typeof req.query.id === 'string' ? req.query.id : ''
  const failed = (text: string, why: string) => {
    console.error('[links]', text, why)
    return res.status(500).json({ error: text })
  }
  if (!UUID_RE.test(id)) return res.status(400).json({ error: 'Invalid id', code: 'invalid_input' })

  if (req.method === 'GET') {
    const { data: link, error: linkError } = await db.from('tracked_links').select('*').eq('id', id).eq('user_id', user.userId).maybeSingle()
    if (linkError) return failed('Failed to load the link', linkError.message)
    if (!link) return res.status(404).json({ error: 'Link not found' })
    // Who clicked is personal data of the contact: it is shown on the contact's timeline, not here.
    const { data: clicks, error: clicksError } = await db.from('link_clicks').select('id, link_id, ip_address, user_agent, country, clicked_at').eq('link_id', id).order('clicked_at', { ascending: false }).limit(100)
    if (clicksError) return failed('Failed to load the link', clicksError.message)

    const { data: tzRow } = await db.from('users').select('timezone').eq('id', user.userId).maybeSingle()
    const tzRaw = (tzRow as { timezone?: string | null } | null)?.timezone
    const tz = validTimeZone(tzRaw) ? tzRaw : 'UTC'
    const now = new Date()
    let broken = ''
    const daily = await Promise.all(Array.from({ length: CHART_DAYS }, async (_, i) => {
      const back = CHART_DAYS - 1 - i
      const from = dayStartInTz(now, tz, back)
      const to = back === 0 ? null : dayStartInTz(now, tz, back - 1)
      let q = db.from('link_clicks').select('id', { count: 'exact', head: true }).eq('link_id', id).gte('clicked_at', from.toISOString())
      if (to) q = q.lt('clicked_at', to.toISOString())
      const { count, error } = await q
      if (error) broken = error.message
      return { date: dayKeyInTz(from, tz), count: count || 0 }
    }))

    if (broken) return failed('Failed to load the link', broken)

    return res.status(200).json({ link, clicks: clicks || [], daily, timezone: tz })
  }

  if (req.method === 'DELETE') {
    const { error } = await db.from('tracked_links').delete().eq('id', id).eq('user_id', user.userId)
    if (error) return failed('Failed to delete the link', error.message)
    return res.status(200).json({ success: true })
  }

  return res.status(405).json({ error: 'Method not allowed' })
}
