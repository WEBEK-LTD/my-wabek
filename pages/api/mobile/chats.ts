import type { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { compactChat, compactMessage, replyProblem } from '@/lib/watch-chats'
import inbox from '../inbox/index'
import markRead from '../inbox/read'
import messages from '../whatsapp/messages'
import whatsappSend from '../whatsapp/chat-send'
import channelSend from '../channels/send'

// The chats for a watch, and the reply typed or spoken into a notification (phone or watch).
//   GET                 → { chats: [{ id, name, preview, at, unread, mine }] }        open chats, newest first
//   GET ?id= | ?contact_id=&instance_id=  → { id, messages: [{ id, text, at, mine }] }            the last 20, oldest first; marks it read
//   POST { id | contact_id + instance_id / channel_account_id, text } → { success }   or { code } (lib/watch-chats.ts)
// The inbox endpoints do the work and the permission checks; here is only the small answer.
export const config = { maxDuration: 26 }

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const uuid = (v: unknown) => (typeof v === 'string' && UUID_RE.test(v) ? v : null)
type Handler = (req: NextApiRequest, res: NextApiResponse) => unknown
type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

/** What another endpoint answers to this person, without sending it. */
async function ask(handler: Handler, req: NextApiRequest, res: NextApiResponse, as: { method: string; query?: Json; body?: Json }): Promise<{ status: number; body: Json }> {
  const out = { status: 200, body: {} as Json }
  const answer = Object.create(res, {
    status: { value(s: number) { out.status = s; return answer } },
    json: { value(b: Json) { out.body = b; return answer } },
    end: { value() { return answer } },
  }) as NextApiResponse
  const asked = Object.create(req, { method: { value: as.method }, query: { value: as.query || {} }, body: { value: as.body } }) as NextApiRequest
  await handler(asked, answer)
  return out
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  res.setHeader('Cache-Control', 'no-store')

  if (req.method === 'GET' && req.query.id === undefined && req.query.contact_id === undefined) {
    const r = await ask(inbox, req, res, { method: 'GET', query: { status: 'open', limit: '30' } })
    if (r.status !== 200) return res.status(r.status).json(r.body)
    return res.status(200).json({ chats: (r.body.conversations as Json[] || []).map(compactChat) })
  }

  const user = await requireMemberAccess(req, res, 'inbox')
  if (!user) return
  const b = (req.method === 'GET' ? req.query : req.body || {}) as Json
  const id = uuid(b.id)
  const contact = uuid(b.contact_id)
  if (!id && !contact) return res.status(400).json({ error: 'Chat not found', code: 'not_found' })
  let q = supabaseAdmin().from('conversation_assignments')
    .select('id, contact_id, channel, instance_id, former_instance_id, channel_account_id').eq('owner_id', user.userId)
  if (id) q = q.eq('id', id)
  else {
    q = q.eq('contact_id', contact!)
    const account = uuid(b.channel_account_id), number = uuid(b.instance_id)
    q = account ? q.eq('channel_account_id', account) : number ? q.eq('instance_id', number) : q
  }
  const { data } = await q.order('last_message_at', { ascending: false }).limit(1)
  const conv = data?.[0] as Json | undefined
  if (!conv) return res.status(404).json({ error: 'Chat not found', code: 'not_found' })

  if (req.method === 'GET') {
    const r = await ask(messages, req, res, {
      method: 'GET',
      query: {
        contact_id: conv.contact_id, channel: conv.channel || undefined, limit: '20',
        ...(conv.channel_account_id ? { channel_account_id: conv.channel_account_id } : conv.instance_id ? { instance_id: conv.instance_id } : { former_instance_id: conv.former_instance_id || undefined }),
      },
    })
    if (r.status !== 200) return res.status(r.status).json(r.body)
    const read = await ask(markRead, req, res, { method: 'POST', body: { conversation_id: conv.id } })
    // Outside the records this member may see.
    if (read.status === 404) return res.status(404).json({ error: 'Chat not found', code: 'not_found' })
    return res.status(200).json({ id: conv.id, messages: (r.body.messages as Json[] || []).map(compactMessage) })
  }

  const text = typeof b.text === 'string' ? b.text.trim().slice(0, 4000) : ''
  if (!text) return res.status(400).json({ error: 'text required', code: 'empty' })
  if (!conv.channel_account_id && !conv.instance_id) return res.status(409).json({ error: 'The number of this chat was removed', code: 'number_removed' })
  const { data: who } = await supabaseAdmin().from('contacts').select('phone').eq('id', conv.contact_id).eq('user_id', user.userId).maybeSingle()
  const r = conv.channel_account_id
    ? await ask(channelSend, req, res, { method: 'POST', body: { conversation_id: conv.id, text } })
    : await ask(whatsappSend, req, res, { method: 'POST', body: { instance_id: conv.instance_id, contact_id: conv.contact_id, to: who?.phone || '', text } })
  if (r.status !== 200) return res.status(r.status).json({ error: String(r.body.error || 'not sent'), code: replyProblem(r.body) })
  // Who answers has read it.
  await ask(markRead, req, res, { method: 'POST', body: { conversation_id: conv.id } }).catch(() => null)
  return res.status(200).json({ success: true })
}
