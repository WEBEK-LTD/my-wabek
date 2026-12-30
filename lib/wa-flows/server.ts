// WhatsApp Flows (#27) — server side: rows, building, publishing on Meta,
// the booking endpoint data and sending. Every query is scoped to the account
// owner (user_id). Cloud API numbers only (a WhatsApp Web number cannot show
// a Flow).
//
// The endpoint key pair of a number: Meta keeps ONE business public key per
// phone number, so every endpoint flow of the same number shares one private
// key. It is stored encrypted (lib/secret-box.ts, AAD bound to the number) in
// wa_flows.settings._endpoint of each flow on that number — there is no
// per-number column for it (migration 212 is fixed).
import { supabaseAdmin } from '@/lib/supabase'
import { platformKey } from '@/lib/platform-keys'
import { decryptSecret, encryptSecret } from '@/lib/secret-box'
import { appBaseUrl } from '@/lib/email'
import { resolveProvider, checkSendAllowed, emitMessageSent, isInWindow } from '@/lib/wa-smart-send'
import { insertMessage } from '@/lib/message-insert'
import { isMissingDbObject } from '@/lib/db-compat'
import { addDays, dateKeyIn, rangesOn } from '@/lib/appointments/core'
import { availableSlots, loadServices, loadSettings, loadStaff, planAccess, staffForService, type Settings as ApptSettings } from '@/lib/appointments/server'
import { fmtDay, fmtTime } from '@/lib/appointments/messaging'
import { buildBookingFlow, buildQuoteFlow, validateFlowJson, BOOKING_FIRST_SCREEN, QUOTE_FIRST_SCREEN, type CustomFieldDef, type FlowJson } from './flow-json'
import { generateFlowKeyPair, newFlowToken } from './crypto'
import { flowText, defaultMessage } from './texts'
import type { BookingInitialData } from './endpoint'
import { stableJson } from '@/lib/stable-json'
import { toLatinDigits } from '@/lib/bot-text'
import { waUserId } from '@/lib/channels/types'
import { underLimit } from '@/lib/onboarding/plan'
import {
  createFlow, deprecateFlow, getFlowStatus, publishFlow, sendFlowMessage, updateFlowMetadata, uploadBusinessPublicKey, uploadFlowJson,
  GraphError, META_CATEGORY, type MetaValidationError,
} from './graph'
import {
  sanitizeSettings, type BookingSettings, type BuiltMap, type FlowKind, type FlowLang, type FlowStatus, type QuoteSettings,
} from './types'

export type DB = ReturnType<typeof supabaseAdmin>

export interface FlowRow {
  id: string; user_id: string; instance_id: string | null; kind: FlowKind; name: string; language: FlowLang
  settings: Record<string, any>; flow_json: FlowJson | null; meta_flow_id: string | null; status: FlowStatus
  validation_errors: unknown[]; header_text: string | null; body_text: string | null; cta_text: string | null
  sends_count: number; responses_count: number; published_at: string | null; created_by: string | null
  created_at: string; updated_at: string
}

export interface CloudInstance {
  id: string; user_id: string; display_name: string | null; phone_number: string | null; phone_number_id: string | null
  waba_id: string | null; access_token: string | null; instance_type?: string; type?: string; status: string | null
}

export class FlowError extends Error {
  constructor(public status: number, public code: string, message: string, public extra: Record<string, unknown> = {}) { super(message) }
}

/** Throws FlowError(503 not_migrated) for a missing table, FlowError(500) for other DB errors. */
export function dbCheck<T>(r: { data: T; error: unknown }, what: string): T {
  if (r.error) {
    if (isMissingDbObject(r.error)) throw new FlowError(503, 'not_migrated', 'WhatsApp Flows are not set up on this server yet')
    console.error(`[wa-flows] ${what} failed:`, (r.error as { message?: string })?.message)
    throw new FlowError(500, 'db_error', `Could not ${what}`)
  }
  return r.data
}

// ── Rows ──────────────────────────────────────────────────────────────────────

