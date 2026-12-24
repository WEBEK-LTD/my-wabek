import type { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { isMissingDbObject } from '@/lib/db-compat'
import { requireChannels, chDbError } from '@/lib/channels/plan'
import { isPlaceholderPhone } from '@/lib/channels/types'
import { upsertChannelConversation, type ChannelAccount } from '@/lib/channels/server'
import { getAllowedInstances } from '@/lib/inbox-access'
import { outOfScope, recipientOutOfScope, recordAccess } from '@/lib/governance/scope'

// A contact's identities across channels (customer panel / contact page).
//   GET  ?contact_id=  → { identities: [{ channel, channel_account_id, account_name, external_id, display_name, username, last_seen_at }],
//                          can_start: [{ channel_account_id, channel, name }] }
//   POST { contact_id, channel_account_id } → starts (or opens) a conversation on an SMS / email
//        account the contact can be reached on (their phone / email) → { conversation_id }
// Members limited to some WhatsApp numbers have no channel conversations and cannot start one.
const UUID = /^[0-9a-f-]{36}$/i

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method === 'GET') {
    const user = await requireMemberAccess(req, res, 'inbox')
    if (!user) return
    const contactId = String(req.query.contact_id || '')
    if (!UUID.test(contactId)) return res.status(400).json({ error: 'contact_id required' })
    const db = supabaseAdmin()
    const { data: contact } = await db.from('contacts').select('id, phone, email').eq('id', contactId).eq('user_id', user.userId).maybeSingle()
    if (!contact || await outOfScope(user, 'contact', contactId)) return res.status(404).json({ error: 'Contact not found' })
    const [{ data: idents, error }, { data: accounts }, limited] = await Promise.all([
      db.from('channel_identities').select('channel, channel_account_id, external_id, display_name, username, last_seen_at').eq('user_id', user.userId).eq('contact_id', contactId).order('last_seen_at', { ascending: false, nullsFirst: false }),
      db.from('channel_accounts').select('id, channel, name, status').eq('user_id', user.userId),
      getAllowedInstances(db, user.actualUserId || user.userId, user.userId),
    ])
    if (error) {
      if (isMissingDbObject(error)) return res.status(200).json({ identities: [], can_start: [] })
      return res.status(500).json({ error: 'Failed to load identities' })
    }
    const names = new Map((accounts || []).map(a => [a.id, a.name]))
    const reachable = (accounts || []).filter(a => !limited && a.status !== 'disabled' && (
      (a.channel === 'sms' && contact.phone && !isPlaceholderPhone(contact.phone)) || (a.channel === 'email' && contact.email)))
    return res.status(200).json({
      identities: (idents || []).map(i => ({ ...i, account_name: i.channel_account_id ? names.get(i.channel_account_id) || null : null })),
      can_start: reachable.map(a => ({ channel_account_id: a.id, channel: a.channel, name: a.name })),
    })
  }

  if (req.method === 'POST') {
    const ctx = await requireChannels(req, res, { area: 'inbox', feature: 'allow_omnichannel', write: true })
    if (!ctx) return
    if (await getAllowedInstances(ctx.db, ctx.actorId, ctx.ownerId)) return res.status(403).json({ error: 'instance_forbidden', code: 'instance_forbidden' })
    const contactId = String(req.body?.contact_id || ''), accountId = String(req.body?.channel_account_id || '')
    if (!UUID.test(contactId) || !UUID.test(accountId)) return res.status(400).json({ error: 'contact_id and channel_account_id required' })
    const [{ data: contact }, { data: acc, error }] = await Promise.all([
      ctx.db.from('contacts').select('id, phone, email, name').eq('id', contactId).eq('user_id', ctx.ownerId).maybeSingle(),
      ctx.db.from('channel_accounts').select('*').eq('id', accountId).eq('user_id', ctx.ownerId).maybeSingle(),
    ])
    if (error) return chDbError(res, error, 'identity start')
    if (!contact || !acc || await recipientOutOfScope(await recordAccess(ctx.user), { contactId, channel_account_id: accountId })) return res.status(404).json({ error: 'Not found' })
    const a = acc as ChannelAccount
    const ext = a.channel === 'sms' && !isPlaceholderPhone(contact.phone) ? String(contact.phone).replace(/\D/g, '')
      : a.channel === 'email' && contact.email ? String(contact.email).toLowerCase() : null
    if (!ext) return res.status(400).json({ error: 'not_reachable', code: 'not_reachable' })
    await ctx.db.from('channel_identities').upsert({ user_id: ctx.ownerId, contact_id: contact.id, channel: a.channel, channel_account_id: a.id, external_id: ext, display_name: contact.name || null }, { onConflict: 'channel_account_id,external_id', ignoreDuplicates: true })
    const conversationId = await upsertChannelConversation(ctx.db, a, contact.id, { reopen: true })
    if (!conversationId) return res.status(500).json({ error: 'Failed to start the conversation' })
    return res.status(200).json({ conversation_id: conversationId })
  }
  return res.status(405).json({ error: 'Method not allowed' })
}
