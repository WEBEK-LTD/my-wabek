import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAi, sendError, check, isUuid } from '@/lib/ai-crm/server'
import { recordOriginal } from '@/lib/ai-crm/translate'
import { getAllowedInstances } from '@/lib/inbox-access'
import { readableMessages, recordAccess } from '@/lib/governance/scope'

/**
 * GET  /api/ai-crm/annotations?message_ids=a,b,… (≤ 200) — transcripts / translations / originals per message
 * POST /api/ai-crm/annotations { wa_message_id | message_id, original, original_lang?, translation_lang } — keep the
 *      agent's original text of a reply that was translated before sending (message_id: replies on other channels)
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') { res.setHeader('Allow', 'GET, POST'); return res.status(405).json({ error: 'Method not allowed' }) }
  const ctx = await requireAi(req, res, 'inbox', req.method === 'POST' ? { write: true } : {})
  if (!ctx) return
  try {
    if (req.method === 'POST') {
      const b = (req.body || {}) as Record<string, unknown>
      const waMessageId = typeof b.wa_message_id === 'string' ? b.wa_message_id.slice(0, 200) : ''
      const messageId = isUuid(b.message_id) ? b.message_id : undefined
      if ((!waMessageId && !messageId) || typeof b.original !== 'string' || !b.original.trim() || typeof b.translation_lang !== 'string') {
        return res.status(400).json({ error: 'wa_message_id or message_id, original and translation_lang are required', code: 'invalid_fields' })
      }
      const ok = await recordOriginal(ctx.ownerId, { waMessageId, messageId, original: b.original, originalLang: typeof b.original_lang === 'string' ? b.original_lang : null, translationLang: b.translation_lang })
      return res.status(ok ? 200 : 404).json({ ok })
    }
    const ids = await readableMessages(await recordAccess(ctx.user), String(req.query.message_ids || '').split(',').filter(isUuid).slice(0, 200))
    if (!ids.length) return res.status(200).json({ annotations: {} })
    const allowed = await getAllowedInstances(ctx.db, ctx.actorId, ctx.ownerId)
    const q = ctx.db.from('ai_message_annotations')
      .select(`message_id, transcript, transcript_lang, transcript_status, audio_seconds, translation, translation_lang, original_text, original_lang${allowed ? ', messages!inner(instance_id)' : ''}`)
      .eq('user_id', ctx.ownerId).in('message_id', ids)
    const rows = (check(await (allowed ? q.in('messages.instance_id', allowed) : q)) || []) as unknown as { message_id: string }[]
    res.setHeader('Cache-Control', 'no-store')
    return res.status(200).json({ annotations: Object.fromEntries(rows.map(r => [r.message_id, r])) })
  } catch (e) {
    return sendError(res, e)
  }
}