/**
 * The screens customers open are not the ones the saved settings give any more
 * (undefined for a flow that is not live). Texts of the message, the services
 * and the pipeline are read when they are needed, so they are not part of this.
 */
export function pendingChanges(f: FlowRow, defs: CustomFieldDef[]): boolean | undefined {
  if (!isLive(f)) return undefined
  if (!f.flow_json) return true
  return stableJson(buildFlow(f.kind, f.language, f.settings, defs).json) !== stableJson(f.flow_json)
}

/** Settings as the dashboard sees them (no key material, no build map). `defs`: the account's custom fields, to say whether changes wait for publishing. */
export function flowOut(f: FlowRow, defs?: CustomFieldDef[]) {
  const { _endpoint, ...settings } = (f.settings || {}) as Record<string, unknown>
  for (const k of Object.keys(settings)) if (k.startsWith('_')) delete settings[k]
  return {
    id: f.id, instance_id: f.instance_id, kind: f.kind, name: f.name, language: f.language, settings,
    flow_json: f.flow_json, meta_flow_id: f.meta_flow_id, status: f.status, validation_errors: f.validation_errors || [],
    header_text: f.header_text, body_text: f.body_text, cta_text: f.cta_text,
    sends_count: f.sends_count, responses_count: f.responses_count, published_at: f.published_at,
    created_at: f.created_at, updated_at: f.updated_at,
    ...(defs ? { pending_changes: pendingChanges(f, defs) ?? false } : {}),
    endpoint_ready: f.kind !== 'booking' || !!(_endpoint as { public_key?: string } | undefined)?.public_key,
  }
}

export async function getFlow(db: DB, userId: string, id: string): Promise<FlowRow> {
  const row = dbCheck(await db.from('wa_flows').select('*').eq('user_id', userId).eq('id', id).maybeSingle(), 'load the flow') as FlowRow | null
  if (!row) throw new FlowError(404, 'not_found', 'Flow not found')
  return row
}

export async function countFlows(db: DB, userId: string): Promise<number> {
  const r = await db.from('wa_flows').select('id', { count: 'exact', head: true }).eq('user_id', userId).neq('status', 'deprecated')
  dbCheck(r as { data: unknown; error: unknown }, 'count flows')
  return r.count || 0
}

/** A retired flow that comes back takes a place on the plan like a new one. */
export async function assertFlowPlace(db: DB, userId: string, limit: number): Promise<void> {
  if (underLimit(limit, await countFlows(db, userId))) return
  throw new FlowError(403, 'plan_limit', `Your plan allows ${limit} WhatsApp Flows. Deprecate one or upgrade your plan.`, { limit, upgrade_required: true })
}

// ── Numbers ───────────────────────────────────────────────────────────────────

const INSTANCE_COLS = 'id,user_id,display_name,phone_number,phone_number_id,waba_id,access_token,instance_type,type,status'

export const isCloudInstance = (i: Pick<CloudInstance, 'instance_type' | 'type' | 'waba_id' | 'phone_number_id'>) =>
  resolveProvider(i) !== 'wa_web' && !!i.waba_id && !!i.phone_number_id

export async function listInstances(db: DB, userId: string): Promise<CloudInstance[]> {
  const { data } = await db.from('whatsapp_instances').select(INSTANCE_COLS).eq('user_id', userId).order('created_at')
  return (data || []) as CloudInstance[]
}

export const instanceOut = (i: CloudInstance) => ({
  id: i.id, display_name: i.display_name, phone_number: i.phone_number, status: i.status,
  provider: resolveProvider(i), cloud: isCloudInstance(i),
})

export async function getCloudInstance(db: DB, userId: string, id: string | null): Promise<CloudInstance> {
  if (!id) throw new FlowError(400, 'no_instance', 'Choose a WhatsApp number for this flow')
  const { data } = await db.from('whatsapp_instances').select(INSTANCE_COLS).eq('user_id', userId).eq('id', id).maybeSingle()
  const inst = data as CloudInstance | null
  if (!inst) throw new FlowError(400, 'no_instance', 'Choose a WhatsApp number for this flow')
  if (!isCloudInstance(inst) || !inst.access_token) throw new FlowError(400, 'not_cloud', 'WhatsApp Flows need a WhatsApp Cloud API number')
  return inst
}

