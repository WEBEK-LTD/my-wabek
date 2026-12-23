import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAi, sendError, check } from '@/lib/ai-crm/server'
import { getAllowedInstances } from '@/lib/inbox-access'

/**
 * GET /api/ai-crm/transcripts?q=&before=&limit≤50 — voice-note transcripts of the account, newest first;
 * `q` searches the text (full-text, any language). For the AI page "Voice notes" tab.
 * A member limited to some numbers gets the voice notes of those numbers.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return res.status(405).json({ error: 'Method not allowed' }) }
  const ctx = await requireAi(req, res, ['inbox', 'ai_agent'])
  if (!ctx) return
  try {
    const limit = Math.min(50, Math.max(1, parseInt(String(req.query.limit || '30'), 10) || 30))
    const allowed = await getAllowedInstances(ctx.db, ctx.actorId, ctx.ownerId)
    let qb = ctx.db.from('ai_message_annotations').select(`message_id, contact_id, transcript, transcript_lang, audio_seconds, created_at${allowed ? ', messages!inner(instance_id)' : ''}`)
      .eq('user_id', ctx.ownerId).not('transcript', 'is', null).order('created_at', { ascending: false }).limit(limit)
    if (allowed) qb = qb.in('messages.instance_id', allowed)
    const q = String(req.query.q || '').trim().slice(0, 100)
    if (q) qb = qb.textSearch('transcript', q.split(/\s+/).filter(Boolean).map(w => w.replace(/[^\p{L}\p{N}]/gu, '')).filter(Boolean).join(' & ') || q, { config: 'simple' })
    const before = Date.parse(String(req.query.before || ''))
    if (Number.isFinite(before)) qb = qb.lt('created_at', new Date(before).toISOString())
    const rows = (check(await qb) || []) as unknown as { contact_id: string | null }[]
    const ids = Array.from(new Set(rows.map(r => r.contact_id).filter((x): x is string => !!x)))
    const { data: contacts } = ids.length ? await ctx.db.from('contacts').select('id, name, phone').eq('user_id', ctx.ownerId).in('id', ids) : { data: [] }
    res.setHeader('Cache-Control', 'no-store')
    return res.status(200).json({ transcripts: rows, contacts: contacts || [], has_more: rows.length === limit })
  } catch (e) {
    return sendError(res, e)
  }
}
