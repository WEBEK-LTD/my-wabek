// The AI switched off for one customer (contacts.ai_opted_out) and why
// (contacts.ai_paused_reason, migration 425) — server only.
import { isMissingDbObject } from '@/lib/db-compat'
import type { HandoffReason } from './core'
import type { DB } from './server'

/** The agent's hand-off, or the team's own switch. */
export type PauseReason = HandoffReason | 'manual'

export interface AiPause {
  opted_out: boolean
  /** Null while the AI is on, and when it is not known (paused before migration 425). */
  reason: PauseReason | null
  /** The pause ends with the conversation. A customer who asked for a person and the team's own switch stay as they are. */
  until_resolved: boolean
}

/** Null when the contact is not one of this account. */
export async function readAiPause(db: DB, ownerId: string, contactId: string): Promise<AiPause | null> {
  const { data, error } = await db.from('contacts').select('*').eq('id', contactId).eq('user_id', ownerId).maybeSingle()
  if (error) throw error
  if (!data) return null
  const reason: PauseReason | null = (data.ai_opted_out && data.ai_paused_reason) || null
  return { opted_out: !!data.ai_opted_out, reason, until_resolved: !!reason && reason !== 'explicit_request' && reason !== 'manual' }
}

/** Pauses the AI for a customer, or (null) switches it on again. */
export async function setAiPause(db: DB, ownerId: string, contactId: string, reason: PauseReason | null): Promise<void> {
  const save = (patch: Record<string, unknown>) => db.from('contacts').update(patch).eq('id', contactId).eq('user_id', ownerId)
  let { error } = await save({ ai_opted_out: reason !== null, ai_paused_reason: reason })
  if (isMissingDbObject(error)) ({ error } = await save({ ai_opted_out: reason !== null }))
  if (error) throw error
  // The anger that led to a hand-off is over, else the next message is handed off again.
  if (reason === null) await db.from('ai_conversation_insights').update({ sentiment: null, sentiment_score: null }).eq('user_id', ownerId).eq('contact_id', contactId).eq('sentiment', 'angry')
}

/** A conversation was resolved: a hand-off made in it is over and the AI answers the customer again. */
export async function endHandoff(db: DB, ownerId: string, conv: { id: string; contact_id: string }): Promise<void> {
  if (!(await readAiPause(db, ownerId, conv.contact_id))?.until_resolved) return
  const { data, error } = await db.from('ai_agent_actions').select('payload').eq('user_id', ownerId).eq('contact_id', conv.contact_id).eq('kind', 'handoff')
    .order('created_at', { ascending: false }).limit(1)
  if (error) throw error
  const handedOver = (data?.[0] as { payload?: { conversation_id?: string } } | undefined)?.payload?.conversation_id
  if (!handedOver || handedOver === conv.id) await setAiPause(db, ownerId, conv.contact_id, null)
}
