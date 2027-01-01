// The team took over a conversation (server only). Once a person answers the
// customer the AI keeps quiet. It answers again only when the customer has
// waited `ai_settings.staff_wait_minutes` without an answer of a person, and
// then goes on until the team writes again. Resolving the conversation, or
// "Turn AI back on" in the inbox, ends the wait too
// (conversation_assignments.ai_resumed_at, migration 578).
import { isMediaPlaceholder } from '@/lib/bot-text'
import { enqueueBotJob } from '@/lib/bot-jobs'
import { channelTargetOf, messageScopeColumn } from '@/lib/channels/bot-target'
import type { DB } from './server'

export const DEFAULT_STAFF_WAIT = 60

/** Minutes a customer waits for a person; 0: the AI only comes back once the conversation is resolved. */
export function staffWaitMinutes(settings: { staff_wait_minutes?: unknown } | null | undefined): number {
  const n = Number(settings?.staff_wait_minutes ?? DEFAULT_STAFF_WAIT)
  return Number.isFinite(n) && n >= 0 ? Math.min(Math.floor(n), 1440) : DEFAULT_STAFF_WAIT
}

/**
 * Outbound messages of a person, as an or() filter: typed or sent from the inbox or the app, a typed
 * ticket reply, products or a form somebody sent, and what was written on the phone itself.
 * Status texts, codes, campaigns and the API are not a person taking over.
 */
const BY_STAFF = [
  'meta->>source.in.(live_chat,wa_flow_dashboard)',
  'and(meta->>source.eq.support_reply,meta->>automated.eq.false)',
  'and(meta->>source.eq.commerce,meta->>sent_by.not.is.null)',
  'and(meta->>source.eq.channel_echo,meta->>automated.is.null)',
].join(',')
const BY_BOTS = ['ai_assistant', 'chatbot', 'automation']

/** One customer on one number (or channel account). */
export interface Thread { userId: string; contactId: string; scope: 'instance_id' | 'channel_account_id'; scopeId: string }
export const threadOf = (userId: string, contactId: string, instanceId: string, instance: unknown): Thread =>
  ({ userId, contactId, scope: messageScopeColumn(instance), scopeId: instanceId })

const outbound = (db: DB, t: Thread) => db.from('messages').select('created_at')
  .eq('user_id', t.userId).eq('contact_id', t.contactId).eq(t.scope, t.scopeId).eq('direction', 'outbound')

/** When a person of the team last answered (after `since`), or null. */
export async function lastStaffReply(db: DB, t: Thread, since?: string | null): Promise<string | null> {
  let q = outbound(db, t).or(BY_STAFF)
  if (since) q = q.gt('created_at', since)
  const { data, error } = await q.order('created_at', { ascending: false }).limit(1)
  if (error) throw error
  return (data?.[0] as { created_at: string } | undefined)?.created_at || null
}

interface Conv { id: string; status: string | null; ai_resumed_at?: string | null }
async function conversationOf(db: DB, t: Thread): Promise<Conv | null> {
  const { data, error } = await db.from('conversation_assignments').select('*')
    .eq('owner_id', t.userId).eq('contact_id', t.contactId).eq(t.scope, t.scopeId).limit(1)
  if (error) throw error
  return (data?.[0] as Conv | undefined) || null
}

/** Since when the team has this conversation (the AI keeps quiet), or null. */
export async function staffHold(db: DB, t: Thread): Promise<string | null> {
  return lastStaffReply(db, t, (await conversationOf(db, t))?.ai_resumed_at)
}

/** The AI has the conversation again: what the team wrote before `at` no longer holds it back. */
export async function resumeAi(db: DB, t: Thread, at = new Date()): Promise<void> {
  const { error } = await db.from('conversation_assignments').update({ ai_resumed_at: at.toISOString() })
    .eq('owner_id', t.userId).eq('contact_id', t.contactId).eq(t.scope, t.scopeId)
  if (error) throw error
}

export type StaffTurn =
  /** Answer now. `text`: everything the customer wrote that nobody answered (a wait that is over). */
  | { act: 'answer'; text?: string; held?: boolean }
  | { act: 'wait'; until: Date }
  | { act: 'quiet' }

/** What voice notes say, where they were transcribed. */
async function transcripts(db: DB, ids: string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map()
  const { data } = await db.from('ai_message_annotations').select('message_id, transcript').in('message_id', ids)
  return new Map(((data || []) as { message_id: string; transcript: string | null }[]).filter(a => a.transcript?.trim()).map(a => [a.message_id, a.transcript!.trim()]))
}

/**
 * Whether the AI answers a message now. `waited`: this is the scheduled look
 * after a wait, not a message that just came in.
 */
