import type { NextApiRequest, NextApiResponse } from 'next'
import { callStats, check, requireVoiceVideo, sendError, usageMonthStart, type CallStats } from '@/lib/voice-video/server'
import { escapeFilterValue } from '@/lib/security'
import { applyContactAccess, innerContact } from '@/lib/governance/scope'
import { newestAfter, nextAfter } from '@/lib/page-cursor'

const OUTCOMES = ['answered', 'booked', 'order', 'lead', 'forwarded', 'callback', 'voicemail', 'cap_reached', 'disabled', 'abandoned']
export const CALL_LIST_COLS = 'id, number_id, provider, from_number, to_number, contact_id, status, outcome, language, mode, started_at, ended_at, duration_seconds, billable_minutes, turns, summary, voicemail, recording_path, recording_url, followup_status, appointment_id, order_id, deal_id, callback_task_id, cost_estimate'

/**
 * GET /api/voice/calls?number_id=&outcome=&q=&before=&limit=
 * Newest first; `before` (`next_before` of the last page, or a time) pages. The first page also has this month's stats.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireVoiceVideo(req, res, 'voice')
  if (!ctx) return
  const { db, userId, records } = ctx
  const q = req.query as Record<string, string>
  const limit = Math.max(1, Math.min(100, parseInt(q.limit || '30', 10) || 30))
  try {
    let query = applyContactAccess(db.from('voice_calls').select(innerContact(CALL_LIST_COLS, records)).eq('user_id', userId), records)
    if (q.number_id && /^[0-9a-f-]{36}$/i.test(q.number_id)) query = query.eq('number_id', q.number_id)
    if (q.outcome && OUTCOMES.includes(q.outcome)) query = query.eq('outcome', q.outcome)
    const term = (q.q || '').replace(/[^0-9+]/g, '').slice(0, 20)
    if (term.length >= 3) query = query.ilike('from_number', `%${escapeFilterValue(term)}%`)
    const rows = (check(await newestAfter(query as any, 'started_at', q.before).limit(limit + 1)) || []) as any[]
    const page = rows.slice(0, limit)
    const contactIds = Array.from(new Set(page.map(r => r.contact_id).filter(Boolean)))
    const numberIds = Array.from(new Set(page.map(r => r.number_id).filter(Boolean)))
    const [contacts, numbers] = await Promise.all([
      contactIds.length ? db.from('contacts').select('id, name, phone').in('id', contactIds) : Promise.resolve({ data: [] }),
      numberIds.length ? db.from('voice_numbers').select('id, label, phone_number').in('id', numberIds) : Promise.resolve({ data: [] }),
    ])
    const cMap = new Map(((contacts.data || []) as any[]).map(c => [c.id, c]))
    const nMap = new Map(((numbers.data || []) as any[]).map(n => [n.id, n]))
    const calls = page.map(r => ({
      ...r, recording_url: undefined, has_recording: !!(r.recording_path || r.recording_url),
      contact: r.contact_id ? cMap.get(r.contact_id) || null : null, number: r.number_id ? nMap.get(r.number_id) || null : null,
    }))
    let stats: CallStats | null = null
    if (!q.before) {
      stats = await callStats(ctx, usageMonthStart())
    }
    return res.status(200).json({ calls, next_before: rows.length > limit ? nextAfter(page, 'started_at', limit) : null, stats })
  } catch (e) { return sendError(res, e) }
}
