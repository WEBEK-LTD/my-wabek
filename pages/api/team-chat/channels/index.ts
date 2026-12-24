import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAccountPerson, autoDbError, check, fieldErrors } from '@/lib/crm-automation/server'
import { accountPeople, canSee, ensureDefaultChannel, formerPeople, openDm, unreadByChannel, type ChannelRow } from '@/lib/crm-automation/team-chat'
import { effectiveStatus, isUuid, type PresenceRow } from '@/lib/crm-automation/logic'

const GENERAL: Record<string, string> = { en: 'general', ar: 'عام', fr: 'général', tr: 'genel' }

// GET  /api/team-chat/channels — my channels + DMs (unread counts), people of the account (availability)
// POST /api/team-chat/channels { kind: 'channel', name, topic? } | { kind: 'dm', member_id }
// Any person of the account; plan: allow_team_chat.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireAccountPerson(req, res, 'allow_team_chat')
  if (!ctx) return
  const { db, ownerId, actorId } = ctx
  try {
    const people = await accountPeople(db, ownerId)
    if (!people.some(p => p.id === actorId)) return res.status(403).json({ error: 'Not a member of this account', code: 'member_forbidden' })
    if (req.method === 'POST') {
      const b = (req.body || {}) as Record<string, unknown>
      if (b.kind === 'dm') {
        if (!isUuid(b.member_id) || b.member_id === actorId || !people.some(p => p.id === b.member_id)) return fieldErrors(res, [{ field: 'member_id', code: 'not_found' }])
        return res.status(200).json({ channel: await openDm(db, ownerId, actorId, b.member_id) })
      }
      const name = typeof b.name === 'string' ? b.name.trim().replace(/^#/, '').replace(/\s+/g, '-').toLowerCase().slice(0, 60) : ''
      if (!name) return fieldErrors(res, [{ field: 'name', code: 'required' }])
      const { data: dup } = await db.from('team_chat_channels').select('id').eq('user_id', ownerId).eq('kind', 'channel').ilike('name', name).is('archived_at', null).limit(1)
      if (dup?.length) return res.status(409).json({ error: 'A channel with this name exists', code: 'duplicate_name' })
      const topic = typeof b.topic === 'string' ? b.topic.trim().slice(0, 200) || null : null
      const row = check(await db.from('team_chat_channels').insert({ user_id: ownerId, kind: 'channel', name, topic, created_by: actorId }).select('*').single())
      return res.status(201).json({ channel: row })
    }
    const { data: owner } = await db.from('users').select('language').eq('id', ownerId).maybeSingle()
    await ensureDefaultChannel(db, ownerId, actorId, GENERAL[String(owner?.language || 'en')] || GENERAL.en)
    const [chans, unread, presence] = await Promise.all([
      db.from('team_chat_channels').select('*').eq('user_id', ownerId).is('archived_at', null).order('is_default', { ascending: false }).order('created_at').limit(300),
      unreadByChannel(db, ownerId, actorId),
      db.from('crm_member_presence').select('member_id, status, away_until').eq('user_id', ownerId),
    ])
    const list = ((check(chans) || []) as ChannelRow[]).filter(c => canSee(c, actorId))
    const pres = (presence.data || []) as PresenceRow[]
    const partner = (c: ChannelRow) => (c.kind === 'dm' ? (c.members || []).find(m => m !== actorId) || null : null)
    return res.status(200).json({
      me: actorId,
      channels: list.map(c => ({
        id: c.id, kind: c.kind, name: c.name, topic: c.topic, is_default: c.is_default, created_by: c.created_by,
        last_message_at: c.last_message_at, unread: unread.get(c.id) || 0,
        other_id: partner(c),
      })),
      people: people.map(p => ({ id: p.id, name: p.name, avatar_url: p.avatar_url, role: p.role, status: effectiveStatus(pres.find(x => x.member_id === p.id)) })),
      // Left the team: their direct chats can still be read.
      former: await formerPeople(db, people, list.filter(c => c.last_message_at).map(partner)),
    })
  } catch (e) {
    return autoDbError(res, e, 'team chat channels')
  }
}
