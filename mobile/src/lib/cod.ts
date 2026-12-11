// Cash-on-delivery confirmation queue (web API: pages/api/crm/cod/orders*; rules: lib/crm-qw/cod.ts, logic.ts).

export const COD_STATUSES = ['pending', 'awaiting_reply', 'reschedule_requested', 'confirmed', 'rescheduled', 'cancelled', 'no_answer', 'flagged', 'failed', 'not_required'] as const
export type CodStatus = (typeof COD_STATUSES)[number]

/** Server filters: "waiting" and "attention" are groups (pages/api/crm/cod/orders.ts). */
export type CodFilter = 'waiting' | 'attention' | 'confirmed' | 'cancelled' | 'all'
export const COD_FILTERS: CodFilter[] = ['waiting', 'attention', 'confirmed', 'cancelled', 'all']
export const WAITING: CodStatus[] = ['pending', 'awaiting_reply', 'reschedule_requested']
export const ATTENTION: CodStatus[] = ['failed', 'flagged', 'no_answer']

export interface CodOrder {
  id: string
  source: string
  order_number: string | null
  contact_id: string | null
  customer_name: string | null
  phone: string
  currency: string | null
  total: number
  items: { name: string; quantity?: number; price?: number }[] | null
  shipping_address: string | null
  payment_status: string
  status: CodStatus
  risk_score: number
  risk_reasons: string[] | null
  sent_at: string | null
  replied_at: string | null
  reply_text: string | null
  rescheduled_to: string | null
  status_reason: string | null
  send_error: string | null
  created_at: string
}

export interface CodKpis { orders: number; confirmed: number; cancelled: number; noAnswer: number; awaiting: number; flagged: number; failed: number; confirmationRate: number | null }

export interface CodList {
  orders: CodOrder[]
  total: number
  page: number
  pageSize: number
  kpis: CodKpis
  currency: string
  enabled: boolean
  plan: { allowed: boolean; limit: number; used: number }
}

type Tone = 'neutral' | 'success' | 'danger' | 'warning' | 'brand' | 'violet'
export const COD_TONE: Record<CodStatus, Tone> = {
  pending: 'neutral', awaiting_reply: 'brand', reschedule_requested: 'violet', confirmed: 'success', rescheduled: 'success',
  cancelled: 'danger', no_answer: 'warning', flagged: 'warning', failed: 'danger', not_required: 'neutral',
}

/** Still needs a decision from the team (confirm / cancel buttons shown). */
export const isUndecided = (s: CodStatus) => !['confirmed', 'rescheduled', 'cancelled', 'not_required'].includes(s)

/** The confirmation message can be (re)sent. */
export const canSend = (s: CodStatus) => !['confirmed', 'rescheduled', 'cancelled'].includes(s)

/** Same thresholds as scoreOrderRisk on the server. */
export const riskLevel = (score: number): 'low' | 'medium' | 'high' => (score >= 60 ? 'high' : score >= 30 ? 'medium' : 'low')

/** "2 × Blue shirt, Cap +1" */
export function itemsSummary(items: CodOrder['items'], max = 2): { text: string; more: number } {
  const list = Array.isArray(items) ? items.filter(i => i && i.name) : []
  const text = list.slice(0, max).map(i => (i.quantity && i.quantity !== 1 ? `${i.quantity} × ${i.name}` : i.name)).join(', ')
  return { text, more: Math.max(0, list.length - max) }
}

/** Local YYYY-MM-DD, `daysBack` days before today (the queue looks back over this window). */
export function isoDay(daysBack = 0, now: Date = new Date()): string {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysBack)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
