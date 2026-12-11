// Zapier / Make: the trigger + action catalog and payload shapes. Pure (no
// imports from server code) — used by the public API (/api/v1/hooks/*), the
// dashboard page and the unit tests.
//
// Triggers are the outgoing webhook events (lib/outgoing-webhooks.ts
// WEBHOOK_EVENTS) delivered to REST-hook subscriptions as
//   { event, created_at, data }
// Zapier / Make need one flat object with an `id` per item: flattenEventData().
//
// Actions are the EXISTING public endpoints (no second write path):
//   create / update contact → POST /api/v1/contacts         (upsert by phone)
//   create deal             → POST /api/v1/crm/deals
//   create task             → POST /api/v1/crm/tasks
//   send WhatsApp message   → POST /api/v1/send

export type TriggerKey =
  | 'contact_created' | 'message_received' | 'message_sent' | 'opt_out' | 'opt_in'
  | 'deal.created' | 'deal.stage_changed' | 'deal.won' | 'deal.lost'
  | 'order.paid' | 'ticket.created' | 'appointment.booked'

export interface TriggerDef {
  key: TriggerKey
  /** Key of the payload's nested record ('deal', 'order' …) or null when the data is already flat. */
  nested: string | null
  /** Plan feature on WABEK's side needed for the event to be emitted (informational). */
  requires: 'allow_crm_api' | 'allow_commerce' | 'allow_helpdesk' | 'allow_appointments' | null
  /** Fields documented for mapping in Zapier / Make (flattened shape). */
  fields: string[]
}

export const TRIGGERS: TriggerDef[] = [
  { key: 'contact_created', nested: null, requires: null, fields: ['id', 'contact_id', 'phone', 'name', 'email', 'tags', 'source'] },
  { key: 'message_received', nested: null, requires: null, fields: ['id', 'message_id', 'from', 'name', 'message', 'type', 'media_url', 'contact_id', 'instance_id'] },
  { key: 'message_sent', nested: null, requires: null, fields: ['id', 'message_id', 'to', 'message', 'type', 'contact_id', 'instance_id'] },
  { key: 'opt_out', nested: null, requires: null, fields: ['id', 'phone', 'contact_id', 'opted_out', 'source'] },
  { key: 'opt_in', nested: null, requires: null, fields: ['id', 'phone', 'contact_id', 'opted_out', 'source'] },
  { key: 'deal.created', nested: 'deal', requires: 'allow_crm_api', fields: ['id', 'title', 'value', 'currency', 'status', 'pipeline_id', 'stage_id', 'contact_id', 'created_at'] },
  { key: 'deal.stage_changed', nested: 'deal', requires: 'allow_crm_api', fields: ['id', 'title', 'value', 'currency', 'status', 'stage_id', 'from_stage__name', 'to_stage__name', 'contact_id'] },
  { key: 'deal.won', nested: 'deal', requires: 'allow_crm_api', fields: ['id', 'title', 'value', 'currency', 'contact_id', 'closed_at'] },
  { key: 'deal.lost', nested: 'deal', requires: 'allow_crm_api', fields: ['id', 'title', 'value', 'currency', 'lost_reason', 'contact_id', 'closed_at'] },
  { key: 'order.paid', nested: 'order', requires: 'allow_commerce', fields: ['id', 'number', 'customer_name', 'customer_phone', 'currency', 'total', 'amount_paid', 'payment_method', 'status', 'contact_id', 'created_at'] },
  { key: 'ticket.created', nested: 'ticket', requires: 'allow_helpdesk', fields: ['id', 'number', 'subject', 'description', 'priority', 'status', 'source', 'contact_id', 'created_at'] },
  { key: 'appointment.booked', nested: 'appointment', requires: 'allow_appointments', fields: ['id', 'customer_name', 'customer_phone', 'customer_email', 'starts_at', 'ends_at', 'status', 'source', 'service_id', 'staff_id', 'contact_id'] },
]

export const TRIGGER_KEYS = TRIGGERS.map(t => t.key)
export const isTriggerKey = (v: unknown): v is TriggerKey => typeof v === 'string' && (TRIGGER_KEYS as string[]).includes(v)
export const triggerDef = (k: string) => TRIGGERS.find(t => t.key === k) || null

export type ActionKey = 'upsert_contact' | 'create_deal' | 'create_task' | 'send_message'
export interface ActionDef {
  key: ActionKey
  method: 'POST'
  path: string
  /** API key scope the endpoint checks. */
  scope: 'contacts:write' | 'crm:write' | 'send'
  fields: { key: string; required: boolean; type: 'string' | 'number' | 'string[]' | 'datetime' }[]
}

