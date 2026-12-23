// Agent performance from the message log (pure). A customer "turn" starts with
// the first inbound message after the last reply; the first outbound message
// a person typed (typedBy) within 24 hours answers it and is credited to that
// person. Automated replies (bots, AI, flows, status texts sent by a click)
// close the turn without crediting anyone.
import { writtenBy } from '@/lib/ai-review-core'

export interface MsgRow { contact_id: string | null; direction: 'inbound' | 'outbound'; created_at: string; sent_by?: string | null }

/** Columns of messages that say who typed one. */
export const SENDER_COLUMNS = 'sent_by:meta->>sent_by, source:meta->>source, automated:meta->>automated'
export interface SenderColumns { sent_by: string | null; source: string | null; automated: string | null }
export const typedBy = (m: SenderColumns & { direction: string }): string | null =>
  writtenBy({ direction: m.direction, meta: { sent_by: m.sent_by, source: m.source, automated: m.automated !== 'false' } })

export interface AgentStats {
  member_id: string
  messages_sent: number
  conversations: number
  replies: number
  avg_response_min: number | null
  median_response_min: number | null
}

const WINDOW_MS = 24 * 3600 * 1000

/** Turns that STARTED in [fromMs, toMs) count; messages before fromMs only give context. */
export function agentStats(msgs: MsgRow[], fromMs: number, toMs: number): { agents: AgentStats[]; team: { avg_response_min: number | null; median_response_min: number | null; answered: number; unanswered: number } } {
  const byContact = new Map<string, MsgRow[]>()
  for (const m of msgs) {
    if (!m.contact_id) continue
    const a = byContact.get(m.contact_id)
    if (a) a.push(m); else byContact.set(m.contact_id, [m])
  }
  const sent = new Map<string, number>()
  const convs = new Map<string, Set<string>>()
  const times = new Map<string, number[]>()
  const all: number[] = []
  let unanswered = 0
  for (const [cid, list] of Array.from(byContact.entries())) {
    list.sort((a, b) => a.created_at.localeCompare(b.created_at))
    let turnStart: number | null = null
    for (const m of list) {
      const t = Date.parse(m.created_at)
      if (m.direction === 'inbound') {
        if (turnStart === null) turnStart = t
        continue
      }
      const who = m.sent_by || null
      if (who && t >= fromMs && t < toMs) {
        sent.set(who, (sent.get(who) || 0) + 1)
        const s = convs.get(who) || new Set<string>(); s.add(cid); convs.set(who, s)
      }
      if (turnStart !== null) {
        if (turnStart >= fromMs && turnStart < toMs) {
          if (who && t - turnStart <= WINDOW_MS) {
            const mins = (t - turnStart) / 60000
            const arr = times.get(who) || []; arr.push(mins); times.set(who, arr); all.push(mins)
          } else if (!who) { /* automated reply: not a person's response */ } else unanswered++
        }
        turnStart = null
      }
    }
    if (turnStart !== null && turnStart >= fromMs && turnStart < toMs) unanswered++
  }
  const ids = new Set<string>([...Array.from(sent.keys()), ...Array.from(times.keys())])
  const agents = Array.from(ids).map(id => {
    const ts = times.get(id) || []
    return {
      member_id: id, messages_sent: sent.get(id) || 0, conversations: convs.get(id)?.size || 0, replies: ts.length,
      avg_response_min: avg(ts), median_response_min: median(ts),
    }
  }).sort((a, b) => b.conversations - a.conversations || b.messages_sent - a.messages_sent)
  return { agents, team: { avg_response_min: avg(all), median_response_min: median(all), answered: all.length, unanswered } }
}

export function avg(xs: number[]): number | null {
  return xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null
}
export function median(xs: number[]): number | null {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  const v = s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2
  return Math.round(v * 10) / 10
}

/** CSAT surveys (1–5): average and share of 4–5 answers; NPS (0–10): promoters − detractors. */
export interface SurveyRow { kind: 'csat' | 'nps'; score: number | null; agent_id: string | null; status: string }
export function csatBy(rows: SurveyRow[]): Map<string, { csat_avg: number | null; csat_pct: number | null; answers: number }> {
  const m = new Map<string, number[]>()
  for (const r of rows) {
    if (r.kind !== 'csat' || r.status !== 'answered' || r.score === null || r.score === undefined) continue
    const k = r.agent_id || ''
    const a = m.get(k) || []; a.push(Number(r.score)); m.set(k, a)
    const t = m.get('*') || []; t.push(Number(r.score)); m.set('*', t)
  }
  const out = new Map<string, { csat_avg: number | null; csat_pct: number | null; answers: number }>()
  for (const [k, xs] of Array.from(m.entries())) {
    out.set(k, { csat_avg: avg(xs), csat_pct: xs.length ? Math.round((xs.filter(x => x >= 4).length / xs.length) * 1000) / 10 : null, answers: xs.length })
  }
  return out
}
