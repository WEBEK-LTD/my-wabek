// Journey goals of the AI sales agent (migration 331, ai_agent_goals) —
// server only. A journey that hands a customer to the agent leaves its
// instruction here; runAgentTurn adds it to the owner's brief until it expires
// or the agent hands the conversation to a person. Never throws.
import { isMissingDbObject } from '@/lib/db-compat'
import type { DB } from './server'

export const GOAL_TTL_MS = 7 * 24 * 3600 * 1000

/** Clean journey instruction (≤ 1000 chars, no control characters). */
export function cleanGoal(v: unknown): string {
  return typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, 1000) : ''
}

export async function activeGoal(db: DB, ownerId: string, contactId: string | null): Promise<string | null> {
  if (!contactId) return null
  try {
    const { data, error } = await db.from('ai_agent_goals').select('goal, expires_at').eq('user_id', ownerId).eq('contact_id', contactId).maybeSingle()
    if (error) { if (!isMissingDbObject(error)) console.error('[ai-agent] goal read:', error.message); return null }
    const row = data as { goal: string; expires_at: string } | null
    return row && Date.parse(row.expires_at) > Date.now() ? row.goal : null
  } catch { return null }
}

export async function setGoal(db: DB, row: {
  ownerId: string; contactId: string; goal: string; channel: string; instanceId: string | null
  conversationId: string | null; journeyId?: string | null; enrolmentId?: string | null
}): Promise<boolean> {
  const now = new Date()
  const { error } = await db.from('ai_agent_goals').upsert({
    user_id: row.ownerId, contact_id: row.contactId, goal: row.goal, channel: row.channel, instance_id: row.instanceId,
    conversation_id: row.conversationId, journey_id: row.journeyId || null, enrolment_id: row.enrolmentId || null,
    expires_at: new Date(now.getTime() + GOAL_TTL_MS).toISOString(), updated_at: now.toISOString(),
  }, { onConflict: 'user_id,contact_id' })
  if (error && !isMissingDbObject(error)) console.error('[ai-agent] goal save:', error.message)
  return !error
}

export async function clearGoal(db: DB, ownerId: string, contactId: string | null): Promise<void> {
  if (!contactId) return
  try { await db.from('ai_agent_goals').delete().eq('user_id', ownerId).eq('contact_id', contactId) } catch { /* table missing */ }
}
