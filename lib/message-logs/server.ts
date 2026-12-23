// Message logs — queries behind Dashboard → Logs, the CSV export and the mobile
// Logs screen. Server-side only.
//
// Rows come from two tables, merged newest first with a keyset cursor:
//   messages               outbound rows (direction 'outbound'): status sent /
//                          delivered / read / failed, meta.source, meta.error_*
//   message_send_failures  sends rejected before a messages row existed (375)
// The Webhooks tab reads webhook_deliveries (032): outgoing webhook deliveries
// whose first attempt failed, with their retries.
//
// Scoping (same rules as the inbox APIs):
//   - the account is the owner (requireAuth resolves sub-accounts / members);
//   - members limited to some numbers (Team → Inboxes) only see those numbers,
//     and no webhooks: a delivery carries messages of any number;
//   - members with a record scope (#99) or in branches (#98) only see messages
//     of conversations assigned to their scope (or unassigned) with customers
//     of their branches, and no rejected sends / webhooks.
import { supabaseAdmin } from '../supabase'
import type { JWTPayload } from '../auth'
import { getAllowedInstances } from '../inbox-access'
import { applyAccess, branchContact, recordAccess } from '../governance/scope'
import { getUserPlanOrThrow } from '../middleware'
import { isMissingDbObject } from '../db-compat'
import { ofFormerNumber, removedNumbers } from '../number-removal'
import { isPlaceholderPhone } from '../channels/types'
import { knownTimeZone } from '../timezones'
import { accountTz } from '../reports/server'
import {
  BUCKET_STATUSES, classifySource, failureSources, isLogSource, messageSourceFilter, preview, statusBucket,
  successRate, type LogSource, type LogTab, type StatusBucket,
} from './sources'
import { applyCursor, mergePage, type LogFilters } from './query'

export { parseCursor, parseFilters, mergePage, MAX_RANGE_DAYS, CHANNELS } from './query'
export type { LogFilters, LogsTab } from './query'
import { errorFromMeta, failureReason, type FailureReason } from './reasons'

type Db = ReturnType<typeof supabaseAdmin>
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const PAGE_SIZE = 50
export const EXPORT_MAX_ROWS = 5000
const SCOPED_CONTACTS_MAX = 1000
/** Contact ids in one request: more make an address the gateway refuses. */
const CONTACTS_PER_REQUEST = 150

/** Whose days `from` and `to` are: `?tz=` (the page sends the browser's), else the account's. */
export async function logTimeZone(db: Db, ownerId: string, asked: unknown): Promise<string> {
  return knownTimeZone(asked) || accountTz(db, ownerId)
}

// ── Plan gate ────────────────────────────────────────────────────────────────
/** allow_message_logs (377). Before the migration runs the column is missing → allowed. */
export async function messageLogsAllowed(userId: string): Promise<boolean> {
  const plan = await getUserPlanOrThrow(userId)
  if (!plan) return true
  if (!Object.prototype.hasOwnProperty.call(plan, 'allow_message_logs')) return true
  return plan.allow_message_logs === true
}
export const PLAN_LOCKED = { error: 'Your plan does not include message logs', code: 'plan_feature_required', feature: 'allow_message_logs', upgrade_required: true } as const

// ── Scope ────────────────────────────────────────────────────────────────────
export interface LogScope {
  ownerId: string
  /** null = every number of the account. */
  instances: string[] | null
  /** null = every contact; else only these contacts' messages (record scope, branches). */
  contacts: string[] | null
  /** Rejected sends and webhooks have no contact: hidden for limited members. */
  accountWide: boolean
}

export const seesWebhooks = (s: LogScope) => s.accountWide && !s.instances

export async function scopeFor(db: Db, user: Pick<JWTPayload, 'userId' | 'actualUserId' | 'memberRole' | 'memberPermissions'>): Promise<LogScope> {
  const ownerId = user.userId
  const acting = user.actualUserId || user.userId
  const [instances, access] = await Promise.all([getAllowedInstances(db, acting, ownerId), recordAccess(user)])
  if (!access.limited) return { ownerId, instances, contacts: null, accountWide: true }
  const { data } = await applyAccess(db.from('conversation_assignments').select(branchContact('contact_id', access)).eq('owner_id', ownerId), access, 'conversation')
    .order('last_message_at', { ascending: false, nullsFirst: false }).limit(SCOPED_CONTACTS_MAX)
  const contacts = Array.from(new Set(((data || []) as unknown as { contact_id: string | null }[]).map(r => r.contact_id).filter((x): x is string => !!x)))
  return { ownerId, instances, contacts, accountWide: false }
}

