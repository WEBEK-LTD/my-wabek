// The automatic messages WABEK sends to customers, and what an approved
// template for each of them can contain. Pure: shared by the senders,
// /api/whatsapp/message-templates and the settings card
// (components/whatsapp/OfficialTemplates.tsx).
//
// More than 24 hours after a customer's last message an official (Cloud API)
// number can only send an approved template. A sender passes
// `messageKind: { kind, params }` next to its text; the account's template for
// that kind is then used (lib/wa-message-templates.ts). `params` are the
// values of {{1}}, {{2}} … in the order listed here.

export const AREAS = ['delivery', 'appointments', 'events', 'queue', 'support', 'helpdesk', 'contracts', 'kiosk', 'stores', 'wix'] as const
/** The settings page a kind belongs to. */
export type Area = (typeof AREAS)[number]

export interface KindDef {
  area: Area
  /** Names of the body variables in order ({{1}}, {{2}} …). */
  params: readonly string[]
  /** A template may use only the first variables, but at least this many: without them the message is no use (a payment request without its link). Default 0. */
  min?: number
  /** `authentication`: only WhatsApp's code templates may carry a code. `marketing`: what WhatsApp will file it under. Default: utility. */
  category?: 'authentication' | 'marketing'
}

const KINDS = {
  // lib/delivery/server.ts. `courier` is the store name when no courier is set.
  delivery_on_the_way: { area: 'delivery', params: ['customer', 'order', 'courier', 'link'] },
  delivery_failed: { area: 'delivery', params: ['customer', 'order', 'reason'] },
  delivery_code: { area: 'delivery', params: ['code'], min: 1, category: 'authentication' },
  // To the courier, not the customer.
  delivery_courier_link: { area: 'delivery', params: ['courier', 'store', 'link'], min: 3 },
  delivery_courier_cancelled: { area: 'delivery', params: ['courier', 'order', 'customer'], min: 2 },
  delivery_courier_changed: { area: 'delivery', params: ['courier', 'order', 'address', 'amount'], min: 4 },

  // lib/appointments/server.ts, waitlist.ts. Reminders and booking confirmations use the reminder template of the appointment settings.
  appointments_cancelled: { area: 'appointments', params: ['customer', 'service', 'date_time', 'business'] },
  appointments_rescheduled: { area: 'appointments', params: ['customer', 'service', 'date_time', 'business'], min: 3 },
  appointments_payment: { area: 'appointments', params: ['customer', 'service', 'amount', 'link'], min: 4 },
  appointments_waitlist_offer: { area: 'appointments', params: ['customer', 'service', 'date_time', 'business'], min: 3 },

  // lib/appointments/events.ts
  events_ticket: { area: 'events', params: ['customer', 'event', 'date_time', 'link'], min: 4 },
  events_payment: { area: 'events', params: ['customer', 'event', 'amount', 'link'], min: 4 },

  // lib/appointments/queue.ts. `queue_soon`: "N people ahead" and "you are next".
  queue_number: { area: 'queue', params: ['customer', 'number', 'line', 'link'], min: 2 },
  queue_soon: { area: 'queue', params: ['customer', 'number', 'line', 'ahead'] },
  queue_turn: { area: 'queue', params: ['customer', 'number', 'line'] },

  // lib/crm-support/warranties.ts, pages/api/public/warranty/[slug].ts
  support_warranty_reminder: { area: 'support', params: ['customer', 'product', 'date', 'business'], min: 2 },
  support_maintenance_reminder: { area: 'support', params: ['customer', 'plan', 'date', 'business'], min: 2 },
  support_warranty_registered: { area: 'support', params: ['customer', 'product', 'date', 'business'] },

  // lib/crm-support/tickets.ts, contracts.ts
  helpdesk_ticket: { area: 'helpdesk', params: ['customer', 'ticket', 'status', 'business'], min: 3 },
  contracts_link: { area: 'contracts', params: ['customer', 'contract', 'link', 'business'], min: 3 },
  contracts_signed: { area: 'contracts', params: ['customer', 'contract', 'business'], min: 2 },
  contracts_code: { area: 'contracts', params: ['code'], min: 1, category: 'authentication' },

  // lib/field-team/kiosk.ts
  kiosk_welcome: { area: 'kiosk', params: ['customer', 'store'], category: 'marketing' },
  kiosk_product: { area: 'kiosk', params: ['customer', 'product', 'price', 'link'], min: 2, category: 'marketing' },

  // lib/integrations/engine.ts. `link` of a shipped order is its tracking page, else the tracking number.
  stores_order_received: { area: 'stores', params: ['customer', 'order', 'amount', 'store'] },
  stores_order_shipped: { area: 'stores', params: ['customer', 'order', 'link', 'store'] },
  stores_order_delivered: { area: 'stores', params: ['customer', 'order', 'store'] },
  stores_order_cancelled: { area: 'stores', params: ['customer', 'order', 'store'] },
  stores_shipment_update: { area: 'stores', params: ['customer', 'order', 'status', 'link'], min: 3 },
  stores_cart: { area: 'stores', params: ['customer', 'store', 'link'], min: 3, category: 'marketing' },

  // lib/wix-events.ts, pages/api/wix/webhook.ts, pages/api/webhooks/wix.ts.
  // One template serves several events, so `status` says what happened (paid, shipped, booking moved …).
  wix_order: { area: 'wix', params: ['customer', 'order', 'status', 'details'], min: 3 },
  wix_cart: { area: 'wix', params: ['customer', 'link', 'amount'], min: 2, category: 'marketing' },
  wix_back_in_stock: { area: 'wix', params: ['customer'], category: 'marketing' },
  wix_booking: { area: 'wix', params: ['customer', 'service', 'date_time', 'status'], min: 4 },
  wix_event: { area: 'wix', params: ['customer', 'event', 'date_time'] },
  wix_plan: { area: 'wix', params: ['customer', 'plan', 'status', 'details'], min: 3 },
  wix_form: { area: 'wix', params: ['customer', 'site'] },
  wix_member: { area: 'wix', params: ['customer', 'site'], category: 'marketing' },
  // To the merchant, not the customer.
  wix_chargeback: { area: 'wix', params: ['order', 'status', 'amount', 'customer'], min: 2 },
} satisfies Record<string, KindDef>

