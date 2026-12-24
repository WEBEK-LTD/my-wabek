// What WABEK stores about one person, table by table, and what "Erase" and
// "Anonymise" do with it. The page, the export and the clean-up (./dsr.ts) all
// read this one list: a table that is missing here keeps personal data.
// tests/governance/person-data.test.ts compares it with the migrations.
import { attachmentsOf } from '../channels/email-attachments'
import { CRM_BUCKET } from '../crm-support/crm-storage'
import { storedMedia } from '../media-storage'
import { VIDEO_BUCKET } from '../voice-video/video/storage'
import { maskPhone } from './privacy-logic'

/* eslint-disable @typescript-eslint/no-explicit-any */
export type Row = Record<string, any>
export type EraseMode = 'erase' | 'anonymise'

/** Groups of tables shown on the page; `data_<area>` is the label. */
export const DATA_AREAS = [
  'messages', 'conversations', 'files', 'calls', 'deals', 'quotes', 'contracts', 'tasks', 'notes', 'tickets', 'surveys',
  'orders', 'deliveries', 'appointments', 'visits', 'warranties', 'forms', 'loyalty', 'campaigns', 'automations', 'ai',
  'portal', 'records', 'lifecycle_history', 'consent',
] as const
export type DataArea = (typeof DATA_AREAS)[number]

export interface Person {
  id: string
  name: string
  /** Every way the number is written in the tables; the placeholder of a contact without a number. */
  phones: string[]
  emails: string[]
  /** Stands in for the number where a column may not be empty. */
  placeholder: string
  /** Time of the request. */
  now: string
}

export interface StoredFile { bucket: string; path: string }
export interface FileContext { db: any; ownerId: string; person: Person; instanceIds: string[] }

type Patch = Row | ((row: Row, p: Person) => Row)
export type Action = 'delete' | 'keep' | Patch

export interface PersonTable {
  area: DataArea
  table: string
  /** Column with the account (default user_id). */
  owner?: string
  /** Column with the contact (default contact_id); null when the table has none. */
  contact?: string | null
  /** Rows without a contact are found by these. */
  phone?: string[]
  email?: string
  /** Rows of another table of the same person: { column: table }. */
  via?: Record<string, string>
  /** Identifies a row together with the filters above (default id). */
  key?: string
  /** More columns that `erase` / `anonymise` read. */
  cols?: string
  erase: Action
  /** Default: the same as `erase`. */
  anonymise?: Action
  /** Removed from storage before the row changes. */
  files?: { cols: string; like?: [string, string]; of: (rows: Row[], ctx: FileContext) => StoredFile[] | Promise<StoredFile[]> }
  /** Audit log, notifications and links name these records by id. */
  logged?: true
  /** Serves the other tables of its area: cleaned, not counted. */
  minor?: true
  /** Name in the export (default: the table); false for evaluations of the team and login codes. */
  file?: string | false
}

export const REMOVED = '[removed]'
const omit = (o: unknown, ...keys: string[]): Row =>
  Object.fromEntries(Object.entries(o && typeof o === 'object' ? o : {}).filter(([k]) => !keys.includes(k)))
const pick = (o: unknown, ...keys: string[]): Row | null => {
  const e = Object.entries(o && typeof o === 'object' ? o : {}).filter(([k, v]) => keys.includes(k) && v)
  return e.length ? Object.fromEntries(e) : null
}
const noEmail = (p: Person) => `${p.placeholder}@removed.invalid`

// ── Files ────────────────────────────────────────────────────────────────────

const privateFiles = (bucket: string, of: (r: Row) => unknown[]) => (rows: Row[]): StoredFile[] =>
  rows.flatMap(of).filter((path): path is string => typeof path === 'string' && !!path).map(path => ({ bucket, path }))

