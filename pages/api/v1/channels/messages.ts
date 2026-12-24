import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { v1Channels } from '@/lib/channels/v1'
import { sendOnChannel, upsertChannelConversation, type ChannelAccount } from '@/lib/channels/server'
import { isPlaceholderPhone } from '@/lib/channels/types'
import { apiSendContext, withApiSendLog } from '@/lib/message-logs/record'
import { getAllowedInstances } from '@/lib/inbox-access'
import { apiOutOfScope, apiRecordAccess, recipientOutOfScope } from '@/lib/governance/scope'

// POST /api/v1/channels/messages — send on a non-WhatsApp channel. Permission: send.
//   { conversation_id, text }                       reply in an existing channel conversation
//   { channel_account_id, contact_id, text }        SMS / email: start or continue the contact's thread
//   optional media: { media_url (https), media_type: image|video|audio|document }; email: subject (new thread)
// A file with text may go as two messages (docs: api/channels): file_id, text_error.
// The same rules as the inbox apply (Meta 24 h / 7-day window, text limits, SMS opt-out).
export const config = { maxDuration: 26 }
const UUID = /^[0-9a-f-]{36}$/i

async function handler(req: NextApiRequest, res: NextApiResponse) {
  const g = await v1Channels(req, res, { permission: 'send', methods: ['POST'] })
  if (!g) return
  const b = g.body
  // Message logs: failed requests are recorded with this key (withApiSendLog below).
  const logCtx = apiSendContext(req)
  logCtx.userId = g.auth.userId
  logCtx.apiKeyId = g.auth.keyId || null
  logCtx.channel = 'other' // the account's channel once known (below)
  logCtx.content = typeof b.text === 'string' ? b.text : null
  const db = supabaseAdmin()
  // Dashboard session of a member limited to some WhatsApp numbers: no channel conversations.
  if (g.auth.actualUserId && await getAllowedInstances(db, g.auth.actualUserId, g.auth.userId)) return res.status(403).json({ error: 'You do not have access to this conversation', code: 'instance_forbidden' })
  let conversationId = typeof b.conversation_id === 'string' && UUID.test(b.conversation_id) ? b.conversation_id : ''
  if (conversationId && await apiOutOfScope(g.auth, 'conversation', conversationId)) return res.status(404).json({ error: 'Not found' })
  if (!conversationId) {
    const accId = String(b.channel_account_id || ''), contactId = String(b.contact_id || '')
    if (!UUID.test(accId) || !UUID.test(contactId)) return res.status(400).json({ error: 'conversation_id, or channel_account_id and contact_id, required', code: 'invalid_target' })
    const [{ data: acc }, { data: contact }] = await Promise.all([
      db.from('channel_accounts').select('*').eq('id', accId).eq('user_id', g.auth.userId).maybeSingle(),
      db.from('contacts').select('id, phone, email, name').eq('id', contactId).eq('user_id', g.auth.userId).maybeSingle(),
    ])
    if (!acc || !contact || await recipientOutOfScope(await apiRecordAccess(g.auth), { contactId, channel_account_id: accId })) return res.status(404).json({ error: 'Not found' })
    const a = acc as ChannelAccount
    logCtx.channel = a.channel
    const { data: ident } = await db.from('channel_identities').select('id').eq('channel_account_id', a.id).eq('contact_id', contact.id).limit(1)
    if (!ident?.length) {
      // Only SMS and email can start a conversation; Meta and Telegram need the customer to write first.
      const ext = a.channel === 'sms' && !isPlaceholderPhone(contact.phone) ? String(contact.phone).replace(/\D/g, '')
        : a.channel === 'email' && contact.email ? String(contact.email).toLowerCase() : null
      if (!ext) return res.status(400).json({ error: 'The contact cannot be reached on this channel', code: 'no_identity' })
      await db.from('channel_identities').upsert({ user_id: g.auth.userId, contact_id: contact.id, channel: a.channel, channel_account_id: a.id, external_id: ext, display_name: contact.name || null }, { onConflict: 'channel_account_id,external_id', ignoreDuplicates: true })
    }
    conversationId = (await upsertChannelConversation(db, a, contact.id, { reopen: true })) || ''
    if (!conversationId) return res.status(500).json({ error: 'Failed to open the conversation' })
  }
  let media: Parameters<typeof sendOnChannel>[0]['media']
  if (b.media_url !== undefined) {
    const url = String(b.media_url || '')
    if (!/^https:\/\/\S+$/i.test(url) || !['image', 'video', 'audio', 'document'].includes(String(b.media_type))) return res.status(400).json({ error: 'Invalid media', code: 'invalid_media' })
    media = { url, type: b.media_type as 'image' }
  }
  const r = await sendOnChannel({ ownerId: g.auth.userId, actorId: g.auth.actualUserId || g.auth.userId, conversationId, text: typeof b.text === 'string' ? b.text : '', subject: typeof b.subject === 'string' ? b.subject : null, media, extraMeta: { source: 'api', sent_by: null, ...(g.auth.keyId ? { api_key_id: g.auth.keyId } : {}) } })
  if (r.ok) return res.status(200).json({ success: true, id: r.id, conversation_id: conversationId, ...(r.file_id ? { file_id: r.file_id } : {}), ...(r.text_error ? { text_error: { code: r.text_error.code, detail: r.text_error.error || null } } : {}) })
  // A provider error is already a failed messages row (sendOnChannel): not logged twice.
  if (r.code === 'provider_error') logCtx.record = false
  const status = r.code === 'not_found' ? 404 : r.code === 'provider_error' ? 502 : r.code === 'not_migrated' ? 503 : ['outside_window', 'opted_out', 'account_disabled', 'account_suspended'].includes(r.code) ? 403 : 400
  return res.status(status).json({ success: false, error: r.code, code: r.code, detail: r.error || null, conversation_id: conversationId })
}

// Message logs (Dashboard → Logs): failed requests of an authenticated caller.
export default withApiSendLog('/api/v1/channels/messages', handler)
