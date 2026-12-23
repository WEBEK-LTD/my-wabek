// GET /api/crm/csat?days=30 — survey results (overall, per agent, per day, latest answers) + settings
// PUT /api/crm/csat — survey settings { survey_enabled, survey_kind, survey_trigger, survey_question, survey_thanks }
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { accountPeople, dbFail, getHelpdeskSettings, requireCrm, saveHelpdeskSettings, str } from '@/lib/crm-support/server'
import { surveyStats, type SurveyKind } from '@/lib/crm-support/survey'
import { dayKeyInTz } from '@/lib/tz-dates'
import { applyAccess, branchContact, recordAccess } from '@/lib/governance/scope'

interface Row { id: string; kind: SurveyKind; trigger: string; status: string; score: number | null; comment: string | null; agent_id: string | null; channel: string; sent_at: string; answered_at: string | null; contact: { id: string; name: string | null; phone: string } | null; ticket: { id: string; number: number } | null }

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const caller = await requireCrm(req, res, 'allow_csat')
  if (!caller) return
  const { ownerId } = caller
  const db = supabaseAdmin()

  if (req.method === 'GET') {
    const days = [7, 30, 90, 365].includes(Number(req.query.days)) ? Number(req.query.days) : 30
    const since = new Date(Date.now() - days * 86400_000)
    const access = await recordAccess(caller.user)
    const [{ data, error }, settings, people, { data: u }] = await Promise.all([
      applyAccess(db.from('helpdesk_surveys')
        .select(branchContact('id, kind, trigger, status, score, comment, agent_id, channel, sent_at, answered_at, contact:contacts(id, name, phone), ticket:helpdesk_tickets(id, number)', access))
        .eq('user_id', ownerId).gte('sent_at', since.toISOString()), access, 'survey', 'contact').order('sent_at', { ascending: false }).limit(5000),
      getHelpdeskSettings(ownerId),
      accountPeople(ownerId),
      db.from('users').select('timezone').eq('id', ownerId).maybeSingle(),
    ])
    if (error) return dbFail(res, 'csat.list', error)
    const rows = (data || []) as unknown as Row[]
    const tz = (u as { timezone?: string } | null)?.timezone || 'UTC'
    const overall = surveyStats(rows)
    const sent = rows.filter(r => r.status !== 'failed').length
    const answered = rows.filter(r => r.status === 'answered').length

    const byAgent = new Map<string, Row[]>()
    for (const r of rows) { const k = r.agent_id || 'none'; byAgent.set(k, [...(byAgent.get(k) || []), r]) }
    const agents = Array.from(byAgent.entries()).map(([id, list]) => ({
      agent_id: id === 'none' ? null : id,
      sent: list.filter(r => r.status !== 'failed').length,
      ...surveyStats(list),
    })).sort((a, b) => b.responses - a.responses)

    const byDay = new Map<string, Row[]>()
    for (const r of rows) if (r.status === 'answered' && r.answered_at) { const k = dayKeyInTz(r.answered_at, tz); byDay.set(k, [...(byDay.get(k) || []), r]) }
    const trend = Array.from({ length: Math.min(days, 90) }, (_, i) => {
      const key = dayKeyInTz(new Date(Date.now() - (Math.min(days, 90) - 1 - i) * 86400_000), tz)
      const list = byDay.get(key) || []
      return { day: key, ...surveyStats(list) }
    })
    const distribution: Record<string, number> = {}
    for (const r of rows) if (typeof r.score === 'number') distribution[`${r.kind}:${r.score}`] = (distribution[`${r.kind}:${r.score}`] || 0) + 1

    return res.status(200).json({
      days, overall: { ...overall, sent, answered, response_rate: sent ? Math.round((answered / sent) * 1000) / 10 : null },
      agents, trend, distribution,
      latest: rows.filter(r => r.status === 'answered').slice(0, 30),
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
