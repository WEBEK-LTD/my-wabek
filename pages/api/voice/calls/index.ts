import type { NextApiRequest, NextApiResponse } from 'next'
import { check, requireVoiceVideo, sendError } from '@/lib/voice-video/server'
import { escapeFilterValue } from '@/lib/security'
import { applyContactAccess, innerContact } from '@/lib/governance/scope'

const OUTCOMES = ['answered', 'booked', 'order', 'lead', 'forwarded', 'callback', 'voicemail', 'cap_reached', 'disabled', 'abandoned']
export const CALL_LIST_COLS = 'id, number_id, provider, from_number, to_number, contact_id, status, outcome, language, mode, started_at, ended_at, duration_seconds, billable_minutes, turns, summary, voicemail, recording_path, recording_url, followup_status, appointment_id, order_id, deal_id, callback_task_id, cost_estimate'

/**
 * GET /api/voice/calls?number_id=&outcome=&q=&before=&limit=
 * Newest first; `before` (ISO) pages. The first page also has this month's stats.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireVoiceVideo(req, res, 'voice')
  if (!ctx) return
  const { db, userId, records } = ctx
  const q = req.query as Record<string, string>
  const limit = Math.max(1, Math.min(100, parseInt(q.limit || '30', 10) || 30))
  try {
    let query = applyContactAccess(db.from('voice_calls').select(innerContact(CALL_LIST_COLS, records)).eq('user_id', userId), records).order('started_at', { ascending: false }).limit(limit + 1)
    if (q.number_id && /^[0-9a-f-]{36}$/i.test(q.number_id)) query = query.eq('number_id', q.number_id)
    if (q.outcome && OUTCOMES.includes(q.outcome)) query = query.eq('outcome', q.outcome)
    if (q.before && !Number.isNaN(Date.parse(q.before))) query = query.lt('started_at', new Date(q.before).toISOString())
    const term = (q.q || '').replace(/[^0-9+]/g, '').slice(0, 20)
    if (term.length >= 3) query = query.ilike('from_number', `%${escapeFilterValue(term)}%`)
    const rows = (check(await query) || []) as any[]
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
    let stats = null
    if (!q.before) {
      const since = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1)).toISOString()
      const { data: month } = await applyContactAccess(db.from('voice_calls').select(innerContact('outcome, billable_minutes, duration_seconds', records)).eq('user_id', userId), records).gte('started_at', since).limit(20000)
      const m = (month || []) as unknown as { outcome: string | null; billable_minutes: number; duration_seconds: number | null }[]
      stats = {
        calls: m.length,
        minutes: m.reduce((s, r) => s + (Number(r.billable_minutes) || 0), 0),
        resolved: m.filter(r => ['booked', 'order', 'lead', 'answered'].includes(String(r.outcome))).length,
        booked: m.filter(r => r.outcome === 'booked' || r.outcome === 'order').length,
        handed_off: m.filter(r => ['forwarded', 'callback', 'voicemail'].includes(String(r.outcome))).length,
        avg_seconds: m.length ? Math.round(m.reduce((s, r) => s + (Number(r.duration_seconds) || 0), 0) / m.length) : 0,
      }
    }
    return res.status(200).json({ calls, next_before: rows.length > limit ? page[page.length - 1].started_at : null, stats })
  } catch (e) { return sendError(res, e) }
}
