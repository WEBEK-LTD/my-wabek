// Shapes returned by the WABEK API (pages/api/** on the web app).

export interface Instance {
  id: string
  display_name: string | null
  phone_number: string | null
  status: string // connected | disconnected | qr_pending | initializing | ...
  instance_type: string | null // wa_web | cloud_api
  type?: string | null
  is_default?: boolean
  created_at?: string
  phone_number_id?: string | null
  waba_id?: string | null
  /** QR numbers: since when the connection is gone, and when the owner was told. */
  offline_since?: string | null
  lost_notified_at?: string | null
  /** Cloud API numbers: what Meta said at the last check. */
  meta_status?: string | null
  registration_error?: NumberProblem | null
  webhook_error?: NumberProblem | null
  has_register_pin?: boolean
}

/** `code`: CLOUD_PROBLEMS in lib/cloud-number.ts of the server. */
export interface NumberProblem { code: string; message?: string }

export interface Contact {
  id: string
  name: string | null
  phone: string
  tags?: string[] | null
}

export interface LastMessage {
  content: string | null
  direction: 'inbound' | 'outbound'
  created_at: string
  type: string | null
  media_url?: string | null
}

export interface Conversation {
  id: string
  contact_id: string
  instance_id: string | null
  status: 'open' | 'pending' | 'resolved' | 'spam'
  priority?: string
  assigned_to: string | null
  last_message_at: string | null
  /** Messages since the conversation was last opened by anyone on the team (GET /api/inbox; absent before migration 047). */
  unread?: number | null
  unread_count?: number | null
  contacts: Contact | null
  assigned_user: { id: string; name: string | null; email: string } | null
  last_message: LastMessage | null
  whatsapp_instances: Pick<Instance, 'id' | 'phone_number' | 'display_name' | 'instance_type' | 'type'> | null
  /** Unified inbox (server migration 250): 'whatsapp' or instagram / messenger / telegram / sms / email. */
  channel?: string | null
  channel_account_id?: string | null
  /** The number of this conversation was deleted: its history stays, nobody can answer from it. */
  former_instance_id?: string | null
  former_number?: { display_name: string | null; phone_number: string | null } | null
  channel_account?: { id: string; channel: string; name: string } | null
  channel_identity?: { display_name: string | null; username: string | null; external_id: string } | null
}

export interface Message {
  id: string
  contact_id: string | null
  instance_id: string | null
  direction: 'inbound' | 'outbound'
  type: string | null
  content: string | null
  status: string | null
  created_at: string
  media_url?: string | null
  media_mime_type?: string | null
  media_filename?: string | null
  /** Channel extras, e.g. the email subject (meta.subject). */
  meta?: Record<string, unknown> | null
  /** client-only: optimistic message still sending / failed */
  local?: 'sending' | 'sent' | 'failed'
  sent_at?: number
}

export interface DashboardStats {
  /** Team member without the Analytics section: the figures are empty, not zero. */
  restricted?: boolean
  stats: {
    /** Of the asked `range` (7, 14, 30 days). */
    range_sent?: number
    range_prev_sent?: number
    range_growth?: number
    total_messages: number
    sent_this_month: number
    /** What the plan's limit counts (with API verification codes). */
    messages_used_this_month?: number
    sent_last_month: number
    mom_growth: number
    total_contacts: number
    open_conversations: number
    inbound_this_month: number
    delivery_rate: number
    read_rate: number
    link_clicks_total: number
    ai_replies_30d?: number
    team_replies_30d?: number
    active_campaigns?: number
  }
  status_breakdown: Record<string, number>
  daily_chart: { date: string; sent: number; delivered: number; received: number }[]
  recent_campaigns: { id: string; name: string; status: string; sent_count?: number; delivered_count?: number; read_count?: number; failed_count?: number; total_contacts?: number; created_at?: string }[]
  top_links: { id?: string; title?: string | null; original_url?: string; short_code?: string; click_count?: number }[]
  instances: Instance[]
}

export interface Template {
  name: string
  status: string
  category?: string
  language: string
  body: string
  parameterFormat: 'NAMED' | 'POSITIONAL'
  paramNames: string[]
  variableCount: number
  headerFormat?: string | null
  headerText?: string
  headerVariableCount?: number
  headerParamName?: string | null
  /** Buttons whose link ends with a value ({{1}}). */
  urlButtons?: { index: number; text: string; url: string }[]
  /** Why it cannot be sent: it needs values nobody can fill in here. */
  blocked?: 'location' | 'code' | 'form' | 'products' | 'cards' | null
}

export interface Ticket {
  id: string
  ticket_number: number
  subject: string
  status: string
  created_at: string
  updated_at?: string | null
  users?: { id: string; name: string | null; email: string; plan_id?: string | null } | null
  support_messages?: { id: string; content: string; sender_type: string; created_at: string }[]
}

export interface TicketMessage {
  id: string
  content: string
  sender_type: 'user' | 'admin' | 'ai' | string
  created_at: string
}

/** "966501234567" → "+966501234567" (numbers are stored without the plus). */
export const fmtPhone = (p: string | null | undefined) => {
  const s = String(p || '').trim()
  if (!s || s === 'pending') return ''
  return /^\d{6,}$/.test(s) ? `+${s}` : s
}
/** WhatsApp hides this customer's number: `phone` is only the id to answer to ("…@lid"). */
export const isHiddenNumber = (p: string | null | undefined) => !!p && p.endsWith('@lid')

/** State of a number as people should see it (same rules as numberState() in lib/number-state.ts of the server). */
export function numberState(n: Pick<Instance, 'status' | 'instance_type' | 'offline_since' | 'lost_notified_at' | 'meta_status' | 'registration_error' | 'has_register_pin'>): string {
  if (n.instance_type !== 'wa_web' && ['DISCONNECTED', 'PENDING', 'UNVERIFIED'].includes(String(n.meta_status || '').toUpperCase())) {
    return n.status === 'connected' && n.has_register_pin && !n.registration_error ? 'activating' : 'unregistered'
  }
  if (n.status === 'disconnected' && n.offline_since && !n.lost_notified_at) return 'reconnecting'
  return n.status
}
export const isConnected = (s: string | null | undefined) => s === 'connected'
/** Meta Cloud API number (anything that is not a QR / WhatsApp Web session). */
export const isCloud = (i: Pick<Instance, 'instance_type' | 'type'> | null | undefined) =>
  !!i && (i.instance_type || i.type) === 'cloud_api'
export const instanceName = (i: Pick<Instance, 'display_name' | 'phone_number'> | null | undefined, fallback: string) =>
  (i?.display_name || fmtPhone(i?.phone_number) || fallback).trim()