// ── Building ──────────────────────────────────────────────────────────────────

export async function loadCustomDefs(db: DB, userId: string): Promise<CustomFieldDef[]> {
  const { data, error } = await db.from('crm_field_definitions').select('key,label,type,options').eq('user_id', userId).order('position')
  if (error) return []
  return ((data || []) as { key: string; label: string; type: string; options: unknown }[])
    .map(d => ({ key: d.key, label: d.label, type: d.type, options: Array.isArray(d.options) ? d.options.filter((o): o is string => typeof o === 'string') : [] }))
}

export function buildFlow(kind: FlowKind, lang: FlowLang, rawSettings: unknown, defs: CustomFieldDef[]): { json: FlowJson; built: BuiltMap } {
  const settings = sanitizeSettings(kind, rawSettings)
  return kind === 'booking'
    ? buildBookingFlow({ lang, settings: settings as BookingSettings, customDefs: defs })
    : buildQuoteFlow({ lang, settings: settings as QuoteSettings, customDefs: defs })
}

export const endpointUrl = (flowId: string) => `${appBaseUrl()}/api/wa-flows/endpoint/${flowId}`

// ── Endpoint key ──────────────────────────────────────────────────────────────

interface EndpointKey { private_key: string; public_key: string; instance_id: string; uploaded_at?: string | null }
const keyAad = (instanceId: string) => `wa_flows:${instanceId}:endpoint_private_key`

/** Decrypted private key of a booking flow (null when none / undecryptable). */
export function endpointPrivateKey(flow: FlowRow): string | null {
  const k = flow.settings?._endpoint as EndpointKey | undefined
  if (!k?.private_key || !k.instance_id) return null
  return decryptSecret(k.private_key, keyAad(k.instance_id))
}

/** The number's key pair: reused from another flow on the same number, else generated. Public key (re)uploaded to Meta. */
async function ensureEndpointKey(db: DB, flow: FlowRow, inst: CloudInstance): Promise<EndpointKey> {
  const own = flow.settings?._endpoint as EndpointKey | undefined
  let key: EndpointKey | null = own && own.instance_id === inst.id && decryptSecret(own.private_key, keyAad(inst.id)) ? own : null
  if (!key) {
    const { data } = await db.from('wa_flows').select('settings').eq('user_id', flow.user_id).eq('instance_id', inst.id).eq('kind', 'booking').neq('id', flow.id)
    for (const r of (data || []) as { settings: Record<string, any> }[]) {
      const k = r.settings?._endpoint as EndpointKey | undefined
      if (k?.instance_id === inst.id && k.public_key && decryptSecret(k.private_key, keyAad(inst.id))) { key = { ...k }; break }
    }
  }
  if (!key) {
    const pair = generateFlowKeyPair()
    key = { private_key: encryptSecret(pair.privateKey, keyAad(inst.id)), public_key: pair.publicKey, instance_id: inst.id }
  }
  // Idempotent: makes sure Meta has the key that matches what we decrypt with.
  await uploadBusinessPublicKey(String(inst.phone_number_id), String(inst.access_token), key.public_key)
  key.uploaded_at = new Date().toISOString()
  return key
}

// ── Publishing ────────────────────────────────────────────────────────────────

const metaErrors = (list: MetaValidationError[]) => list.slice(0, 50).map(e => ({
  error: e.error || e.error_type || 'INVALID', message: String(e.message || e.error || '').slice(0, 500),
  ...(e.line_start ? { line: e.line_start } : {}),
}))

/** Stores what happened on Meta. `updated_at` is the last time somebody changed the flow, so it stays. */
async function saveFlow(db: DB, flow: FlowRow, patch: Partial<FlowRow>): Promise<FlowRow> {
  const r = await db.from('wa_flows').update(patch).eq('id', flow.id).eq('user_id', flow.user_id).select('*').single()
  return dbCheck(r, 'save the flow') as FlowRow
}