// ── Query builders ───────────────────────────────────────────────────────────
/** The scope in parts small enough for one request each; almost always just the scope itself. */
export function scopeParts(s: LogScope): LogScope[] {
  if (!s.contacts || s.contacts.length <= CONTACTS_PER_REQUEST) return [s]
  const parts: LogScope[] = []
  for (let i = 0; i < s.contacts.length; i += CONTACTS_PER_REQUEST) parts.push({ ...s, contacts: s.contacts.slice(i, i + CONTACTS_PER_REQUEST) })
  return parts
}

type Q = any // eslint-disable-line @typescript-eslint/no-explicit-any -- PostgREST builder chains

const NONE = '00000000-0000-0000-0000-000000000000'

async function phoneContacts(db: Db, ownerId: string, digits: string): Promise<string[]> {
  const { data } = await db.from('contacts').select('id').eq('user_id', ownerId).like('phone', `%${digits}%`).limit(200)
  return (data || []).map(r => r.id as string)
}

function messageFilters(q: Q, f: LogFilters, s: LogScope, phoneIds: string[] | null, opts: { status?: boolean } = {}): Q {
  q = q.eq('user_id', s.ownerId).eq('direction', 'outbound').gte('created_at', f.from).lte('created_at', f.to)
  const src = messageSourceFilter(f.tab as LogTab, f.source)
  if (src) q = q.or(src)
  if (opts.status !== false && f.status) q = q.in('status', BUCKET_STATUSES[f.status] as string[])
  if (f.channel === 'whatsapp') q = q.or('channel.is.null,channel.eq.whatsapp')
  else if (f.channel) q = q.eq('channel', f.channel)
  if (f.instanceId) q = q.or(ofFormerNumber(f.instanceId))
  if (s.instances) q = q.in('instance_id', s.instances.length ? s.instances : [NONE])
  if (s.contacts) q = q.in('contact_id', s.contacts.length ? s.contacts : [NONE])
  if (f.apiKeyId) q = q.eq('meta->>api_key_id', f.apiKeyId)
  if (f.q) {
    const ids = phoneIds || []
    q = q.or(`to_phone.like.*${f.q}*${ids.length ? `,contact_id.in.(${ids.join(',')})` : ''}`)
  }
  return q
}

/** Whether failure rows can match the filters at all (status success/pending never match). */
function failuresApply(f: LogFilters, s: LogScope): boolean {
  if (!s.accountWide) return false
  if (f.status && f.status !== 'failed') return false
  if (f.source === 'untagged') return false
  return true
}

function failureFilters(q: Q, f: LogFilters, s: LogScope): Q {
  q = q.eq('user_id', s.ownerId).gte('created_at', f.from).lte('created_at', f.to)
  const srcs = failureSources(f.tab as LogTab, f.source)
  if (srcs) q = q.in('source', srcs)
  else q = q.neq('source', 'api')
  if (f.channel) q = q.eq('channel', f.channel)
  if (f.instanceId) q = q.eq('instance_id', f.instanceId)
  if (s.instances) q = q.in('instance_id', s.instances.length ? s.instances : [NONE])
  if (f.apiKeyId) q = q.eq('api_key_id', f.apiKeyId)
  if (f.q) q = q.like('to_phone', `%${f.q}%`)
  return q
}

// ── Rows ─────────────────────────────────────────────────────────────────────
export interface LogRow {
  kind: 'message' | 'rejected'
  id: string
  created_at: string
  to: string | null
  contact: { id: string; name: string | null } | null
  channel: string
  instance_id: string | null
  source: LogSource
  content: string
  type: string | null
  status: StatusBucket
  raw_status: string
  reason: FailureReason | null
  error_code: string | null
  error_message: string | null
  campaign_id: string | null
  api_key_id: string | null
  endpoint: string | null
  http_status: number | null
}

