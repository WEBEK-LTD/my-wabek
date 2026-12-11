// GET  /api/platform-growth/savings?month=YYYY-MM — "WABEK saved you" for one of the last 6 months.
// PUT  /api/platform-growth/savings { avg_handle_minutes, hidden_metrics } — the widget's inputs.
// Plan feature allow_savings_widget (Starter+); team members need the 'apps' section.
import type { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { requirePgFeature } from '@/lib/platform-growth/plan'
import { allowMethods, dbFail, fail } from '@/lib/platform-growth/http'
import { clampAvgMinutes, monthsBackFor, sanitizeHidden } from '@/lib/platform-growth/savings/core'
import { computeSavings, loadSavingsSettings, recentMonths, saveSavingsSettings } from '@/lib/platform-growth/savings/server'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allowMethods(req, res, ['GET', 'PUT'])) return
  const user = await requireMemberAccess(req, res, 'apps')
  if (!user) return
  if (!(await requirePgFeature(res, user.userId, 'allow_savings_widget'))) return
  const db = supabaseAdmin()

  if (req.method === 'PUT') {
    const body = (req.body || {}) as Record<string, unknown>
    if (body.avg_handle_minutes !== undefined && !Number.isFinite(Number(body.avg_handle_minutes))) return fail(res, 400, 'invalid_minutes', 'avg_handle_minutes must be a number')
    try {
      const cur = await loadSavingsSettings(db, user.userId)
      const next = {
        avg_handle_minutes: body.avg_handle_minutes === undefined ? cur.avg_handle_minutes : clampAvgMinutes(body.avg_handle_minutes),
        hidden_metrics: body.hidden_metrics === undefined ? cur.hidden_metrics : sanitizeHidden(body.hidden_metrics),
      }
      await saveSavingsSettings(db, user.userId, next)
      return res.status(200).json({ settings: next })
    } catch (e) {
      return dbFail(res, 'savings settings save', e as { message?: string; code?: string })
    }
  }

  try {
    const now = new Date()
    const { tz, months } = await recentMonths(user.userId, now)
    const back = req.query.month ? monthsBackFor(req.query.month, now, tz) : 0
    if (back === null) return fail(res, 400, 'invalid_month', 'month must be one of the last 6 months (YYYY-MM)')
    const summary = await computeSavings(user.userId, back, now)
    res.setHeader('Cache-Control', 'private, max-age=60')
    return res.status(200).json({ ...summary, months, partial: back === 0 })
  } catch (e) {
    return dbFail(res, 'savings compute', e as { message?: string; code?: string })
  }
}
