// What report_reply_stats() and report_typed_replies() (migration 572) count, in plain code: the
// stand-in database of the tests answers with it. A customer "turn" starts with the first inbound
// message after the last reply; the first outbound message within 24 hours answers it and is
// credited to the person who typed it. Automated replies (bots, AI, flows, status texts sent by a
// click) close the turn without crediting anyone.
import type { Row } from '../governance/fake-postgrest'
import type { AgentStats } from '../../lib/reports/core/agents'
import { avg, median } from '../../lib/reports/core/agents'
import { writtenBy } from '../../lib/ai-review-core'

export interface MsgRow { contact_id: string | null; direction: 'inbound' | 'outbound'; created_at: string; sent_by?: string | null }

export interface SenderColumns { sent_by: string | null; source: string | null; automated: string | null }
export const typedBy = (m: SenderColumns & { direction: string }): string | null =>
  writtenBy({ direction: m.direction, meta: { sent_by: m.sent_by, source: m.source, automated: m.automated !== 'false' } })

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


/** The rows as the database function gives them, for messages with sent_by, source and automated as columns. */
export function replyRpc(messages: Row[], a: Row): Row[] {
  const day = 86400000, from = Date.parse(String(a.p_from)), to = Date.parse(String(a.p_to))
  let msgs = messages.filter(m => m.user_id === a.p_user && Date.parse(String(m.created_at)) >= from - day && Date.parse(String(m.created_at)) < to)
    .map(m => ({ contact_id: m.contact_id, direction: m.direction, created_at: m.created_at, sent_by: typedBy(m as unknown as SenderColumns & { direction: string }) }) as MsgRow)
  if (a.p_members) { const theirs = new Set(msgs.filter(m => m.sent_by && (a.p_members as string[]).includes(m.sent_by)).map(m => m.contact_id)); msgs = msgs.filter(m => theirs.has(m.contact_id)) }
  const r = agentStats(msgs, from, to)
  const row = (x: AgentStats, member_id: string | null, unanswered: number | null): Row => ({ member_id, messages_sent: x.messages_sent, conversations: x.conversations, replies: x.replies, avg_minutes: x.avg_response_min, median_minutes: x.median_response_min, unanswered })
  return [...r.agents.map(x => row(x, x.member_id, null)), row({ ...r.team, member_id: '', messages_sent: 0, conversations: 0, replies: r.team.answered }, null, r.team.unanswered)]
}
