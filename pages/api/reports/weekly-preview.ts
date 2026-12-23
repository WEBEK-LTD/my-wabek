import type { NextApiRequest, NextApiResponse } from 'next'
import { renderEmail } from '@/lib/email-templates'
import { appBaseUrl } from '@/lib/email'
import { allow, accountTz, requireReports, sendError } from '@/lib/reports/server'
import { weeklyPeriod } from '@/lib/reports/core/schedule'
import { localDay } from '@/lib/reports/core/dates'
import { weeklySummary, weeklyValues, weeklyWhatsApp } from '@/lib/reports/weekly'
import { asLang } from '@/lib/reports/texts'
import { qs } from '@/lib/reports/api'
import { recordAccess } from '@/lib/governance/scope'

/** GET /api/reports/weekly-preview?lang — last full week: numbers, the email (HTML) and the WhatsApp text. Nothing is sent. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allow(req, res, ['GET'])) return
  const ctx = await requireReports(req, res, 'weekly')
  if (!ctx) return
  try {
    const lang = asLang(qs(req, 'lang'))
    const tz = await accountTz(ctx.db, ctx.ownerId)
    const period = weeklyPeriod(localDay(Date.now(), tz))
    const sum = await weeklySummary(ctx.db, ctx.ownerId, period, undefined, await recordAccess(ctx.user))
    const v = weeklyValues(sum, lang)
    const url = `${appBaseUrl()}/dashboard/reports`
    const { data: me } = await ctx.db.from('users').select('name').eq('id', ctx.personId).maybeSingle()
    const mail = await renderEmail('weekly_report', lang, {
      name: me?.name || '', period: v.period, new_leads: v.leads, deals_won: v.won, revenue: v.revenue, response_time: v.response, top_agent: v.top,
      issues: v.issues.map(x => `• ${x}`).join('\n'), url,
    })
    return res.status(200).json({ summary: sum, values: v, email: { subject: mail.subject, html: mail.html }, whatsapp: weeklyWhatsApp(sum, lang, url) })
  } catch (e) { return sendError(res, e) }
}