/** Files the person sent belong to them; files sent to them stay when something else uses them too. */
async function messageFiles(rows: Row[], ctx: FileContext): Promise<StoredFile[]> {
  const theirs: StoredFile[] = [], sent = new Map<string, StoredFile>()
  for (const r of rows) {
    for (const url of new Set([r.media_url || r.external_url, ...attachmentsOf(r.meta).map(a => a.url)])) {
      const f = storedMedia(url)
      if (!f) continue
      const ours = f.path.startsWith(`${ctx.ownerId}/`) || ctx.instanceIds.some(id => f.path.startsWith(`inbound/${id}/`))
      // The number that received it may be gone; only the webhooks write inbound rows.
      if (r.direction === 'inbound' && (ours || f.path.startsWith('inbound/'))) theirs.push(f)
      else if (ours) sent.set(url as string, f)
    }
  }
  if (sent.size) {
    const { data, error } = await ctx.db.rpc('governance_files_in_use', { p_user: ctx.ownerId, p_contact: ctx.person.id, p_urls: Array.from(sent.keys()) })
    if (error) throw error
    for (const url of data || []) sent.delete(url)
  }
  return [...theirs, ...Array.from(sent.values())]
}
/** Pictures the webhooks took from an inbound message. */
const inboundFiles = (rows: Row[], ctx: FileContext) => messageFiles(rows.map(r => ({ ...r, direction: 'inbound' })), ctx)

/** Recordings, and what the voice bot said (generated speech). */
async function callFiles(rows: Row[], { db, ownerId }: FileContext): Promise<StoredFile[]> {
  const { data, error } = await db.rpc('governance_call_speech', { p_user: ownerId, p_calls: rows.map(r => r.id) })
  if (error) throw error
  return privateFiles(CRM_BUCKET, r => [r.recording_path, ...(data || [])])(rows)
}

// ── Rows that are rewritten one by one ───────────────────────────────────────

/** A copy of a shop order, cart, deal or invoice keeps its number, amounts and items. */
function shopRecord(r: Row): Row {
  if (['customer', 'contact'].includes(r.kind)) return { phone: null, data: {} }
  const data = omit(r.data, 'shippingAddress', 'orderUrl', 'checkoutUrl', 'url', 'raw', 'title', 'contact', ...(r.data?.source === 'deal' ? ['reference'] : []))
  return { phone: null, data: data.customer ? { ...data, customer: { externalId: '', name: '', phone: '' } } : data }
}

/** A custom record (a car, a project) stays; values that name the person go. A one-word name is only removed on its own: it can be part of other words. */
function customRecord(r: Row, p: Person): Row {
  const name = p.name.toLowerCase()
  const parts = [...p.phones, ...p.emails, ...(name.includes(' ') ? [name] : [])].map(x => x.toLowerCase())
  const clean = (v: any): any => {
    if (typeof v === 'string') return (name && v.trim().toLowerCase() === name) || parts.some(x => v.toLowerCase().includes(x)) ? REMOVED : v
    if (Array.isArray(v)) return v.map(clean)
    return v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clean(x)])) : v
  }
  return { title: clean(r.title), values: clean(r.values) }
}

/** Dates, status and hash of the text stay as the proof that something was signed; nobody can sign a text that is gone. */
const contract = (r: Row, p: Person): Row => ({
  title: REMOVED, body: REMOVED, variables: {}, signer_name: null, signer_phone: p.placeholder, typed_signature: null, signer_ip: null, signer_user_agent: null,
  declined_reason: null, signed_pdf_path: null, token_hash: null, otp_hash: null,
  ...(['draft', 'sent', 'viewed'].includes(r.status) ? { status: 'void' } : {}),
})

// ── The list: inside an area, rows that hang on other rows come first ────────

