import { NextApiRequest, NextApiResponse } from 'next'
import { requireAuth } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { accountTz, check } from '@/lib/reports/server'
import { dayStartInTz } from '@/lib/tz-dates'

/** A row of team_message_stats() (migration 461). */
interface Stats { member_id: string; messages: number; conversations: number; inbound: number; avg_response_minutes: number | null; last_active: string }

const figures = (s?: Stats) => ({
  conversations_handled: s?.conversations ?? 0,
  messages_sent:         s?.messages ?? 0,
  // Replies per message of the customers they answered
  response_rate:         s && s.inbound > 0 ? Math.min(Math.round((s.messages / s.inbound) * 100), 100) : null,
  avg_response_minutes:  s && s.avg_response_minutes !== null ? Math.round(s.avg_response_minutes) : null,
  last_active:           s?.last_active ?? null,
})

/**
 * GET /api/team/performance?range=1d|7d|30d — replies people typed today, or in the
 * last 7 / 30 days with today; days are those of the account's time zone.
 * The owner gets every active member, a team member their own figures.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireAuth(req, res)
  if (!user) return
  const db = supabaseAdmin()

  const { range = '7d' } = req.query
  const days    = range === '1d' ? 1 : range === '30d' ? 30 : 7
  const ownerId = user.userId

  try {
    const since = dayStartInTz(new Date(), await accountTz(db, ownerId), days - 1).toISOString()
    const stats = async (member: string | null) =>
      (check(await db.rpc('team_message_stats', { p_owner: ownerId, p_since: since, p_member: member })) || []) as Stats[]

    if (user.actualUserId) {
      const [mine] = await stats(user.actualUserId)
      return res.status(200).json({ mode: 'self', stats: figures(mine) })
    }

    const [members, rows] = await Promise.all([
      db.from('team_members').select('id, user_id, name, email, role, status').eq('owner_id', ownerId).eq('status', 'active').then(check),
      stats(null),
    ])
    const of = (id: string) => figures(rows.find(r => r.member_id === id))
    return res.status(200).json({
      mode:    'team',
      members: (members || []).filter(m => m.user_id).map(m => ({ ...m, ...of(m.user_id) })),
      owner:   { id: ownerId, name: 'You (Owner)', email: null, ...of(ownerId) },
      range,
    })
  } catch (e) {
    console.error('[team/performance] failed:', (e as Error)?.message)
    return res.status(500).json({ error: 'Could not load the team performance' })
  }
}