/** Settings the server keeps for itself (keys, build map, the version being published): never sent out, never taken from a request. */
export const internalSettings = (settings: Record<string, unknown> | null | undefined): Record<string, unknown> =>
  Object.fromEntries(Object.entries(settings || {}).filter(([k]) => k.startsWith('_')))

/** Customers can open this flow right now. */
const isLive = (f: Pick<FlowRow, 'status' | 'meta_flow_id'>) => f.status === 'published' && !!f.meta_flow_id

/**
 * Build → (endpoint key) → create on Meta when needed → upload flow.json →
 * publish. A published flow cannot be edited on Meta, so publishing again
 * creates a new Meta flow and deprecates the old one afterwards. Until the new
 * one is really published the live one stays as it is (status, Meta id, build
 * map): the new id waits in `settings._pending` and Meta's validation errors
 * are stored on the row. A flow that is not live gets the status 'error'.
 * Nothing new on the screens: nothing is published, because the forms customers
 * already received would close for no reason.
 */
export async function publishOnMeta(db: DB, flow: FlowRow): Promise<FlowRow> {
  const live = isLive(flow)
  const inst = await getCloudInstance(db, flow.user_id, flow.instance_id)
  const token = String(inst.access_token)
  const defs = await loadCustomDefs(db, flow.user_id)
  const { json, built } = buildFlow(flow.kind, flow.language, flow.settings, defs)
  const local = validateFlowJson(json)
  if (local.length) {
    const validation_errors = local.map(message => ({ error: 'LOCAL', message }))
    return saveFlow(db, flow, live ? { validation_errors } : { status: 'error', flow_json: json, validation_errors })
  }
  if (flow.kind === 'booking') {
    const access = await planAccess(flow.user_id).catch(() => null)
    if (!access?.appointments) throw new FlowError(403, 'appointments_plan', 'Booking flows need Appointments on your plan')
    const services = await loadServices(db, flow.user_id, { activeOnly: true }).catch(() => [])
    if (!services.length) throw new FlowError(400, 'no_services', 'Add at least one active service in Appointments first')
  }
  if (!/^https:\/\//.test(appBaseUrl()) && flow.kind === 'booking') {
    throw new FlowError(400, 'endpoint_not_https', 'Booking flows need the app to run on an https address (NEXT_PUBLIC_APP_URL)')
  }

  const { _pending, ...kept } = (flow.settings || {}) as Record<string, unknown>
  const waiting = live ? (_pending as { meta_flow_id?: string } | undefined)?.meta_flow_id || null : null
  // What the row keeps while the live version is still the old one (the key pair is shared by both).
  const settings: Record<string, unknown> = live ? kept : { ...kept, _built: built }
  const publishedSettings = (): Record<string, unknown> => ({ ...settings, _built: built })
  try {
    if (flow.kind === 'booking') settings._endpoint = await ensureEndpointKey(db, flow, inst)

    if (live && pendingChanges(flow, defs) === false) {
      return await saveFlow(db, flow, { settings: publishedSettings(), validation_errors: [] })
    }

    const oldMetaId = flow.meta_flow_id
    // Only a version that was never published can still take a new form.
    let metaId = live ? waiting : flow.published_at || flow.status === 'deprecated' ? null : flow.meta_flow_id
    if (!metaId) {
      metaId = await createFlow(String(inst.waba_id), token, {
        name: `${flow.name} · ${flow.id.slice(0, 8)}${oldMetaId ? `-${Date.now().toString(36)}` : ''}`,
        category: META_CATEGORY[flow.kind],
        endpointUri: flow.kind === 'booking' ? endpointUrl(flow.id) : null,
      })
    }
    if (flow.kind === 'booking') {
      await updateFlowMetadata(metaId, token, { endpointUri: endpointUrl(flow.id), applicationId: (await platformKey('META_APP_ID')) || undefined })
        .catch(e => console.warn('[wa-flows] endpoint metadata update:', (e as Error)?.message))
    }
    // Remember the Meta id right away (a later step failing must not orphan it).
    flow = await saveFlow(db, flow, live
      ? { settings: { ...settings, _pending: { meta_flow_id: metaId } }, validation_errors: [] }
      : { meta_flow_id: metaId, flow_json: json, settings, status: 'uploaded', validation_errors: [] })

    const errors = await uploadFlowJson(metaId, token, json)
    if (errors.length) return saveFlow(db, flow, { ...(live ? {} : { status: 'error' as const }), validation_errors: metaErrors(errors) })

    await publishFlow(metaId, token)
    flow = await saveFlow(db, flow, {
      status: 'published', meta_flow_id: metaId, flow_json: json, settings: publishedSettings(),
      published_at: new Date().toISOString(), validation_errors: [],
    })
    if (oldMetaId && oldMetaId !== metaId) await deprecateFlow(oldMetaId, token).catch(() => {})
    return flow
  } catch (e) {
    if (e instanceof GraphError) {
      const details = (e as GraphError & { validationErrors?: unknown }).validationErrors
      const list = Array.isArray(details) ? metaErrors(details as MetaValidationError[]) : [{ error: 'META', message: e.message }]
      // Live: the next try starts with a fresh Meta flow (this one may be the reason).
      return saveFlow(db, flow, { ...(live ? {} : { status: 'error' as const }), validation_errors: list, settings })
    }
    throw e
  }
}