export const PERSON_TABLES: readonly PersonTable[] = [
  { area: 'messages', table: 'message_send_failures', contact: null, phone: ['to_phone'], minor: true, erase: 'delete',
    anonymise: { to_phone: null, content_preview: null, error_message: null, meta: {} } },
  { area: 'messages', table: 'wa_group_messages', contact: null, phone: ['sender_phone'],
    files: { cols: 'direction, media_url', like: ['media_url', '%/wa-media/%'], of: messageFiles },
    erase: { content: REMOVED, media_url: null, media_filename: null, sender_jid: null, sender_phone: null, sender_name: null } },
  { area: 'messages', table: 'messages', file: 'messages', phone: ['to_phone', 'from_phone'], cols: 'meta',
    files: { cols: 'direction, media_url, meta', like: ['media_url', '%/wa-media/%'], of: messageFiles },
    erase: 'delete',
    // Who answered and from where stays: the team reports count it. The id WhatsApp gives a message holds the number in encoded form.
    anonymise: r => ({ content: REMOVED, caption: null, media_url: null, media_filename: null, to_phone: null, from_phone: null, wa_message_id: null, meta: pick(r.meta, 'sent_by', 'source') }) },

  { area: 'conversations', table: 'crm_noreply_watch', key: 'conversation_id', minor: true, erase: 'delete' },
  { area: 'conversations', table: 'channel_identities', minor: true, erase: 'delete' },
  { area: 'conversations', table: 'chatbot_sessions', contact: null, phone: ['contact_phone'], minor: true, erase: 'delete' },
  { area: 'conversations', table: 'conversation_assignments', file: 'conversations', owner: 'owner_id', logged: true, erase: 'delete', anonymise: { notes: null, tags: [] } },

  { area: 'files', table: 'crm_photo_requests', phone: ['phone'], files: { cols: 'media_url', of: inboundFiles }, erase: 'delete' },
  { area: 'files', table: 'contact_files', erase: 'delete',
    files: { cols: 'storage_path, external_url', of: async (rows, ctx) => [...privateFiles(CRM_BUCKET, r => [r.storage_path])(rows), ...await messageFiles(rows, ctx)] } },

  { area: 'calls', table: 'voice_calls', phone: ['from_number', 'to_number'], logged: true, cols: 'followup_status',
    files: { cols: 'recording_path', of: callFiles },
    erase: r => ({ from_number: null, to_number: null, transcript: [], state: {}, summary: null, agreed: null, handoff_reason: null, forwarded_to: null, recording_sid: null, recording_url: null, recording_path: null, followup_message_id: null, followup_error: null, error: null, ...(r.followup_status === 'pending' ? { followup_status: 'skipped' } : {}) }) },

  { area: 'deals', table: 'crm_deal_activities', contact: null, via: { deal_id: 'crm_deals' }, cols: 'data', minor: true, erase: r => ({ body: null, data: omit(r.data, 'lost_reason') }) },
  { area: 'deals', table: 'crm_deals', file: 'deals', logged: true, erase: { title: REMOVED, notes: null, lost_reason: null } },

  { area: 'quotes', table: 'quote_views', contact: null, via: { quote_id: 'quotes' }, minor: true, erase: { device: null, ip_hash: null } },
  { area: 'quotes', table: 'quotes', phone: ['customer_phone'], email: 'customer_email', logged: true,
    erase: { title: null, customer_name: null, customer_phone: null, customer_email: null, customer_company: null, notes: null, decision_name: null, decline_reason: null } },

  { area: 'contracts', table: 'contract_events', contact: null, via: { contract_id: 'contracts' }, minor: true, erase: { ip: null, user_agent: null, data: null } },
  { area: 'contracts', table: 'contracts', phone: ['signer_phone'], logged: true, cols: 'status',
    files: { cols: 'user_id, signature_method, signed_pdf_path', of: privateFiles(CRM_BUCKET, r => [r.signed_pdf_path, r.signature_method === 'draw' && `${r.user_id}/contracts/${r.id}-signature.png`]) },
    erase: contract },

  { area: 'tasks', table: 'crm_tasks', file: 'tasks', via: { deal_id: 'crm_deals' }, logged: true, erase: 'delete', anonymise: { title: REMOVED, description: null } },
  { area: 'notes', table: 'crm_notes', file: 'notes', via: { deal_id: 'crm_deals' }, erase: 'delete' },

  { area: 'tickets', table: 'helpdesk_ticket_events', contact: null, via: { ticket_id: 'helpdesk_tickets' }, cols: 'data', minor: true, erase: r => ({ body: null, data: r.data && omit(r.data, 'error') }) },
  { area: 'tickets', table: 'helpdesk_tickets', file: 'tickets', logged: true, erase: { subject: REMOVED, description: null } },

  { area: 'surveys', table: 'helpdesk_surveys', phone: ['phone'], erase: { phone: null, comment: null } },
  { area: 'surveys', table: 'review_requests', phone: ['phone'], cols: 'status',
    erase: (r, p) => ({ phone: p.placeholder, name: null, feedback: null, error: null, ...(r.status === 'scheduled' ? { status: 'skipped' } : {}) }) },
  // Public on Google and read from there again: only the link to the person goes.
  { area: 'surveys', table: 'google_reviews', minor: true, erase: { contact_id: null } },

  { area: 'orders', table: 'commerce_order_items', contact: null, via: { order_id: 'commerce_orders' }, minor: true, erase: 'keep' },
  { area: 'orders', table: 'commerce_order_events', contact: null, via: { order_id: 'commerce_orders' }, cols: 'details', minor: true, erase: r => ({ details: omit(r.details, 'address', 'note', 'error') }) },
  { area: 'orders', table: 'commerce_payments', contact: null, via: { order_id: 'commerce_orders' }, minor: true, erase: { raw: {}, url: null } },
  { area: 'orders', table: 'commerce_orders', file: 'orders', phone: ['customer_phone'], logged: true, erase: { customer_name: null, customer_phone: null, address: null, notes: null } },
  { area: 'orders', table: 'crm_orders', phone: ['phone'], logged: true,
    erase: (_r, p) => ({ customer_name: null, phone: p.placeholder, shipping_address: null, reply_text: null, rescheduled_to: null, status_reason: null, send_error: null, wa_message_id: null }) },
  { area: 'orders', table: 'abandoned_carts', contact: null, phone: ['phone'], email: 'email', cols: 'status',
    erase: r => ({ phone: null, name: null, email: null, cart_url: null, last_error: null, next_reminder_at: null, ...(r.status === 'open' ? { status: 'expired' } : {}) }) },
  { area: 'orders', table: 'commerce_subscriptions', phone: ['customer_phone'], cols: 'status',
    erase: (r, p) => ({ customer_name: null, customer_phone: p.placeholder, address: null, notes: null, ...(r.status === 'cancelled' ? {} : { status: 'cancelled' }) }) },
  { area: 'orders', table: 'commerce_stock_alerts', phone: ['phone'], minor: true, erase: 'delete' },
  { area: 'orders', table: 'crm_payment_receipts', phone: ['phone'], logged: true, files: { cols: 'media_url', of: inboundFiles },
    erase: { phone: null, sender_name: null, extracted: {}, candidates: [], review_note: null, error: null, media_url: '' } },
  { area: 'orders', table: 'integration_shipments', contact: null, phone: ['recipient_phone'], via: { order_record_id: 'integration_records' },
    erase: { recipient_phone: null, recipient_name: null, events: [], status_text: null, label_url: null, notify_whatsapp: false } },
  { area: 'orders', table: 'integration_records', phone: ['phone'], email: 'data->customer->>email', cols: 'kind, data', erase: shopRecord },

  { area: 'orders', table: 'wix_notices', contact: null, phone: ['to_phone'], minor: true, erase: 'delete' },

  { area: 'deliveries', table: 'delivery_job_events', contact: null, via: { job_id: 'delivery_jobs' }, minor: true, erase: { details: {}, lat: null, lng: null } },
  { area: 'deliveries', table: 'delivery_jobs', phone: ['customer_phone'], logged: true, files: { cols: 'photo_path', of: privateFiles(CRM_BUCKET, r => [r.photo_path]) },
    erase: { customer_name: null, customer_phone: null, address_text: null, city: null, lat: null, lng: null, notes: null, failure_note: null, otp_hash: null, photo_path: null, signature_svg: null } },

  { area: 'appointments', table: 'appointment_wa_sessions', contact: null, phone: ['phone'], key: 'phone', minor: true, erase: 'delete' },
  { area: 'appointments', table: 'appointment_waitlist', phone: ['customer_phone'], erase: 'delete' },
  { area: 'appointments', table: 'queue_tickets', phone: ['customer_phone'], erase: { customer_name: null, customer_phone: null } },
  { area: 'appointments', table: 'event_registrations', phone: ['phone'], email: 'email', erase: (_r, p) => ({ name: REMOVED, phone: p.placeholder, email: null }) },
  { area: 'appointments', table: 'appointments', file: 'appointments', phone: ['customer_phone'], email: 'customer_email', logged: true,
    erase: { customer_name: null, customer_phone: null, customer_email: null, notes: null, cancel_reason: null } },

  { area: 'visits', table: 'geo_locations', minor: true, erase: 'delete' },
  { area: 'visits', table: 'field_visits', files: { cols: 'photos', of: privateFiles(CRM_BUCKET, r => (Array.isArray(r.photos) ? r.photos : []).map((x: Row) => x?.path)) }, erase: 'delete',
    anonymise: { purpose: null, notes: null, photos: [], checkin_lat: null, checkin_lng: null, checkout_lat: null, checkout_lng: null } },

  { area: 'warranties', table: 'maintenance_plans', erase: 'delete', anonymise: { title: REMOVED, notes: null, is_active: false } },
  { area: 'warranties', table: 'warranties', erase: 'delete', anonymise: { notes: null } },

  { area: 'forms', table: 'lead_form_submissions', erase: { data: {}, page_url: null, referrer: null, ip_hash: null } },
  { area: 'forms', table: 'landing_page_waiting_leads', contact: null, phone: ['phone'], erase: 'delete' },
  { area: 'forms', table: 'kiosk_submissions', phone: ['phone'], erase: { phone: null, name: null, comment: null, result: {}, error: null } },
  { area: 'forms', table: 'chat_widget_sessions', phone: ['phone'], email: 'email', erase: 'delete',
    anonymise: { name: null, phone: null, email: null, question: null, transcript: [], page_url: null, ip_hash: null } },

  { area: 'loyalty', table: 'loyalty_transactions', contact: null, via: { account_id: 'loyalty_accounts' }, minor: true, erase: { note: null } },
  { area: 'loyalty', table: 'loyalty_accounts', phone: ['phone'], erase: (_r, p) => ({ name: null, phone: p.placeholder }) },
  { area: 'loyalty', table: 'referral_codes', phone: ['phone'], erase: (_r, p) => ({ name: null, phone: p.placeholder }) },
  { area: 'loyalty', table: 'referrals', contact: 'friend_contact_id', phone: ['friend_phone'], erase: (_r, p) => ({ friend_name: null, friend_phone: p.placeholder }) },
  // A coupon for one number would be open to everybody without the number.
  { area: 'loyalty', table: 'coupons', contact: null, phone: ['phone'], erase: { phone: null, description: null, is_active: false } },
  { area: 'loyalty', table: 'coupon_redemptions', contact: null, phone: ['phone'], minor: true, erase: { phone: null } },

  { area: 'campaigns', table: 'campaign_deferred_sends', key: 'campaign_id', minor: true, erase: 'delete' },
  { area: 'campaigns', table: 'auto_campaign_sends', phone: ['phone'], erase: (_r, p) => ({ phone: p.placeholder, error: null }) },
  { area: 'campaigns', table: 'email_mkt_events', contact: null, via: { recipient_id: 'email_mkt_recipients', single_send_id: 'email_mkt_single_sends' }, minor: true, erase: { detail: null } },
  { area: 'campaigns', table: 'email_mkt_recipients', email: 'email', cols: 'status',
    erase: (r, p) => ({ email: noEmail(p), name: null, error: null, ...(r.status === 'queued' ? { status: 'skipped' } : {}) }) },
  { area: 'campaigns', table: 'email_mkt_single_sends', email: 'email', erase: (_r, p) => ({ email: noEmail(p), subject: null, link_urls: [], error: null }) },
  { area: 'campaigns', table: 'wa_flow_sends', phone: ['phone'], erase: { phone: '000000', response: null, result: {}, error: null, wa_message_id: null } },
  { area: 'campaigns', table: 'ai_videos', phone: ['phone'], cols: 'status', files: { cols: 'storage_path', of: privateFiles(VIDEO_BUCKET, r => [r.storage_path]) },
    erase: r => ({ phone: null, customer_name: null, vars: {}, storage_path: null, message_id: null, error: null, ...(['queued', 'rendering', 'ready'].includes(r.status) ? { status: 'cancelled' } : {}) }) },
  { area: 'campaigns', table: 'campaign_ab_assignments', key: 'campaign_id', minor: true, erase: { wa_message_id: null } },
  { area: 'campaigns', table: 'crm_attributions', minor: true, erase: 'delete', anonymise: { ctwa_clid: null, wa_message_id: null } },
  { area: 'campaigns', table: 'sandbox_test_sends', contact: null, phone: ['phone'], minor: true, erase: (_r, p) => ({ phone: p.placeholder, error: null }) },

  { area: 'automations', table: 'crm_automation_events', via: { deal_id: 'crm_deals' }, minor: true, erase: 'delete' },
  { area: 'automations', table: 'crm_automation_runs', via: { deal_id: 'crm_deals' }, erase: { detail: [], error: null } },
  { area: 'automations', table: 'crm_sequence_deliveries', contact: null, via: { enrollment_id: 'crm_sequence_enrollments' }, minor: true, erase: 'delete', anonymise: { error: null } },
  { area: 'automations', table: 'crm_sequence_enrollments', cols: 'status', erase: 'delete',
    anonymise: (r, p) => (r.status === 'active' ? { status: 'stopped', stop_reason: 'contact_gone', next_run_at: null, finished_at: p.now } : {}) },
  { area: 'automations', table: 'journey_events', via: { enrolment_id: 'journey_enrolments' }, minor: true, erase: { detail: {} } },
  { area: 'automations', table: 'journey_entries', phone: ['phone'], minor: true, erase: 'delete' },
  { area: 'automations', table: 'journey_enrolments', phone: ['phone'], cols: 'status',
    erase: (r, p) => ({ phone: null, vars: {}, events: {}, last_error: null, ...(['active', 'waiting'].includes(r.status) ? { status: 'cancelled', finished_at: p.now, locked_until: null } : {}) }) },

  { area: 'ai', table: 'ai_agent_actions', erase: 'delete', anonymise: { payload: {}, result: {}, reason: null, inbound_excerpt: null, reply_text: null, error: null } },
  { area: 'ai', table: 'ai_agent_goals', erase: 'delete' },
  { area: 'ai', table: 'ai_summaries', erase: 'delete' },
  { area: 'ai', table: 'ai_conversation_insights', erase: 'delete' },
  { area: 'ai', table: 'ai_field_suggestions', erase: 'delete' },
  { area: 'ai', table: 'ai_message_annotations', erase: 'delete' },
  { area: 'ai', table: 'ai_translation_prefs', key: 'contact_id', minor: true, erase: 'delete' },
  { area: 'ai', table: 'crm_customer_insights', minor: true, erase: 'delete', anonymise: 'keep' },
  // How the team answered: the scores stay, what was quoted from the chat goes.
  { area: 'ai', table: 'ai_review_items', owner: 'owner_id', contact: null, via: { review_id: 'ai_reviews' }, minor: true, file: false, erase: { strengths: [], issues: [], suggested_reply: null, coaching_notes: null, manual_comment: null } },
  { area: 'ai', table: 'ai_reviews', owner: 'owner_id', minor: true, file: false, erase: { overall_summary: null, error: null } },
  { area: 'ai', table: 'ai_reply_scores', minor: true, file: false, erase: { inbound_excerpt: null, reply_excerpt: null, coaching: null, flags: [] } },

  { area: 'portal', table: 'portal_activity', erase: 'delete' },
  { area: 'portal', table: 'portal_sessions', minor: true, file: false, erase: 'delete' },
  { area: 'portal', table: 'portal_login_guards', contact: null, phone: ['phone'], key: 'phone', minor: true, file: false, erase: 'delete' },
  { area: 'portal', table: 'otp_codes', contact: null, phone: ['phone'], minor: true, file: false, erase: 'delete' },
  { area: 'portal', table: 'otp_pending', contact: null, phone: ['phone'], minor: true, file: false, erase: 'delete' },

  { area: 'records', table: 'contact_import_items', minor: true, erase: { before: null } },
  { area: 'records', table: 'crm_merge_log', contact: 'primary_contact_id', minor: true, erase: { merged_snapshot: {} } },
  { area: 'records', table: 'crm_object_records', cols: 'title, values', erase: customRecord },

  { area: 'lifecycle_history', table: 'crm_lifecycle_history', file: 'lifecycle_history', erase: 'delete', anonymise: 'keep' },

  // The dated proof stays, with a number nobody can read.
  { area: 'consent', table: 'consent_records', file: 'consent', phone: ['phone'], cols: 'phone', erase: r => ({ phone: r.phone && (r.phone.includes('•') ? r.phone : maskPhone(r.phone)), ip_address: null, evidence: null }) },
]

/** Tables that point to a contact and hold nothing else about the person (message_costs: the WhatsApp id goes, see migration 450). */
export const LINK_ONLY_TABLES = [
  'message_costs', 'crm_assignment_log', 'commerce_customer_price_lists', 'crm_duplicate_dismissals', 'journey_seen', 'landing_page_events', 'privacy_requests',
] as const

export const actionOf = (t: PersonTable, mode: EraseMode): Action => (mode === 'anonymise' ? t.anonymise ?? t.erase : t.erase)