export type MessageKind = keyof typeof KINDS
export const MESSAGE_KINDS: Record<MessageKind, KindDef> = KINDS

/** What a sender passes: `params` in the order of MESSAGE_KINDS[kind].params. */
export interface KindMessage { kind: MessageKind; params: string[] }

export const kindsOf = (area: Area) => (Object.keys(MESSAGE_KINDS) as MessageKind[]).filter(k => MESSAGE_KINDS[k].area === area)

// ── Approved templates to choose from ────────────────────────────────────────

export interface TemplateOption {
  name: string
  language: string
  category: string
  body: string
  /** Body variables in the order they are filled: '1', '2' … or their names. */
  variables: string[]
  variableCount: number
  /** false: it has a part that an automatic message has no value for (image header, changing link, special button …). */
  usable: boolean
}

interface TemplatePart { type?: string; format?: string; text?: string; buttons?: { type?: string; url?: string }[] }

const hasVariable = (s?: string) => /\{\{/.test(s || '')
const PLAIN_BUTTONS = ['QUICK_REPLY', 'URL', 'PHONE_NUMBER']

/** One entry of Meta's template list. */
export function templateOption(t: { name?: string; language?: string; category?: string; components?: unknown }): TemplateOption {
  const parts = (Array.isArray(t.components) ? t.components : []) as TemplatePart[]
  const body = parts.find(p => p.type === 'BODY')?.text || ''
  const found = Array.from(new Set(Array.from(body.matchAll(/\{\{\s*(\w+)\s*\}\}/g), m => m[1])))
  const variables = found.every(v => /^\d+$/.test(v)) ? found.sort((a, b) => Number(a) - Number(b)) : found
  const buttons = parts.find(p => p.type === 'BUTTONS')?.buttons || []
  const usable = t.category === 'AUTHENTICATION'
    // The code goes into the text and into the button that copies it.
    ? variables.length === 1 && ['URL', 'OTP'].includes(String(buttons[0]?.type))
    : parts.every(p => p.type === 'BODY' || p.type === 'FOOTER'
      || (p.type === 'HEADER' && (p.format || 'TEXT') === 'TEXT' && !hasVariable(p.text))
      || (p.type === 'BUTTONS' && buttons.every(b => PLAIN_BUTTONS.includes(String(b.type)) && !hasVariable(b.url))))
  return { name: String(t.name || ''), language: String(t.language || ''), category: String(t.category || ''), body, variables, variableCount: variables.length, usable }
}

export type TemplateProblem = 'code_only' | 'not_code' | 'parts' | 'few' | 'many'

/** Why `t` cannot be used for `kind`; null = it fits. */
export function templateProblem(kind: MessageKind, t: Pick<TemplateOption, 'category' | 'usable' | 'variableCount'>): TemplateProblem | null {
  const def = MESSAGE_KINDS[kind]
  const forCode = def.category === 'authentication'
  if (forCode !== (t.category === 'AUTHENTICATION')) return forCode ? 'not_code' : 'code_only'
  if (!t.usable) return 'parts'
  if (t.variableCount < (def.min || 0)) return 'few'
  return t.variableCount > def.params.length ? 'many' : null
}

/** GET /api/whatsapp/message-templates?area=… */
export interface AreaTemplates {
  /** The account has an official (Cloud API) number. */
  needed: boolean
  kinds: { kind: MessageKind; params: readonly string[]; template_name: string | null; language: string | null }[]
  /** Approved templates of the account's official numbers. `only_on`: the numbers that have it, when another one is known not to. */
  templates: (TemplateOption & { only_on: string[] | null })[]
  /** `templates` misses those of some numbers. */
  partial: boolean
  /** Why not all templates could be read: 'no_waba_id', 'too_many' or Meta's own text. A name can still be typed. */
  error: string | null
  can_edit: boolean
}
