// GET /api/crm/csat?days=30 — survey results (overall, per agent, over time, latest answers) + settings.
//     CSAT (1–5) and NPS (0–10) are separate figures: `kinds.csat`, `kinds.nps`; the
//     fields next to `days` are those of the survey type the account uses now.
// PUT /api/crm/csat — survey settings { survey_enabled, survey_kind, survey_trigger, survey_question, survey_thanks }
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { accountPeople, dbFail, getHelpdeskSettings, requireCrm, saveHelpdeskSettings, str } from '@/lib/crm-support/server'
import { surveyStats, type SurveyKind } from '@/lib/crm-support/survey'
import { accountTz, selectAll } from '@/lib/reports/server'
import { addDays, autoGranularity, bucketOf, bucketsFor, localDay, startOfDayUtc } from '@/lib/reports/core/dates'
import { applyAccess, branchContact, recordAccess } from '@/lib/governance/scope'

interface Row { id: string; kind: SurveyKind; status: string; score: number | null; agent_id: string | null; answered_at: string | null }

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const caller = await requireCrm(req, res, 'allow_csat')
  if (!caller) return
  const { ownerId } = caller
  const db = supabaseAdmin()

  if (req.method === 'GET') {
    const days = [7, 30, 90, 365].includes(Number(req.query.days)) ? Number(req.query.days) : 30
    const access = await recordAccess(caller.user)
    const tz = await accountTz(db, ownerId)
    const today = localDay(new Date(), tz)
    const range = { from: addDays(today, 1 - days), to: today }
    const [settings, people] = await Promise.all([getHelpdeskSettings(ownerId), accountPeople(ownerId)])
    let rows: Row[], latest: unknown[]
    try {
      const surveys = (cols: string, customer?: string) => applyAccess(db.from('helpdesk_surveys').select(branchContact(cols, access))
        .eq('user_id', ownerId).gte('sent_at', startOfDayUtc(range.from, tz)), access, 'survey', customer)
      const [all, last] = await Promise.all([
        selectAll<Row>(surveys('id, kind, status, score, agent_id, answered_at').order('sent_at', { ascending: false }).order('id')),
        surveys('id, kind, trigger, status, score, comment, agent_id, channel, sent_at, answered_at, contact:contacts(id, name, phone), ticket:helpdesk_tickets(id, number)', 'contact')
          .eq('status', 'answered').order('answered_at', { ascending: false }).limit(30),
      ])
      if (last.error) throw last.error
      rows = all; latest = last.data || []
    } catch (e) { return dbFail(res, 'csat.list', e as { message?: string }) }

    const step = autoGranularity(range)
    const figures = (kind: SurveyKind) => {
      const own = rows.filter(r => r.kind === kind)
      const sent = own.filter(r => r.status !== 'failed').length
      const answered = own.filter(r => r.status === 'answered').length
      const group = (keyOf: (r: Row) => string | null) => {
        const m = new Map<string, Row[]>()
        for (const r of own) { const k = keyOf(r); if (k) (m.get(k) || m.set(k, []).get(k)!).push(r) }
        return m
      }
      const agents = Array.from(group(r => r.agent_id || 'none').entries()).map(([id, list]) => ({
        agent_id: id === 'none' ? null : id,
        sent: list.filter(r => r.status !== 'failed').length,
        ...surveyStats(list, kind),
      })).sort((a, b) => b.responses - a.responses)
      const buckets = group(r => (r.status === 'answered' && r.answered_at ? bucketOf(localDay(r.answered_at, tz), step) : null))
      const trend = bucketsFor(range, step).map(day => ({ day, ...surveyStats(buckets.get(day) || [], kind) }))
      const distribution: Record<string, number> = {}
      for (const r of own) if (typeof r.score === 'number') distribution[`${kind}:${r.score}`] = (distribution[`${kind}:${r.score}`] || 0) + 1
      return { overall: { ...surveyStats(own, kind), sent, answered, response_rate: sent ? Math.round((answered / sent) * 1000) / 10 : null }, agents, trend, distribution }
    }
    const kinds = { csat: figures('csat'), nps: figures('nps') }

    return res.status(200).json({
      days, step, ...kinds[settings.survey_kind], kinds,
      latest,
      people,
      settings: {
        survey_enabled: settings.survey_enabled, survey_kind: settings.survey_kind, survey_trigger: settings.survey_trigger,
        survey_question: settings.survey_question, survey_thanks: settings.survey_thanks,
      },
    })
  }

  if (req.method === 'PUT') {
    const b = (req.body || {}) as Record<string, unknown>
    const patch: Record<string, unknown> = {}
    if (typeof b.survey_enabled === 'boolean') patch.survey_enabled = b.survey_enabled
    if (b.survey_kind === 'csat' || b.survey_kind === 'nps') patch.survey_kind = b.survey_kind
    if (b.survey_trigger === 'ticket' || b.survey_trigger === 'conversation' || b.survey_trigger === 'both') patch.survey_trigger = b.survey_trigger
    if (b.survey_question !== undefined) patch.survey_question = str(b.survey_question, 500)
    if (b.survey_thanks !== undefined) patch.survey_thanks = str(b.survey_thanks, 500)
    const { error } = await saveHelpdeskSettings(ownerId, patch)
    if (error) return dbFail(res, 'csat.settings', error)
    return res.status(200).json({ ok: true })
  }

  return res.status(405).json({ error: 'Method not allowed' })
}
