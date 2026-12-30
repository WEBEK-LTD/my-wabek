// The small shapes a watch reads (pages/api/mobile/chats.ts).
import { failureReason, type FailureReason } from './message-logs/reasons'

type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

/** A file has no text of its own on a watch: the kind, as a word the watch app has a text for. */
const KINDS = new Set(['image', 'video', 'audio', 'document', 'sticker', 'location', 'contacts', 'template', 'interactive', 'reaction'])
const kindOf = (m: Row) => (m.type && KINDS.has(m.type) ? String(m.type) : null)
const words = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '')

export function compactChat(c: Row) {
  const m = (c.last_message || {}) as Row
  const text = words(m.content, 90)
  return {
    id: String(c.id),
    name: words(c.contacts?.name, 60) || words(c.channel_identity?.display_name, 60) || words(c.channel_identity?.username, 60) || (c.contacts?.phone ? `+${String(c.contacts.phone).replace(/^\+/, '')}` : ''),
    preview: text,
    kind: text ? null : kindOf(m),
    at: c.last_message_at || m.created_at || null,
    unread: Number(c.unread) || 0,
    mine: m.direction === 'outbound',
  }
}

export function compactMessage(m: Row) {
  const text = typeof m.content === 'string' ? m.content.trim().slice(0, 1200) : ''
  return { id: String(m.id), text, kind: kindOf(m), at: m.created_at, mine: m.direction === 'outbound', failed: m.status === 'failed' }
}

export type ReplyProblem = 'outside_window' | 'number_offline' | 'opted_out' | 'limit' | 'not_found' | 'failed'

const PROBLEM: Partial<Record<FailureReason, ReplyProblem>> = {
  outside_window: 'outside_window',
  opted_out: 'opted_out', marketing_opt_out: 'opted_out', blocked_contact: 'opted_out',
  plan_limit: 'limit', budget_cap: 'limit', spam_limit: 'limit', pair_limit: 'limit', rate_limit: 'limit',
  disconnected: 'number_offline', wa_web_unreachable: 'number_offline', no_instance: 'number_offline', number_not_registered: 'number_offline', token_expired: 'number_offline',
}

/** Why a reply was not sent, as one of a few words the watch and the notification have a text for. */
export function replyProblem(body: Row): ReplyProblem {
  if (body.outside_window) return 'outside_window'
  if (body.code === 'account_disabled' || body.code === 'instance_not_found') return 'number_offline'
  if (body.code === 'not_found') return 'not_found'
  return PROBLEM[(body.reason || failureReason(body.code, body.error)) as FailureReason] || 'failed'
}
