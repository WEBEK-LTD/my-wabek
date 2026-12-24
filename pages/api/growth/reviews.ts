import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { growthGuard, dbFail, enteredPhones, pageRange, UUID_RE } from '@/lib/growth/api'
import { MAX_ASK, scheduleManualRequests, sendReviewRequest } from '@/lib/growth/reviews'
import { loadSettings } from '@/lib/growth/settings'
import { digits } from '@/lib/growth/core/loyalty-core'
import { totalPastEnd } from '@/lib/contacts-query'
import { selectAll } from '@/lib/reports/server'
import { customerRowsInAccess, idsInAccess, recipientOutOfScope, recordAccess } from '@/lib/governance/scope'

// GET  /api/growth/reviews?page=&limit=&feedback=1 — figures over all requests + a page of them (newest first; `feedback=1`: those with private feedback)
// POST /api/growth/reviews — { contact_ids?: [], phones?: [], send_now?: boolean } ask now:
//      { scheduled, sent, failed, waiting (sent by the runner), recent (asked not long ago), skipped }
export const config = { maxDuration: 26 }

const COLS = 'id, contact_id, phone, name, trigger, status, rating, feedback, send_at, sent_at, opened_at, rated_at, clicked_at, feedback_at, error, created_at'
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
      const entered = Array.isArray(b.phones) ? b.phones : []
      if (ids.length + entered.length > MAX_ASK) return res.status(400).json({ error: `At most ${MAX_ASK} customers at once`, code: 'too_many_targets', max: MAX_ASK })
      const numbers = await enteredPhones(ctx.ownerId, entered)
      const typed = Array.from(new Set(numbers.filter(d => d.length >= 7)))
      const wrong = numbers.filter(d => d.length < 7).length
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
      return res.status(200).json({ scheduled: rows.length, sent, failed, waiting: rows.length - sent - failed, recent, skipped: invalid + wrong + recent, invalid: invalid + wrong })
    }
    const [from, to] = pageRange(req)
    const wanted = req.query.feedback === '1'
    const list = (opts?: { count: 'exact' }) => {
      const q = db.from('review_requests').select(COLS, opts).eq('user_id', ctx.ownerId)
      return (wanted ? q.not('feedback', 'is', null).order('feedback_at', { ascending: false }) : q).order('created_at', { ascending: false }).order('id')
    }
    type Row = { contact_id: string | null; phone: string; status: string; rating: number | null; feedback: string | null; opened_at: string | null; clicked_at: string | null }
    const shown = (rows: Row[]) => rows.map(({ contact_id: _, ...r }) => r)

    if (access.limited) {
      // A limited person sees the requests to their own customers.
      const rows = await customerRowsInAccess(access, await selectAll<Row>(list()))
      const rated = rows.filter(r => r.rating)
      const n = (is: (r: Row) => unknown) => rows.filter(is).length
      return res.status(200).json({
        stats: {
          sent: n(r => !['scheduled', 'failed', 'skipped'].includes(r.status)), opened: n(r => r.opened_at), rated: rated.length, clicked: n(r => r.clicked_at),
          feedback: n(r => r.feedback), scheduled: n(r => r.status === 'scheduled'), failed: n(r => r.status === 'failed'),
          average: rated.length ? Math.round((rated.reduce((s, r) => s + (r.rating || 0), 0) / rated.length) * 10) / 10 : null,
        },
        requests: shown(rows.slice(from, to + 1)), total: rows.length,
      })
    }
    const [page, totals] = await Promise.all([list({ count: 'exact' }).range(from, to), db.rpc('review_request_totals', { p_user: ctx.ownerId })])
    if (page.error && !totalPastEnd(page.error)) throw page.error
    if (totals.error) throw totals.error
    const s = (totals.data as Record<string, number | string | null>[] | null)?.[0] || {}
    const num = (k: string) => Number(s[k]) || 0
    return res.status(200).json({
      stats: {
        sent: num('sent'), opened: num('opened'), rated: num('rated'), clicked: num('clicked'), feedback: num('feedback'), scheduled: num('scheduled'), failed: num('failed'),
        average: s.average == null ? null : Number(s.average),
      },
      requests: shown((page.data || []) as unknown as Row[]), total: page.count || 0,
    })
  } catch (e) {
    return dbFail(res, e, 'load review requests')
  }
}
