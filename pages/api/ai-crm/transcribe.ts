import type { NextApiRequest, NextApiResponse } from 'next'
import { check, requireAi, sendError, isUuid } from '@/lib/ai-crm/server'
import { transcribeMessage } from '@/lib/ai-crm/transcribe'
import { getAllowedInstances } from '@/lib/inbox-access'
import { readableMessages, recordAccess } from '@/lib/governance/scope'

/**
 * POST /api/ai-crm/transcribe { message_id } — transcribe one voice note now (retry from the inbox).
 * Consumes one unit of the transcription quota. Nothing is sent to the customer.
 */
const STATUS: Record<string, number> = { done: 200, exists: 200, off: 409, quota: 429, too_large: 413, failed: 502, not_audio: 400, not_configured: 503 }

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ error: 'Method not allowed' }) }
  const ctx = await requireAi(req, res, 'inbox', { write: true, feature: 'transcription' })
  if (!ctx) return
  const id = (req.body || {}).message_id
  if (!isUuid(id)) return res.status(400).json({ error: 'message_id is required', code: 'invalid_fields' })
  try {
    const allowed = await getAllowedInstances(ctx.db, ctx.actorId, ctx.ownerId)
    if (allowed && !check(await ctx.db.from('messages').select('id').eq('id', id).eq('user_id', ctx.ownerId).in('instance_id', allowed).maybeSingle())) {
      return res.status(404).json({ error: 'Message not found', code: 'not_found' })
    }
    if (!(await readableMessages(await recordAccess(ctx.user), [id])).length) return res.status(404).json({ error: 'Message not found', code: 'not_found' })
    const r = await transcribeMessage(ctx.ownerId, id, { force: true, answer: false })
    const { data } = await ctx.db.from('ai_message_annotations').select('message_id, transcript, transcript_lang, transcript_status, audio_seconds').eq('message_id', id).eq('user_id', ctx.ownerId).maybeSingle()
    return res.status(STATUS[r] || 500).json({ outcome: r, code: r, annotation: data || null })
  } catch (e) {
    return sendError(res, e)
  }
}