type MsgRow = { id: string; created_at: string; to_phone: string | null; contact_id: string | null; channel: string | null; instance_id: string | null; former_instance_id?: string | null; type: string | null; content: string | null; caption: string | null; status: string | null; campaign_id: string | null; meta: Record<string, unknown> | null; contacts?: { id: string; name: string | null; phone: string | null } | null }
type FailRow = { id: string; created_at: string; to_phone: string | null; channel: string | null; instance_id: string | null; source: string; content_preview: string | null; error_code: string | null; error_message: string | null; campaign_id: string | null; api_key_id: string | null; endpoint: string | null; http_status: number | null }

/** A number or address someone was written to; the internal id of an Instagram, Telegram … customer is none. */
const realAddress = (v: string | null | undefined): string | null => (v && !isPlaceholderPhone(v) ? v : null)

export function messageToRow(m: MsgRow): LogRow {
  const meta = m.meta && typeof m.meta === 'object' ? m.meta : {}
  const bucket = statusBucket(m.status)
  const err = errorFromMeta(meta)
  const failed = bucket === 'failed'
  return {
    kind: 'message', id: m.id, created_at: m.created_at,
    to: realAddress(m.to_phone) || realAddress(m.contacts?.phone),
    contact: m.contacts ? { id: m.contacts.id, name: m.contacts.name } : null,
    channel: m.channel || 'whatsapp', instance_id: m.instance_id || m.former_instance_id || null,
    source: classifySource(meta, m.campaign_id),
    content: preview(m.content || m.caption || (m.type && m.type !== 'text' ? `[${m.type}]` : '')),
    type: m.type, status: bucket, raw_status: String(m.status || ''),
    reason: failed ? failureReason(err.code, err.message) : null,
    error_code: failed ? err.code : null, error_message: failed ? err.message : null,
    campaign_id: m.campaign_id, api_key_id: typeof meta.api_key_id === 'string' ? meta.api_key_id : null,
    endpoint: null, http_status: null,
  }
}

export function failureToRow(r: FailRow): LogRow {
  return {
    kind: 'rejected', id: r.id, created_at: r.created_at, to: realAddress(r.to_phone), contact: null,
    channel: r.channel || 'whatsapp', instance_id: r.instance_id,
    source: isLogSource(r.source) ? r.source : 'other',
    content: preview(r.content_preview || ''), type: null, status: 'failed', raw_status: 'rejected',
    reason: failureReason(r.error_code, r.error_message), error_code: r.error_code, error_message: r.error_message,
    campaign_id: r.campaign_id, api_key_id: r.api_key_id, endpoint: r.endpoint, http_status: r.http_status,
  }
}

const MSG_COLS = 'id, created_at, to_phone, contact_id, channel, instance_id, former_instance_id, type, content, caption, status, campaign_id, meta, contacts(id, name, phone)'
const FAIL_COLS = 'id, created_at, to_phone, channel, instance_id, source, content_preview, error_code, error_message, campaign_id, api_key_id, endpoint, http_status'

let failuresTableMissing = false

export async function listRows(db: Db, f: LogFilters, s: LogScope, limit = PAGE_SIZE): Promise<{ rows: LogRow[]; next: string | null; failures_ready: boolean }> {
  const phoneIds = f.q ? await phoneContacts(db, s.ownerId, f.q) : null
  const mq = Promise.all(scopeParts(s).map(p => applyCursor(messageFilters(db.from('messages').select(MSG_COLS), f, p, phoneIds), f.cursor)
    .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(limit + 1)))
  const wantFailures = failuresApply(f, s) && !failuresTableMissing
  const fq = wantFailures
    ? applyCursor(failureFilters(db.from('message_send_failures').select(FAIL_COLS), f, s), f.cursor)
      .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(limit + 1)
    : null
  const [m, fr] = await Promise.all([mq, fq])
  for (const r of m) if (r.error) throw r.error
  let fails: LogRow[] = []
  if (fr?.error) {
    if (isMissingDbObject(fr.error)) failuresTableMissing = true
    else throw fr.error
  } else if (fr) fails = ((fr.data || []) as FailRow[]).map(failureToRow)
  const page = mergePage(m.flatMap(r => ((r.data || []) as unknown as MsgRow[]).map(messageToRow)), fails, limit)
  return { ...page, failures_ready: !failuresTableMissing }
}

