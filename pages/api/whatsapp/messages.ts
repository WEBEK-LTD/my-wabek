import { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireMemberAccess } from '@/lib/auth'
import { getAllowedInstances } from '@/lib/inbox-access'
import { isChannel } from '@/lib/channels/types'
import { ofFormerNumber } from '@/lib/number-removal'
import { messageFilter, recordAccess, threadRowsInScope } from '@/lib/governance/scope'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * GET ?contact_id=&instance_id=&limit=50[&page=N | &before=<created_at ISO>]
 * Messages oldest → newest. `before` returns the page just before that time
 * (thread "load older"); `has_more` says whether older ones remain.
 * `channel_account_id` = the thread on one channel account; `channel` alone =
 * the thread of that channel whose account was removed ('whatsapp': no messages
 * of other channels). Without both, every message of the contact / number.
 * `former_instance_id` instead of `instance_id`: the thread of a deleted number.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  // Members whose inbox level is 'none' may not read conversations.
  const user = await requireMemberAccess(req, res, 'inbox')
  if (!user) return
  const db = supabaseAdmin()

  if (req.method === 'GET') {
    const { contact_id, instance_id, page = '1', limit = '50', before } = req.query
    // Unified inbox (migration 250): a channel conversation's thread.
    const channelAccountId = typeof req.query.channel_account_id === 'string' && UUID_RE.test(req.query.channel_account_id) ? req.query.channel_account_id : null
    const channel = isChannel(req.query.channel) ? req.query.channel : null
    const formerId = typeof req.query.former_instance_id === 'string' && UUID_RE.test(req.query.former_instance_id) ? req.query.former_instance_id : null
    const pageNum = Math.max(1, parseInt(page as string) || 1)
    const limitNum = Math.min(Math.max(1, parseInt(limit as string) || 50), 100)
    const offset = (pageNum - 1) * limitNum
    const beforeIso = typeof before === 'string' && !Number.isNaN(Date.parse(before)) ? before : null
    if (contact_id !== undefined && (typeof contact_id !== 'string' || !UUID_RE.test(contact_id))) return res.status(400).json({ error: 'Invalid contact_id' })
    if (instance_id !== undefined && instance_id !== '' && (typeof instance_id !== 'string' || !UUID_RE.test(instance_id))) return res.status(400).json({ error: 'Invalid instance_id' })

    let query = db.from('messages').select('*, contacts(name, phone)', { count: 'exact' })
      .eq('user_id', user.userId)
      .order('created_at', { ascending: false })
    query = beforeIso ? query.lt('created_at', beforeIso).limit(limitNum) : query.range(offset, offset + limitNum - 1)

    // Team members limited to some inboxes only see those instances' messages.
    const allowed = await getAllowedInstances(db, user.actualUserId || user.userId, user.userId)
    if (instance_id && allowed && !allowed.includes(String(instance_id))) {
      return res.status(403).json({ error: 'You do not have access to this inbox' })
    }

    const access = await recordAccess(user)
    if (contact_id) {
      const threads = await messageFilter(access, contact_id)
      if (!threads) return res.status(404).json({ error: 'Conversation not found' })
      query = threads(query.eq('contact_id', contact_id))
    }
    // (Members limited to some numbers see no channel threads: instance_id is NULL there.)
    if (channelAccountId) query = allowed ? query.in('instance_id', allowed).eq('channel_account_id', channelAccountId) : query.eq('channel_account_id', channelAccountId)
    else {
      if (channel) query = query.eq('channel', channel)
      if (channel && channel !== 'whatsapp') query = query.is('channel_account_id', null)
      if (instance_id) query = query.eq('instance_id', instance_id as string)
      else if (allowed) query = query.in('instance_id', allowed)
      else if (formerId) query = query.or(ofFormerNumber(formerId))
    }

    const { data, error, count } = await query
    if (error) return res.status(500).json({ error: 'Failed to load messages' })
    const rows = contact_id ? data || [] : await threadRowsInScope(access, data || [])
    const hasMore = beforeIso ? (count || 0) > rows.length : (count || 0) > offset + rows.length
    return res.status(200).json({ messages: rows.reverse(), total: count, page: pageNum, has_more: hasMore })
  }

  return res.status(405).json({ error: 'Method not allowed' })
}
