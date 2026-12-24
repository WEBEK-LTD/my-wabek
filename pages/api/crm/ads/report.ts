import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { accountRange, buildReport, type ReportGroup } from '@/lib/crm-qw/reports'
import { dbError, loadSettings, qwPlan, requireQwAccess } from '@/lib/crm-qw/server'

// GET /api/crm/ads/report?days | from&to&group=source|campaign|channel
// Ads attribution + ROI (Pro). Accounts with only tracked links (Starter)
// get the report of their links' leads (no ad rows, no ROI on ads).
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireQwAccess(req, res, 'ads')
  if (!user) return
  const db = supabaseAdmin()
  try {
    const plan = await qwPlan(user.userId)
    const settings = await loadSettings(db, user.userId)
    const group = (['source', 'campaign', 'channel'].includes(String(req.query.group)) ? req.query.group : 'source') as ReportGroup
    const range = await accountRange(db, user.userId, req.query)
    const { from, to } = range
    if (!plan.features.allow_ads_attribution) {
      return res.status(200).json({ locked: true, plan: { allowed: false, links: plan.features.allow_wa_links }, from, to })
    }
    const report = await buildReport(db, user.userId, { ...range, group, settings: settings.ads })
    return res.status(200).json({ ...report, locked: false, meta: settings.meta, settings: settings.ads, plan: { allowed: true, links: plan.features.allow_wa_links } })
  } catch (e) {
    return dbError(res, e, 'ads report')
  }
}