export async function staffTurn(db: DB, t: Thread, p: { minutes: number; waited: boolean; now?: number }): Promise<StaffTurn> {
  const now = p.now ?? Date.now()
  const conv = await conversationOf(db, t)
  const held = await lastStaffReply(db, t, conv?.ai_resumed_at)
  if (!held && !p.waited) return { act: 'answer' }
  if (held && !p.minutes) return { act: 'quiet' }
  // Resolved or spam meanwhile: the team is done with it.
  if (p.waited && conv && (conv.status === 'resolved' || conv.status === 'spam')) return { act: 'quiet' }

  const { data: bot, error: botError } = await outbound(db, t).in('meta->>source', BY_BOTS).order('created_at', { ascending: false }).limit(1)
  if (botError) throw botError
  const answered = [held, (bot?.[0] as { created_at: string } | undefined)?.created_at].filter((x): x is string => !!x).sort((a, b) => Date.parse(a) - Date.parse(b)).pop()
  let q = db.from('messages').select('id, content, created_at').eq('user_id', t.userId).eq('contact_id', t.contactId).eq(t.scope, t.scopeId).eq('direction', 'inbound')
  if (answered) q = q.gt('created_at', answered)
  // The newest ones: a customer who wrote more than this has waited long enough in any case.
  const { data, error } = await q.order('created_at', { ascending: false }).limit(20)
  if (error) throw error
  const rows = ((data || []) as { id: string; content: string | null; created_at: string }[]).reverse()
  const spoken = await transcripts(db, rows.filter(m => isMediaPlaceholder(m.content)).map(m => m.id))
  // Photos and files without a word are for the team: the AI does not answer them anywhere.
  const open = rows.map(m => ({ at: m.created_at, text: spoken.get(m.id) || (isMediaPlaceholder(m.content) ? '' : String(m.content || '').trim()) })).filter(m => m.text)
  if (!open.length) return p.waited ? { act: 'quiet' } : { act: 'wait', until: new Date(now + p.minutes * 60_000) }
  if (held) {
    const until = Date.parse(open[0].at) + p.minutes * 60_000
    // A message that just came in always waits for the scheduled look: the team is writing with the customer.
    if (!p.waited || until > now + 5000) return { act: 'wait', until: new Date(Math.max(until, now)) }
  }
  return { act: 'answer', text: open.map(m => m.text).join('\n').slice(-4000), held: !!held }
}

/** Jobs of this conversation that wait for the team. */
const waiting = (db: DB, t: Thread, conversationId?: string) => {
  const q = db.from('bot_scheduled_jobs').select('id').eq('user_id', t.userId).eq('kind', 'ai_reply').eq('status', 'pending')
    .eq('payload->>contact_id', t.contactId).eq('payload->>after_staff', 'true')
  return conversationId ? q.eq('payload->>channel_conversation_id', conversationId) : q.eq('instance_id', t.scopeId)
}

/** Looks again at `until` whether somebody answered (one look per conversation). */
export async function lookAgain(db: DB, t: Thread, p: { until: Date; instance: unknown; from: string; contactName?: string; agentMode?: string }): Promise<void> {
  const target = channelTargetOf(p.instance)
  const { data, error } = await waiting(db, t, target?.conversationId).limit(1)
  if (error) throw error
  if (data?.length) return
  await enqueueBotJob({
    userId: t.userId, instanceId: target ? null : t.scopeId, kind: 'ai_reply', runAt: p.until,
    payload: {
      from: p.from, message: '', contact_id: t.contactId, contact_name: p.contactName || null, after_staff: true,
      ...(target ? { channel_conversation_id: target.conversationId, agent_mode: p.agentMode || 'default' } : {}),
    },
  })
}

/** "Turn AI back on": a customer who waits is answered at the next run (within a minute). */
export async function resumeNow(db: DB, t: Thread, conversationId: string): Promise<void> {
  await resumeAi(db, t)
  const { data } = await waiting(db, t, t.scope === 'channel_account_id' ? conversationId : undefined)
  const ids = ((data || []) as { id: string }[]).map(r => r.id)
  if (ids.length) await db.from('bot_scheduled_jobs').update({ run_at: new Date().toISOString() }).in('id', ids).eq('status', 'pending')
}

/**
 * The turns of a prompt without the messages that are being answered (`current`
 * comes separately): the last ones of the customer, one or several.
 */
export function withoutCurrent<T>(turns: T[], current: string, customerText: (turn: T) => string | null): T[] {
  const asked = `\n${current.trim()}\n`
  let end = turns.length - 1
  while (end >= 0 && customerText(turns[end]) === null) end--
  const out = [...turns]
  for (let i = end; i >= 0; i--) {
    const text = customerText(turns[i])
    if (text === null || !asked.includes(`\n${text.trim()}\n`)) break
    out.splice(i, 1)
  }
  return out
}