const META_STATUS: Record<string, FlowStatus> = { DRAFT: 'uploaded', PUBLISHED: 'published', DEPRECATED: 'deprecated', BLOCKED: 'error', THROTTLED: 'published' }

/** Re-reads the status and validation errors from Meta. */
export async function refreshFromMeta(db: DB, flow: FlowRow): Promise<FlowRow> {
  if (!flow.meta_flow_id) return flow
  const inst = await getCloudInstance(db, flow.user_id, flow.instance_id)
  try {
    const s = await getFlowStatus(flow.meta_flow_id, String(inst.access_token))
    const status = (s.status && META_STATUS[s.status]) || flow.status
    const errors = s.status === 'BLOCKED' ? [{ error: 'BLOCKED', message: 'Meta blocked this flow (endpoint health or policy).' }] : metaErrors(s.validation_errors)
    // A live flow keeps the reasons why its changes could not be published.
    const keep = isLive(flow) && status === 'published' && !errors.length
    return saveFlow(db, flow, { status, ...(keep ? {} : { validation_errors: errors }) })
  } catch (e) {
    if (e instanceof GraphError) throw new FlowError(502, 'meta_error', e.message)
    throw e
  }
}

export async function deprecateOnMeta(db: DB, flow: FlowRow): Promise<FlowRow> {
  // Its number was removed: nothing left to call Meta with.
  if (flow.meta_flow_id && flow.status === 'published' && flow.instance_id) {
    const inst = await getCloudInstance(db, flow.user_id, flow.instance_id)
    try { await deprecateFlow(flow.meta_flow_id, String(inst.access_token)) } catch (e) {
      if (e instanceof GraphError) throw new FlowError(502, 'meta_error', e.message)
      throw e
    }
  }
  return saveFlow(db, flow, { status: 'deprecated' })
}

// ── Booking data (initial screen + live free times) ───────────────────────────

export interface BookingContext {
  appt: ApptSettings
  lang: FlowLang
  initialData: () => Promise<BookingInitialData>
  slots: (serviceId: string, date: string) => Promise<{ start: string; staff_id: string; label: string }[]>
  summary: (serviceId: string, date: string) => Promise<string>
}

