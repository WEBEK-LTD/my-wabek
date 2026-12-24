// Internal team chat (#106): channels + direct messages between the people of
// one account, with links to conversations / deals / contacts. Server-only.
import type { JWTPayload } from '@/lib/auth'
import { isMissingDbObject } from '@/lib/db-compat'
import { accountPeople, check, type DB, type Person } from './server'
import { clip, notifyPerson } from './notify'
import { dmKey, extractMentions, sanitizeRefs, type ChatRef } from './logic'

export interface ChannelRow {
  id: string; user_id: string; kind: 'channel' | 'dm'; name: string | null; topic: string | null; members: string[]
  dm_key: string | null; is_default: boolean; archived_at: string | null; created_by: string | null; last_message_at: string | null; created_at: string
}

export const isAccountAdmin = (u: JWTPayload) => !u.actualUserId || u.memberRole === 'admin'

export function canSee(c: Pick<ChannelRow, 'kind' | 'members'>, personId: string): boolean {
  return c.kind === 'channel' || (c.members || []).includes(personId)
}

/** The account's "general" channel (created on first use). */
export async function ensureDefaultChannel(db: DB, ownerId: string, actorId: string, name: string): Promise<void> {
  const { data } = await db.from('team_chat_channels').select('id').eq('user_id', ownerId).eq('is_default', true).limit(1)
  if (data?.length) return
  const { error } = await db.from('team_chat_channels').insert({ user_id: ownerId, kind: 'channel', name, is_default: true, created_by: actorId })
  if (error && (error as { code?: string }).code !== '23505') throw error
}

export async function loadChannel(db: DB, ownerId: string, id: string): Promise<ChannelRow | null> {
  const { data, error } = await db.from('team_chat_channels').select('*').eq('id', id).eq('user_id', ownerId).maybeSingle()
  if (error) throw error
  return (data as ChannelRow) || null
}

/** Names of people who are not in the account any more but wrote messages, or have a direct chat, here. */
export async function formerPeople(db: DB, people: Person[], ids: (string | null | undefined)[]): Promise<{ id: string; name: string }[]> {
  const here = new Set(people.map(p => p.id))
  const gone = Array.from(new Set(ids.filter((id): id is string => !!id && !here.has(id))))
  if (!gone.length) return []
  const rows = check(await db.from('users').select('id, name, email').in('id', gone.slice(0, 200))) || []
  return (rows as { id: string; name: string | null; email: string }[]).map(u => ({ id: u.id, name: u.name || u.email }))
}

export async function openDm(db: DB, ownerId: string, me: string, other: string): Promise<ChannelRow> {
  const key = dmKey(me, other)
  const { data: existing } = await db.from('team_chat_channels').select('*').eq('user_id', ownerId).eq('kind', 'dm').eq('dm_key', key).maybeSingle()
  if (existing) return existing as ChannelRow
  const { data, error } = await db.from('team_chat_channels').insert({ user_id: ownerId, kind: 'dm', members: [me, other], dm_key: key, created_by: me }).select('*').single()
  if (error) {
    if ((error as { code?: string }).code === '23505') {
      const { data: again } = await db.from('team_chat_channels').select('*').eq('user_id', ownerId).eq('kind', 'dm').eq('dm_key', key).single()
      return again as ChannelRow
    }
    throw error
  }
  return data as ChannelRow
}

export async function unreadByChannel(db: DB, ownerId: string, me: string): Promise<Map<string, number>> {
  const { data, error } = await db.rpc('team_chat_unread', { p_owner: ownerId, p_member: me })
  if (error) { if (!isMissingDbObject(error)) console.error('[team-chat] unread failed:', error.message); return new Map() }
  return new Map(((data || []) as { channel_id: string; unread: number }[]).map(r => [r.channel_id, Number(r.unread) || 0]))
}

/** Moves a person's read marker to `until`, the time of the newest message they were shown. Never back. */
export async function markChannelRead(db: DB, p: { ownerId: string; channelId: string; person: string; until: string }): Promise<void> {
  const cur = check(await db.from('team_chat_reads').select('last_read_at').eq('channel_id', p.channelId).eq('member_id', p.person).maybeSingle())
  if (cur && Date.parse(cur.last_read_at) > Date.parse(p.until)) return
  check(await db.from('team_chat_reads').upsert({ channel_id: p.channelId, member_id: p.person, user_id: p.ownerId, last_read_at: p.until }, { onConflict: 'channel_id,member_id' }))
}

/** Post a message; notifies @mentioned people and the other person of a DM (first unread only). */
export async function postMessage(db: DB, p: {
  ownerId: string; channel: ChannelRow; author: string; authorName: string; body: string; refs: unknown; people: Person[]
}): Promise<Record<string, unknown>> {
  const body = p.body.trim().slice(0, 4000)
  const refs: ChatRef[] = sanitizeRefs(p.refs)
  const peopleIds = new Set(p.people.map(x => x.id))
  const mentions = extractMentions(body).filter(id => peopleIds.has(id) && id !== p.author && canSee(p.channel, id))
  const { data: msg, error } = await db.from('team_chat_messages').insert({ user_id: p.ownerId, channel_id: p.channel.id, author_id: p.author, body, refs, mentions }).select('*').single()
  if (error) throw error
  await db.from('team_chat_channels').update({ last_message_at: new Date().toISOString() }).eq('id', p.channel.id)

  const preview = clip(body.replace(/@\[([^\]]{1,80})\]\([0-9a-f-]{36}\)/gi, '@$1').replace(/\s+/g, ' ').trim(), 160)
  const link = `/dashboard/team-chat?channel=${p.channel.id}`
  for (const id of mentions) {
    await notifyPerson({
      ownerId: p.ownerId, to: id, channels: ['in_app', 'push'], code: 'team_chat_mention',
      params: { by: clip(p.authorName, 60), channel: clip(p.channel.name || '', 40), preview },
      title: `${p.authorName} mentioned you in #${p.channel.name || ''}`, body: preview, link,
      push: { kind: 'team_chat', vars: { by: clip(p.authorName, 60), preview }, extra: { channel_id: p.channel.id } },
    })
  }
  if (p.channel.kind === 'dm') {
    const other = (p.channel.members || []).find(m => m !== p.author)
    if (other && !mentions.includes(other)) {
      const { data: read } = await db.from('team_chat_reads').select('last_read_at').eq('channel_id', p.channel.id).eq('member_id', other).maybeSingle()
      const { count } = await db.from('team_chat_messages').select('id', { count: 'exact', head: true }).eq('channel_id', p.channel.id)
        .eq('author_id', p.author).is('deleted_at', null).gt('created_at', (read?.last_read_at as string) || '1970-01-01T00:00:00Z').neq('id', msg.id)
      if (!count) {
        await notifyPerson({
          ownerId: p.ownerId, to: other, channels: ['in_app', 'push'], code: 'team_chat_dm',
          params: { by: clip(p.authorName, 60), preview }, title: `Message from ${p.authorName}`, body: preview, link,
          push: { kind: 'team_chat', vars: { by: clip(p.authorName, 60), preview }, extra: { channel_id: p.channel.id } },
        })
      }
    }
  }
  return msg as Record<string, unknown>
}

export function messageOut(m: Record<string, unknown>) {
  const deleted = !!m.deleted_at
  return {
    id: m.id, channel_id: m.channel_id, author_id: m.author_id, body: deleted ? '' : m.body, refs: deleted ? [] : m.refs || [],
    mentions: m.mentions || [], edited_at: m.edited_at ?? null, deleted: deleted, created_at: m.created_at,
  }
}

export { accountPeople }
