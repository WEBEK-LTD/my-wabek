// Figures per person of the sales report. Replies and response times are counted by the
// database (report_reply_stats, migration 572); customer satisfaction here.
export interface AgentStats {
  member_id: string
  messages_sent: number
  conversations: number
  replies: number
  avg_response_min: number | null
  median_response_min: number | null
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