export const ACTIONS: ActionDef[] = [
  { key: 'upsert_contact', method: 'POST', path: '/api/v1/contacts', scope: 'contacts:write', fields: [
    { key: 'phone', required: true, type: 'string' }, { key: 'name', required: false, type: 'string' },
    { key: 'email', required: false, type: 'string' }, { key: 'tags', required: false, type: 'string[]' },
  ] },
  { key: 'create_deal', method: 'POST', path: '/api/v1/crm/deals', scope: 'crm:write', fields: [
    { key: 'title', required: true, type: 'string' }, { key: 'value', required: false, type: 'number' },
    { key: 'currency', required: false, type: 'string' }, { key: 'pipeline_id', required: false, type: 'string' },
    { key: 'stage_id', required: false, type: 'string' }, { key: 'contact_id', required: false, type: 'string' },
    { key: 'expected_close_date', required: false, type: 'string' }, { key: 'notes', required: false, type: 'string' },
  ] },
  { key: 'create_task', method: 'POST', path: '/api/v1/crm/tasks', scope: 'crm:write', fields: [
    { key: 'title', required: true, type: 'string' }, { key: 'description', required: false, type: 'string' },
    { key: 'priority', required: false, type: 'string' }, { key: 'due_at', required: false, type: 'datetime' },
    { key: 'contact_id', required: false, type: 'string' }, { key: 'deal_id', required: false, type: 'string' },
  ] },
  { key: 'send_message', method: 'POST', path: '/api/v1/send', scope: 'send', fields: [
    { key: 'to', required: true, type: 'string' }, { key: 'message', required: true, type: 'string' },
    { key: 'instance_id', required: false, type: 'string' },
  ] },
]

export const HOOK_SOURCES = ['zapier', 'make', 'rest_hook'] as const
export type HookSource = (typeof HOOK_SOURCES)[number]
export const hookSource = (v: unknown): HookSource => (HOOK_SOURCES as readonly string[]).includes(String(v)) ? v as HookSource : 'rest_hook'

/** Label stored on the zapier_hooks row ("Zapier · New contact"). */
export function hookLabel(source: HookSource, event: string, label?: unknown): string {
  const custom = typeof label === 'string' ? label.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 80) : ''
  const name = source === 'zapier' ? 'Zapier' : source === 'make' ? 'Make' : 'REST hook'
  return custom ? `${name} · ${custom}` : `${name} · ${event}`
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/**
 * One flat object per event for Zapier / Make: the nested record ({deal: {…}})
 * spread at the top level, other keys kept; nested objects become `a__b`
 * (from_stage.name → from_stage__name); arrays are kept. Always has `id`.
 */
export function flattenEventData(event: string, data: Record<string, unknown>, fallbackId?: string): Record<string, unknown> {
  const def = triggerDef(event)
  let base: Record<string, unknown> = { ...data }
  if (def?.nested && isObj(data[def.nested])) {
    const inner = data[def.nested] as Record<string, unknown>
    base = { ...inner }
    for (const [k, v] of Object.entries(data)) if (k !== def.nested) base[k] = v
  }
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(base)) {
    if (isObj(v)) for (const [k2, v2] of Object.entries(v)) out[`${k}__${k2}`] = isObj(v2) ? JSON.stringify(v2) : v2
    else out[k] = v
  }
  if (out.id === undefined || out.id === null || out.id === '') {
    out.id = (out.contact_id as string) || (out.message_id as string) || fallbackId || `${event}:${String(out.phone || out.created_at || '')}`
  }
  return out
}

// ── Payloads of the events added for Zapier / Make (emitted by their areas) ──

const pick = (src: Record<string, unknown>, keys: string[]) => Object.fromEntries(keys.filter(k => k in src).map(k => [k, src[k] ?? null]))
const num = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v))

export function orderPayload(o: Record<string, unknown>) {
  return {
    order: {
      ...pick(o, ['id', 'number', 'status', 'payment_status', 'payment_method', 'currency', 'customer_name', 'customer_phone', 'contact_id', 'source', 'created_at', 'updated_at']),
      total: num(o.total), amount_paid: num(o.amount_paid), subtotal: num(o.subtotal), delivery_fee: num(o.delivery_fee),
    },
  }
}

export function ticketPayload(t: Record<string, unknown>) {
  return { ticket: pick(t, ['id', 'number', 'subject', 'description', 'priority', 'status', 'source', 'tags', 'contact_id', 'conversation_id', 'assignee_id', 'first_response_due_at', 'resolution_due_at', 'created_at']) }
}

export function appointmentPayload(a: Record<string, unknown>) {
  return {
    appointment: {
      ...pick(a, ['id', 'service_id', 'staff_id', 'contact_id', 'customer_name', 'customer_phone', 'customer_email', 'starts_at', 'ends_at', 'status', 'source', 'currency', 'notes', 'created_at']),
      price: num(a.price), deposit_amount: num(a.deposit_amount),
    },
  }
}

/** A REST-hook target must be https and not too long; SSRF is checked again at delivery (safeFetch). */
export function validTargetUrl(v: unknown): string | null {
  if (typeof v !== 'string' || v.length > 2000) return null
  try {
    const u = new URL(v.trim())
    if (u.protocol !== 'https:' || u.username || u.password) return null
    return u.toString()
  } catch { return null }
}