export async function bookingContext(db: DB, flow: FlowRow, now = Date.now()): Promise<BookingContext> {
  const appt = await loadSettings(db, flow.user_id)
  const s = sanitizeSettings('booking', flow.settings) as BookingSettings
  const all = await loadServices(db, flow.user_id, { activeOnly: true })
  const services = s.service_ids.length ? all.filter(x => s.service_ids.includes(x.id)) : all.filter(x => x.is_public)
  const staff = await loadStaff(db, flow.user_id, { activeOnly: true })
  const tz = appt.timezone
  const lang = flow.language
  let cached: BookingInitialData | null = null
  return {
    appt, lang,
    initialData: async () => {
      if (cached) return cached
      const today = dateKeyIn(now, tz)
      const days = Math.max(1, Math.min(s.days_ahead, appt.max_advance_days || s.days_ahead))
      const max = addDays(today, days - 1)
      const people = new Map(services.flatMap(sv => staffForService(sv, staff)).map(p => [p.id, p]))
      const unavailable: string[] = []
      for (let i = 0; i < days; i++) {
        const d = addDays(today, i)
        if (!Array.from(people.values()).some(p => rangesOn(p.working_hours, d).length)) unavailable.push(d)
      }
      cached = {
        services: services.slice(0, 100).map(sv => ({ id: sv.id, title: sv.name.slice(0, 30), description: flowText(lang, 'b_minutes', { n: sv.duration_min }) })),
        min_date: today, max_date: max, unavailable_dates: unavailable,
      }
      return cached
    },
    slots: async (serviceId, date) => {
      const service = services.find(x => x.id === serviceId)
      if (!service) return []
      const [day] = await availableSlots(db, flow.user_id, appt, { service, staff, fromDate: date, days: 1, now })
      return (day?.slots || []).map(x => ({ start: x.start, staff_id: x.staff_id, label: fmtTime(Date.parse(x.start), tz, lang) }))
    },
    summary: async (serviceId, date) => {
      const service = services.find(x => x.id === serviceId)
      return `${service?.name || ''} · ${fmtDay(date, lang)}`.slice(0, 80)
    },
  }
}

// ── Sending ───────────────────────────────────────────────────────────────────

export type SendFailCode =
  | 'not_published' | 'not_cloud' | 'no_instance' | 'contact_not_found' | 'invalid_phone' | 'sample_contact' | 'opted_out'
  | 'blocked' | 'plan_limit' | 'account_suspended' | 'outside_window' | 'no_services' | 'send_failed'

export type SendResult =
  | { ok: true; send: Record<string, unknown> }
  | { ok: false; status: number; code: SendFailCode; error: string }

const fail = (status: number, code: SendFailCode, error: string): SendResult => ({ ok: false, status, code, error })
const digitsOnly = (v: unknown) => (typeof v === 'string' ? toLatinDigits(v).replace(/[^0-9]/g, '').replace(/^0+/, '') : '')

/**
 * Sends a published flow to one contact (by id) or phone. Refuses sample
 * contacts, opted-out / blocked numbers, and — interactive messages need an
 * open customer-service window — numbers that did not write to this number in
 * the last 24 hours.
 */
