import type { NextApiRequest, NextApiResponse } from 'next'
import { requireChannels } from '@/lib/channels/plan'
import { sendOnChannel } from '@/lib/channels/server'
import { getAllowedInstances } from '@/lib/inbox-access'
import { outOfScope } from '@/lib/governance/scope'

// POST /api/channels/send — inbox reply on an Instagram / Messenger / Telegram /
// SMS / email conversation.
// { conversation_id, text?, media_url?, media_type?: image|video|audio|document, media_mime_type?, media_filename?,
//   attachments?: [{ url, type, mime_type?, filename? }] (email only, up to 5 files in total; sent as real attachments),
//   subject? (email: subject of a thread the customer has not written in) }
// → { success, id, mode?, file_id?, text_error? }: a file with text may go as two messages (lib/channels/rules
// textApart); `text_error` { code, detail, id } = the file was sent, its text was not  ·  errors carry `code`: outside_window (Meta: more than
// 7 days since the customer's last message), too_long, no_attachments, opted_out,
// no_identity, account_disabled, attachment_failed (a file could not be read), file_too_large, provider_error.
export const config = { maxDuration: 26 }
const MEDIA = new Set(['image', 'video', 'audio', 'document'])

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireChannels(req, res, { area: 'inbox', feature: 'allow_omnichannel', write: true })
  if (!ctx) return
  // Members limited to some WhatsApp numbers have no channel conversations.
  if (await getAllowedInstances(ctx.db, ctx.actorId, ctx.ownerId)) return res.status(403).json({ success: false, error: 'instance_forbidden', code: 'instance_forbidden', id: null })
  const b = (req.body || {}) as Record<string, unknown>
  const conversationId = String(b.conversation_id || '')
  if (!/^[0-9a-f-]{36}$/i.test(conversationId)) return res.status(400).json({ error: 'conversation_id required', code: 'invalid_conversation' })
  if (await outOfScope(ctx.user, 'conversation', conversationId)) return res.status(404).json({ success: false, error: 'not_found', code: 'not_found' })
  let media: Parameters<typeof sendOnChannel>[0]['media']
  if (b.media_url !== undefined) {
    const url = String(b.media_url || '')
    if (!/^https:\/\/[^\s]+$/i.test(url) || !MEDIA.has(String(b.media_type))) return res.status(400).json({ error: 'Invalid media', code: 'invalid_media' })
    media = { url, type: b.media_type as 'image', mime: typeof b.media_mime_type === 'string' ? b.media_mime_type : null, filename: typeof b.media_filename === 'string' ? b.media_filename.slice(0, 200) : null }
  }
  let attachments: Parameters<typeof sendOnChannel>[0]['attachments']
  if (Array.isArray(b.attachments)) {
    if (b.attachments.length > 5) return res.status(400).json({ error: 'Too many attachments', code: 'invalid_media' })
    attachments = []
    for (const raw of b.attachments as Record<string, unknown>[]) {
      const url = String(raw?.url || '')
      if (!/^https:\/\/[^\s]+$/i.test(url) || !MEDIA.has(String(raw?.type))) return res.status(400).json({ error: 'Invalid media', code: 'invalid_media' })
      attachments.push({ url, type: raw.type as 'document', mime: typeof raw.mime_type === 'string' ? raw.mime_type : null, filename: typeof raw.filename === 'string' ? raw.filename.slice(0, 200) : null })
    }
  }
  const r = await sendOnChannel({ ownerId: ctx.ownerId, actorId: ctx.actorId, conversationId, text: typeof b.text === 'string' ? b.text : '', media, attachments, subject: typeof b.subject === 'string' ? b.subject : null })
  if (r.ok) return res.status(200).json({ success: true, id: r.id, status: r.status, mode: r.mode || null, ...(r.file_id ? { file_id: r.file_id } : {}), ...(r.text_error ? { text_error: { code: r.text_error.code, detail: r.text_error.error || null, id: r.text_error.id || null } } : {}) })
  const status = r.code === 'not_found' ? 404 : r.code === 'provider_error' ? 502 : r.code === 'not_migrated' ? 503 : r.code === 'outside_window' || r.code === 'opted_out' || r.code === 'account_disabled' || r.code === 'account_suspended' ? 403 : 400
  return res.status(status).json({ success: false, error: r.code, code: r.code, detail: r.error || null, id: r.id || null, ...(r.code === 'outside_window' ? { outside_window: true } : {}) })
}
