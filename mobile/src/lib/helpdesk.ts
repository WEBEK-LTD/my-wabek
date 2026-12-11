// Customer support tickets of the account's CRM (web API: pages/api/crm/tickets/*; rules: lib/crm-support/*).
// Not the app's own support/ screens, which are tickets to WABEK.

export const TICKET_STATUSES = ['open', 'pending', 'on_hold', 'resolved', 'closed'] as const
export type TicketStatus = (typeof TICKET_STATUSES)[number]
export const TICKET_PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const
export type TicketPriority = (typeof TICKET_PRIORITIES)[number]
export type TicketFilter = 'active' | TicketStatus

export interface HelpdeskPerson { id: string; name: string; email: string | null; role: string }
export interface HelpdeskCategory { id: string; name: string; color: string }

export interface Ticket {
  id: string
  number: number
  subject: string
  description: string | null
  status: TicketStatus
  priority: TicketPriority
  category_id: string | null
  contact_id: string | null
  conversation_id: string | null
  assignee_id: string | null
  source: string
  tags: string[]
  first_response_at: string | null
  first_response_due_at: string | null
  resolution_due_at: string | null
  sla_breached: boolean
  created_at: string
  updated_at: string
  contact?: { id: string; name: string | null; phone: string | null } | null
  category?: HelpdeskCategory | null
}

export interface TicketEvent { id: string; type: string; body: string | null; data: Record<string, unknown> | null; actor_id: string | null; created_at: string }

export interface TicketList { tickets: Ticket[]; total: number; counts: Record<string, number>; breached: number; people: HelpdeskPerson[]; categories: HelpdeskCategory[]; me: string }
export interface TicketDetail { ticket: Ticket; events: TicketEvent[]; people: HelpdeskPerson[]; categories: HelpdeskCategory[]; me: string }

type Tone = 'neutral' | 'success' | 'danger' | 'warning' | 'brand' | 'violet'
export const TICKET_TONE: Record<TicketStatus, Tone> = { open: 'brand', pending: 'warning', on_hold: 'violet', resolved: 'success', closed: 'neutral' }
export const PRIORITY_TONE: Record<TicketPriority, Tone> = { low: 'neutral', normal: 'brand', high: 'warning', urgent: 'danger' }

export const isClosed = (s: TicketStatus) => s === 'resolved' || s === 'closed'

export type SlaState = 'breached' | 'due_soon' | 'on_track' | null

/** SLA for an active ticket: breached, due within 2 hours, or on track. */
export function slaState(t: Pick<Ticket, 'status' | 'sla_breached' | 'first_response_at' | 'first_response_due_at' | 'resolution_due_at'>, now: number = Date.now()): { state: SlaState; due: string | null } {
  if (isClosed(t.status)) return { state: null, due: null }
  const due = !t.first_response_at && t.first_response_due_at ? t.first_response_due_at : t.resolution_due_at
  if (t.sla_breached) return { state: 'breached', due }
  if (!due) return { state: null, due: null }
  const ms = Date.parse(due) - now
  if (ms < 0) return { state: 'breached', due }
  return { state: ms <= 2 * 3600_000 ? 'due_soon' : 'on_track', due }
}

/** How a timeline event is drawn: a message bubble, an internal note, or a one-line system entry. */
export type ThreadKind = 'message' | 'note' | 'system'
export function threadKind(type: string): ThreadKind {
  if (type === 'comment' || type === 'created' || type === 'customer_notified') return 'message'
  if (type === 'note') return 'note'
  return 'system'
}
