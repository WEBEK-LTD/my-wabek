import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { growthGuard, dbFail, UUID_RE } from '@/lib/growth/api'
import { MAX_ASK, scheduleManualRequests, sendReviewRequest } from '@/lib/growth/reviews'
import { loadSettings } from '@/lib/growth/settings'
import { digits } from '@/lib/growth/core/loyalty-core'
import { idsInAccess, recipientOutOfScope, recordAccess } from '@/lib/governance/scope'

// GET  /api/growth/reviews — funnel stats + latest requests (with private feedback)
// POST /api/growth/reviews — { contact_ids?: [], phones?: [], send_now?: boolean } ask now:
//      { scheduled, sent, failed, waiting (sent by the runner), recent (asked not long ago), skipped }
export const config = { maxDuration: 26 }

/** Time for the messages that go out during the request itself. */
const SEND_NOW_MS = 8_000

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await growthGuard(req, res, { feature: 'allow_review_requests' })
  if (!ctx) return
  const db = supabaseAdmin()
  try {
    const access = await recordAccess(ctx.user)
    if (req.method === 'POST') {
      const b = (req.body || {}) as Record<string, unknown>
      const settings = await loadSettings(ctx.ownerId)
      if (!settings.reviews.google_review_url) return res.status(400).json({ error: 'Add your Google review link first', code: 'no_link' })
      const targets: Array<{ phone: string; name: string | null; contactId: string | null }> = []
      const ids = Array.from(new Set((Array.isArray(b.contact_ids) ? b.contact_ids : []).filter((x): x is string => typeof x === 'string' && UUID_RE.test(x))))
      const typed = Array.from(new Set((Array.isArray(b.phones) ? b.phones : []).map(digits).filter(d => d.length >= 7)))
      if (ids.length + typed.length > MAX_ASK) return res.status(400).json({ error: `At most ${MAX_ASK} customers at once`, code: 'too_many_targets', max: MAX_ASK })
      const open = await idsInAccess(access, 'contact', ids)
      for (let i = 0; i < open.length; i += 200) {
        const { data, error } = await db.from('contacts').select('id, phone, name').eq('user_id', ctx.ownerId).in('id', open.slice(i, i + 200))
        if (error) throw error
        for (const c of data || []) targets.push({ phone: c.phone, name: c.name, contactId: c.id })
      }
      const chosen = new Set(targets.map(t => digits(t.phone)))
      for (const d of typed) if (!chosen.has(d) && !(await recipientOutOfScope(access, { phone: d }))) targets.push({ phone: d, name: null, contactId: null })
      if (!targets.length) return res.status(400).json({ error: 'Choose at least one customer', code: 'no_targets' })
      const { rows, invalid, recent } = await scheduleManualRequests({ userId: ctx.ownerId, settings, targets })
      // The first ones go out at once; the runner (every 5 minutes) sends the rest.
      let sent = 0, failed = 0
      const until = Date.now() + SEND_NOW_MS
      for (const row of b.send_now === false ? [] : rows) {
        if (Date.now() > until) break
        const r = await sendReviewRequest(row, settings)
        if (r.ok) sent++
        else if (r.code !== 'already_sent' && !r.retry) failed++
      }
      return res.status(200).json({ scheduled: rows.length, sent, failed, waiting: rows.length - sent - failed, recent, skipped: invalid + recent })
    }
    const { data, error } = await db.from('review_requests').select('id, contact_id, phone, name, trigger, status, rating, feedback, send_at, sent_at, opened_at, rated_at, clicked_at, feedback_at, error, created_at')
      .eq('user_id', ctx.ownerId).order('created_at', { ascending: false }).limit(300)
    if (error) throw error
    // A limited person sees the requests to their own customers.
    const open = access.limited ? new Set(await idsInAccess(access, 'contact', (data || []).map(r => r.contact_id).filter((x): x is string => !!x))) : null
    const rows = (data || []).filter(r => !open || open.has(r.contact_id)).map(({ contact_id: _, ...r }) => r)
    const sentRows = rows.filter(r => r.sent_at && r.status !== 'scheduled' && r.status !== 'failed')
    const rated = rows.filter(r => r.rating)
    return res.status(200).json({
      stats: {
        sent: sentRows.length,
        opened: rows.filter(r => r.opened_at).length,
        rated: rated.length,
        clicked: rows.filter(r => r.clicked_at).length,
        feedback: rows.filter(r => r.feedback).length,
        scheduled: rows.filter(r => r.status === 'scheduled').length,
        average: rated.length ? Math.round((rated.reduce((s, r) => s + (r.rating || 0), 0) / rated.length) * 10) / 10 : null,
      },
      requests: rows,
    })
  } catch (e) {
    return dbFail(res, e, 'load review requests')
  }
}
