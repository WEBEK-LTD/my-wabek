import type { Conversation } from './types'

/** Conversations seen in lists, so a chat opens instantly (the API has no single-conversation GET). */
const cache = new Map<string, Conversation>()

export const rememberConversation = (c: Conversation) => { cache.set(c.id, c) }
export const rememberConversations = (list: Conversation[]) => { for (const c of list) cache.set(c.id, c) }
export const cachedConversation = (id: string) => cache.get(id) || null

/**
 * When each conversation was last opened in this app. Lists use it to hide a
 * badge the server may still report while POST /api/inbox/read is in flight
 * (or failed): unread messages older than this moment were seen.
 */
const readAt = new Map<string, number>()

export const noteConversationRead = (id: string) => { readAt.set(id, Date.now()) }

/** Unread count to show: the server's `unread` (GET /api/inbox), minus what was just read here. */
export function unreadCount(c: Conversation): number {
  const n = Number(c.unread ?? c.unread_count ?? 0) || 0
  if (n <= 0) return 0
  const seen = readAt.get(c.id)
  const last = c.last_message_at ? new Date(c.last_message_at).getTime() : NaN
  if (seen && (!Number.isFinite(last) || last <= seen)) return 0
  return n
}