// ── Summary ──────────────────────────────────────────────────────────────────
export interface LogSummary { total: number; success: number; pending: number; failed: number; rejected: number; success_rate: number | null }

export async function summary(db: Db, f: LogFilters, s: LogScope): Promise<LogSummary> {
  const phoneIds = f.q ? await phoneContacts(db, s.ownerId, f.q) : null
  const count = (b: StatusBucket) => {
    if (f.status && f.status !== b) return Promise.resolve(0)
    return Promise.all(scopeParts(s).map(p => messageFilters(db.from('messages').select('id', { count: 'exact', head: true }), { ...f, status: b }, p, phoneIds)
      .then((r: { count: number | null; error: unknown }) => { if (r.error) throw r.error; return r.count || 0 }) as Promise<number>))
      .then(n => n.reduce((a, b2) => a + b2, 0))
  }
  const rejected = failuresApply(f, s) && !failuresTableMissing
    ? failureFilters(db.from('message_send_failures').select('id', { count: 'exact', head: true }), f, s)
      .then((r: { count: number | null; error: unknown }) => {
        if (r.error) { if (isMissingDbObject(r.error)) { failuresTableMissing = true; return 0 } throw r.error }
        return r.count || 0
      })
    : Promise.resolve(0)
  const [success, pending, failedMsgs, rej] = await Promise.all([count('success'), count('pending'), count('failed'), rejected])
  const failed = failedMsgs + rej
  return { total: success + pending + failed, success, pending, failed, rejected: rej, success_rate: successRate({ success, pending, failed }) }
}

// ── Webhooks tab ─────────────────────────────────────────────────────────────
export interface WebhookRow { id: string; created_at: string; event: string; status: 'delivered' | 'pending' | 'failed'; attempts: number; last_status: number | null; last_error: string | null; delivered_at: string | null; next_attempt_at: string | null; target: string | null; label: string | null }

function hostOf(url: unknown): string | null {
  try { return new URL(String(url)).host } catch { return null }
}

export async function webhookRows(db: Db, f: LogFilters, s: LogScope, limit = PAGE_SIZE): Promise<{ rows: WebhookRow[]; next: string | null; summary: LogSummary }> {
  if (!seesWebhooks(s)) return { rows: [], next: null, summary: { total: 0, success: 0, pending: 0, failed: 0, rejected: 0, success_rate: null } }
  const map: Record<StatusBucket, string> = { success: 'delivered', pending: 'pending', failed: 'failed' }
  const base = (q: Q) => q.eq('user_id', s.ownerId).gte('created_at', f.from).lte('created_at', f.to)
  let lq = base(db.from('webhook_deliveries').select('id, created_at, event, status, attempts, last_status, last_error, delivered_at, next_attempt_at, zapier_hooks(target_url, label)'))
  if (f.status) lq = lq.eq('status', map[f.status])
  lq = applyCursor(lq, f.cursor).order('created_at', { ascending: false }).order('id', { ascending: false }).limit(limit + 1)
  const cnt = (b: StatusBucket) => f.status && f.status !== b ? 0 : base(db.from('webhook_deliveries').select('id', { count: 'exact', head: true })).eq('status', map[b])
    .then((r: { count: number | null; error: unknown }) => { if (r.error) { if (isMissingDbObject(r.error)) return 0; throw r.error } return r.count || 0 })
  const [l, d, p, x] = await Promise.all([lq, cnt('success'), cnt('pending'), cnt('failed')])
  if (l.error && !isMissingDbObject(l.error)) throw l.error
  type W = { id: string; created_at: string; event: string; status: string; attempts: number; last_status: number | null; last_error: string | null; delivered_at: string | null; next_attempt_at: string | null; zapier_hooks?: { target_url?: string; label?: string | null } | null }
  const raw = (l.error ? [] : (l.data || [])) as W[]
  const page = mergePage(raw, [], limit)
  return {
    rows: page.rows.map(w => ({
      id: w.id, created_at: w.created_at, event: w.event,
      status: w.status === 'delivered' ? 'delivered' : w.status === 'failed' ? 'failed' : 'pending',
      attempts: w.attempts, last_status: w.last_status, last_error: w.last_error, delivered_at: w.delivered_at,
      next_attempt_at: w.status === 'pending' ? w.next_attempt_at : null,
      target: hostOf(w.zapier_hooks?.target_url), label: w.zapier_hooks?.label || null,
    })),
    next: page.next,
    summary: { total: d + p + x, success: d, pending: p, failed: x, rejected: 0, success_rate: successRate({ success: d, pending: p, failed: x }) },
  }
}