export async function sendFlow(db: DB, p: { flow: FlowRow; contactId?: string | null; phone?: string | null; sentBy: string | null; source: 'dashboard' | 'api' }): Promise<SendResult> {
  const { flow } = p
  if (flow.status !== 'published' || !flow.meta_flow_id) return fail(409, 'not_published', 'Publish this flow before sending it')
  let inst: CloudInstance
  try { inst = await getCloudInstance(db, flow.user_id, flow.instance_id) } catch (e) {
    const fe = e as FlowError
    return fail(400, fe.code === 'not_cloud' ? 'not_cloud' : 'no_instance', fe.message)
  }

  // Recipient
  type ContactRef = { id: string; phone: string; is_sample?: boolean | null }
  let contact = null as ContactRef | null
  if (p.contactId) {
    const { data } = await db.from('contacts').select('id, phone, is_sample').eq('user_id', flow.user_id).eq('id', p.contactId).maybeSingle()
    contact = data as ContactRef | null
    if (!contact) return fail(404, 'contact_not_found', 'Contact not found')
  }
  const known = contact?.phone || p.phone
  const phone = waUserId(known) ? String(known) : digitsOnly(known)
  if (!waUserId(phone) && (phone.length < 7 || phone.length > 15)) return fail(400, 'invalid_phone', 'A valid WhatsApp number is required')
  if (!contact) {
    const { data } = await db.from('contacts').select('id, phone, is_sample').eq('user_id', flow.user_id).in('phone', [phone, `+${phone}`]).limit(5)
    const rows = (data || []) as { id: string; phone: string; is_sample?: boolean | null }[]
    if (rows.some(r => r.is_sample === true)) return fail(400, 'sample_contact', 'Sample contacts are never messaged')
    contact = rows[0] || null
  }
  if (contact?.is_sample === true) return fail(400, 'sample_contact', 'Sample contacts are never messaged')

  const guard = await checkSendAllowed(flow.user_id, phone)
  if (!guard.allowed) {
    const code: SendFailCode = guard.code === 'opted_out' || guard.code === 'blocked' || guard.code === 'account_suspended' ? guard.code : 'plan_limit'
    return fail(code === 'opted_out' || code === 'blocked' ? 400 : 403, code, guard.error || 'Not allowed')
  }
  if (!(await isInWindow(flow.user_id, phone, inst.id))) {
    return fail(409, 'outside_window', 'This customer has not written to this number in the last 24 hours. A flow can only be sent inside the 24-hour customer service window.')
  }

  // First screen data
  let screen = QUOTE_FIRST_SCREEN
  let data: Record<string, unknown> | undefined
  if (flow.kind === 'booking') {
    const ctx = await bookingContext(db, flow)
    const init = await ctx.initialData()
    if (!init.services.length) return fail(400, 'no_services', 'This flow has no active services')
    screen = BOOKING_FIRST_SCREEN
    data = { ...init }
  }

  const token = newFlowToken()
  const defaults = defaultMessage(flow.kind, flow.language)
  const ins = await db.from('wa_flow_sends').insert({
    user_id: flow.user_id, flow_id: flow.id, instance_id: inst.id, contact_id: contact?.id || null, phone,
    flow_token: token, status: 'sent', sent_by: p.sentBy,
  }).select('*').single()
  const row = dbCheck(ins, 'record the send') as Record<string, unknown>

  let wamid: string | null = null
  try {
    wamid = await sendFlowMessage(String(inst.phone_number_id), String(inst.access_token), {
      to: phone, flowId: flow.meta_flow_id, flowToken: token,
      header: flow.header_text ?? defaults.header_text, body: flow.body_text || defaults.body_text, cta: flow.cta_text || defaults.cta_text,
      action: 'navigate', screen, data,
    })
  } catch (e) {
    const msg = e instanceof GraphError ? e.message : 'Send failed'
    await db.from('wa_flow_sends').update({ status: 'failed', error: msg.slice(0, 500) }).eq('id', row.id as string)
    return fail(502, 'send_failed', msg)
  }
  await db.from('wa_flow_sends').update({ wa_message_id: wamid }).eq('id', row.id as string)
  const content = `${flow.body_text || defaults.body_text}\n[${flow.cta_text || defaults.cta_text}]`
  const saved = await insertMessage({
    user_id: flow.user_id, instance_id: inst.id, contact_id: contact?.id || null, wa_message_id: wamid,
    direction: 'outbound', type: 'interactive', content,
    status: 'sent', meta: { method: 'interactive', source: `wa_flow_${p.source}`, flow_id: flow.id, ...(p.sentBy ? { sent_by: p.sentBy } : {}) },
  })
  if (!saved.error) await emitMessageSent({ userId: flow.user_id, instanceId: String(inst.id), to: phone, messageId: wamid, rowId: saved.id, contactId: contact?.id as string | undefined, type: 'interactive', content, source: `wa_flow_${p.source}`, method: 'interactive' })
  await db.rpc('capture_count', { p_kind: 'wa_flow_sent', p_id: flow.id })
  return { ok: true, send: { ...sendOut(row), wa_message_id: wamid } }
}

export const sendOut = (s: Record<string, unknown>) => ({
  id: s.id, flow_id: s.flow_id, instance_id: s.instance_id, contact_id: s.contact_id, phone: s.phone, status: s.status,
  error: s.error ?? null, response: s.response ?? null, result: s.result ?? {}, wa_message_id: s.wa_message_id ?? null,
  responded_at: s.responded_at ?? null, created_at: s.created_at,
})