// ── Filter options ───────────────────────────────────────────────────────────
export async function filterOptions(db: Db, s: LogScope): Promise<{ instances: { id: string; name: string; phone: string | null; deleted?: boolean }[]; api_keys: { id: string; name: string }[] }> {
  let iq = db.from('whatsapp_instances').select('id, name:display_name, phone_number').eq('user_id', s.ownerId).order('created_at', { ascending: true }).limit(100)
  if (s.instances) iq = iq.in('id', s.instances.length ? s.instances : [NONE])
  const [i, k, gone] = await Promise.all([
    iq,
    s.accountWide ? db.from('api_keys').select('id, name').eq('user_id', s.ownerId).order('created_at', { ascending: false }).limit(100) : Promise.resolve({ data: [] as { id: string; name: string }[] }),
    s.instances ? null : removedNumbers(db, s.ownerId),
  ])
  return {
    instances: [
      ...((i.data || []) as { id: string; name: string | null; phone_number: string | null }[]).map(r => ({ id: r.id, name: r.name || r.phone_number || r.id.slice(0, 8), phone: r.phone_number })),
      ...Array.from(gone?.values() || []).map(r => ({ id: r.id, name: r.display_name || r.phone_number || r.id.slice(0, 8), phone: r.phone_number, deleted: true })),
    ],
    api_keys: ((k.data || []) as { id: string; name: string | null }[]).map(r => ({ id: r.id, name: r.name || r.id.slice(0, 8) })),
  }
}

// ── Detail ───────────────────────────────────────────────────────────────────
export async function detail(db: Db, s: LogScope, kind: string, id: string): Promise<Record<string, unknown> | null> {
  if (!UUID.test(id)) return null
  if (kind === 'rejected') {
    if (!s.accountWide) return null
    const { data } = await db.from('message_send_failures').select('*').eq('id', id).eq('user_id', s.ownerId).maybeSingle()
    if (!data) return null
    if (s.instances && !s.instances.includes(data.instance_id)) return null
    return { row: failureToRow(data as FailRow), record: data }
  }
  if (kind === 'webhook') {
    if (!seesWebhooks(s)) return null
    const { data } = await db.from('webhook_deliveries').select('*, zapier_hooks(target_url, label, event)').eq('id', id).eq('user_id', s.ownerId).maybeSingle()
    return data ? { record: data } : null
  }
  const { data } = await db.from('messages').select(`${MSG_COLS}, wa_message_id, media_url, direction, from_phone`).eq('id', id).eq('user_id', s.ownerId).eq('direction', 'outbound').maybeSingle()
  if (!data) return null
  if (s.instances && !s.instances.includes((data.instance_id || data.former_instance_id) as string)) return null
  if (s.contacts && (!data.contact_id || !s.contacts.includes(data.contact_id as string))) return null
  const row = messageToRow(data as unknown as MsgRow)
  const [campaign, conv] = await Promise.all([
    data.campaign_id ? db.from('campaigns').select('id, name').eq('id', data.campaign_id).eq('user_id', s.ownerId).maybeSingle() : Promise.resolve({ data: null }),
    data.contact_id ? db.from('conversation_assignments').select('id').eq('owner_id', s.ownerId).eq('contact_id', data.contact_id).limit(1) : Promise.resolve({ data: null }),
  ])
  const meta = (data.meta && typeof data.meta === 'object' ? data.meta : {}) as Record<string, unknown>
  return {
    row,
    record: { ...data, contacts: undefined },
    status_at: meta.status_at && typeof meta.status_at === 'object' ? meta.status_at : {},
    campaign: (campaign as { data: { id: string; name: string } | null }).data,
    conversation_id: Array.isArray((conv as { data: unknown }).data) ? ((conv as { data: { id: string }[] }).data[0]?.id || null) : null,
  }
}
