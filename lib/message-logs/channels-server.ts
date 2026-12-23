// Message logs — Email and Groups & Channels tabs, server side. Reads the views
// of migration 389 (message_log_email, message_log_groups) with the service
// role, always filtered by the account (user_id) and the member's scope:
//   - members limited to some numbers only see group / Channel sends of those numbers;
//   - members with a record scope (#99) only see emails to contacts in their
//     scope, and no group / Channel sends (they have no contact).
// Before migration 389 runs the tabs answer { ready: false } with no rows.
import { supabaseAdmin } from '../supabase'
import { getChPlan } from '../channels/plan'
import { isMissingDbObject } from '../db-compat'
import { applyCursor, mergePage, type LogFilters } from './query'
import { successRate, type StatusBucket } from './sources'
import {
  EMAIL_BUCKETS, EMAIL_STATUSES, GROUP_STATUSES, emailViewToRow, groupViewToRow,
  type EmailLogRow, type EmailStatus, type EmailViewRow, type GroupLogRow, type GroupStatus, type GroupViewRow,
} from './channels'
import { scopeParts, type LogScope, type LogSummary } from './server'

type Db = ReturnType<typeof supabaseAdmin>
type Q = any // eslint-disable-line @typescript-eslint/no-explicit-any -- PostgREST builder chains
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const NONE = '00000000-0000-0000-0000-000000000000'
const PAGE_SIZE = 50

// ── Plan ────────────────────────────────────────────────────────────────────
export interface ChannelFeatures { email: boolean; groups: boolean; channels: boolean }

/** allow_email_marketing / allow_wa_groups / allow_wa_newsletters of the account's plan. */
export async function channelFeatures(ownerId: string): Promise<ChannelFeatures> {
  const p = await getChPlan(ownerId)
  return { email: !!p.features.allow_email_marketing, groups: !!p.features.allow_wa_groups, channels: !!p.features.allow_wa_newsletters }
}

export const FEATURE_LOCKED = {
  email: { feature_locked: true, feature: 'allow_email_marketing' },
  groups: { feature_locked: true, feature: 'allow_wa_groups' },
} as const

// ── Shared ──────────────────────────────────────────────────────────────────
const count = (r: { count: number | null; error: unknown }) => { if (r.error) throw r.error; return r.count || 0 }
const emptySummary = (): LogSummary => ({ total: 0, success: 0, pending: 0, failed: 0, rejected: 0, success_rate: null })

const missingViews = { email: false, groups: false }
/** Marks a view missing (migration 389 not applied) and swallows the error; rethrows anything else. */
function viewError(which: 'email' | 'groups', e: unknown): void {
  if (isMissingDbObject(e as { code?: string; message?: string })) { missingViews[which] = true; return }
  throw e
}

// ── Email ───────────────────────────────────────────────────────────────────
const EMAIL_COLS = 'id, created_at, kind, origin, campaign_id, campaign_name, subject, email, name, contact_id, api_key_id, status, raw_status, error_code, error, sent_at, delivered_at, opened_at, clicked_at, bounced_at, complained_at, unsubscribed_at, open_count, click_count'

function emailFilters(q: Q, f: LogFilters, s: LogScope, opts: { status?: boolean } = {}): Q {
  q = q.eq('user_id', s.ownerId).gte('created_at', f.from).lte('created_at', f.to)
  if (opts.status !== false && f.statuses) q = q.in('status', f.statuses)
  if (f.campaignId) q = q.eq('campaign_id', f.campaignId)
  if (f.origin) q = q.eq('origin', f.origin)
  if (s.contacts) q = q.in('contact_id', s.contacts.length ? s.contacts : [NONE])
  if (f.text) q = q.or(`email.ilike."*${f.text}*",subject.ilike."*${f.text}*",campaign_name.ilike."*${f.text}*"`)
  return q
}

export async function emailRows(db: Db, f: LogFilters, s: LogScope, limit = PAGE_SIZE): Promise<{ rows: EmailLogRow[]; next: string | null; ready: boolean }> {
  const parts = await Promise.all(scopeParts(s).map(p => applyCursor(emailFilters(db.from('message_log_email').select(EMAIL_COLS), f, p), f.cursor)
    .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(limit + 1)))
  for (const r of parts) if (r.error) { viewError('email', r.error); return { rows: [], next: null, ready: false } }
  missingViews.email = false
  const page = mergePage(parts.flatMap(r => ((r.data || []) as unknown as EmailViewRow[]).map(emailViewToRow)), [], limit)
  return { ...page, ready: true }
}

export interface EmailSummary extends LogSummary { by_status: Record<EmailStatus, number> }

export async function emailSummary(db: Db, f: LogFilters, s: LogScope): Promise<EmailSummary> {
  const by = Object.fromEntries(EMAIL_STATUSES.map(st => [st, 0])) as Record<EmailStatus, number>
  if (missingViews.email) return { ...emptySummary(), by_status: by }
  try {
    const counts = await Promise.all(EMAIL_STATUSES.map(st => {
      if (f.statuses && !f.statuses.includes(st)) return Promise.resolve(0)
      return Promise.all(scopeParts(s).map(p => emailFilters(db.from('message_log_email').select('id', { count: 'exact', head: true }), f, p, { status: false }).eq('status', st).then(count) as Promise<number>))
        .then(n => n.reduce((a, b) => a + b, 0))
    }))
    EMAIL_STATUSES.forEach((st, i) => { by[st] = counts[i] })
  } catch (e) {
    viewError('email', e)
    return { ...emptySummary(), by_status: by }
  }
  const sum = (b: StatusBucket) => EMAIL_BUCKETS[b].reduce((n, st) => n + by[st], 0)
  const success = sum('success'), pending = sum('pending'), failed = sum('failed')
  // Rate over what was handed to the provider (queued emails are not counted yet).
  return { total: success + pending + failed, success, pending, failed, rejected: 0, success_rate: successRate({ success, pending: 0, failed }), by_status: by }
}

// ── Groups & Channels ───────────────────────────────────────────────────────
const GROUP_COLS = 'id, created_at, kind, target_type, target_id, target_name, target_jid, instance_id, content, media_type, media_filename, status, error_code, error, send_id, sent_by'

/** Target types the plan allows (null = both). */
function allowedTargets(feat: ChannelFeatures): 'group' | 'channel' | null | false {
  if (feat.groups && feat.channels) return null
  if (feat.groups) return 'group'
  if (feat.channels) return 'channel'
  return false
}

function groupFilters(q: Q, f: LogFilters, s: LogScope, feat: ChannelFeatures, opts: { status?: boolean } = {}): Q {
  q = q.eq('user_id', s.ownerId).gte('created_at', f.from).lte('created_at', f.to)
  if (opts.status !== false && f.statuses) q = q.in('status', f.statuses)
  const only = allowedTargets(feat)
  if (only) q = q.eq('target_type', only)
  if (f.targetType) q = q.eq('target_type', f.targetType)
  if (f.targetId) q = q.eq('target_id', f.targetId)
  if (f.instanceId) q = q.eq('instance_id', f.instanceId)
  if (s.instances) q = q.in('instance_id', s.instances.length ? s.instances : [NONE])
  if (f.text) q = q.or(`target_name.ilike."*${f.text}*",content.ilike."*${f.text}*"`)
  return q
}

export async function groupRows(db: Db, f: LogFilters, s: LogScope, feat: ChannelFeatures, limit = PAGE_SIZE): Promise<{ rows: GroupLogRow[]; next: string | null; ready: boolean }> {
  if (!s.accountWide || allowedTargets(feat) === false) return { rows: [], next: null, ready: !missingViews.groups }
  const q = applyCursor(groupFilters(db.from('message_log_groups').select(GROUP_COLS), f, s, feat), f.cursor)
    .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(limit + 1)
  const r = await q
  if (r.error) { viewError('groups', r.error); return { rows: [], next: null, ready: false } }
  missingViews.groups = false
  const page = mergePage(((r.data || []) as GroupViewRow[]).map(groupViewToRow), [], limit)
  return { ...page, ready: true }
}

export interface GroupSummary extends LogSummary { by_status: Record<GroupStatus, number> }

export async function groupSummary(db: Db, f: LogFilters, s: LogScope, feat: ChannelFeatures): Promise<GroupSummary> {
  const by = Object.fromEntries(GROUP_STATUSES.map(st => [st, 0])) as Record<GroupStatus, number>
  if (!s.accountWide || missingViews.groups || allowedTargets(feat) === false) return { ...emptySummary(), by_status: by }
  try {
    const counts = await Promise.all(GROUP_STATUSES.map(st => {
      if (f.statuses && !f.statuses.includes(st)) return Promise.resolve(0)
      return groupFilters(db.from('message_log_groups').select('id', { count: 'exact', head: true }), f, s, feat, { status: false }).eq('status', st).then(count)
    }))
    GROUP_STATUSES.forEach((st, i) => { by[st] = counts[i] })
  } catch (e) {
    viewError('groups', e)
    return { ...emptySummary(), by_status: by }
  }
  const success = by.sent + by.delivered + by.read, pending = by.pending, failed = by.failed
  return { total: success + pending + failed, success, pending, failed, rejected: 0, success_rate: successRate({ success, pending, failed }), by_status: by }
}

// ── Filter options ──────────────────────────────────────────────────────────
export interface ChannelOptions {
  campaigns: { id: string; name: string }[]
  groups: { id: string; name: string; instance_id: string }[]
  channels: { id: string; name: string; instance_id: string }[]
}

export async function channelOptions(db: Db, s: LogScope, feat: ChannelFeatures): Promise<ChannelOptions> {
  const out: ChannelOptions = { campaigns: [], groups: [], channels: [] }
  const inst = (q: Q) => (s.instances ? q.in('instance_id', s.instances.length ? s.instances : [NONE]) : q)
  const [c, g, n] = await Promise.all([
    feat.email ? db.from('email_mkt_campaigns').select('id, name').eq('user_id', s.ownerId).neq('status', 'draft').order('created_at', { ascending: false }).limit(200) : null,
    feat.groups && s.accountWide ? inst(db.from('wa_groups').select('id, subject, jid, instance_id').eq('user_id', s.ownerId)).order('last_message_at', { ascending: false, nullsFirst: false }).limit(300) : null,
    feat.channels && s.accountWide ? inst(db.from('wa_newsletters').select('id, name, jid, instance_id').eq('user_id', s.ownerId)).order('created_at', { ascending: true }).limit(100) : null,
  ])
  // A table that is not there yet (feature never migrated) just gives no options.
  if (c && !c.error) out.campaigns = ((c.data || []) as { id: string; name: string | null }[]).map(r => ({ id: r.id, name: r.name || r.id.slice(0, 8) }))
  if (g && !g.error) out.groups = ((g.data || []) as { id: string; subject: string | null; jid: string; instance_id: string }[]).map(r => ({ id: r.id, name: r.subject || r.jid, instance_id: r.instance_id }))
  if (n && !n.error) out.channels = ((n.data || []) as { id: string; name: string | null; jid: string; instance_id: string }[]).map(r => ({ id: r.id, name: r.name || r.jid, instance_id: r.instance_id }))
  return out
}

// ── Detail ──────────────────────────────────────────────────────────────────
export const CHANNEL_DETAIL_KINDS = ['email_recipient', 'email_single', 'email_campaign', 'group_message', 'channel_post'] as const
export const isChannelDetailKind = (k: string) => (CHANNEL_DETAIL_KINDS as readonly string[]).includes(k)

/** One Email / Groups row with its native record (and events / job). null = not found or out of scope. */
export async function channelDetail(db: Db, s: LogScope, kind: string, id: string): Promise<Record<string, unknown> | null> {
  if (!UUID.test(id) || !isChannelDetailKind(kind)) return null
  if (kind.startsWith('email_')) {
    const { data: v, error } = await db.from('message_log_email').select(EMAIL_COLS).eq('id', id).eq('kind', kind).eq('user_id', s.ownerId).maybeSingle()
    if (error) { viewError('email', error); return null }
    if (!v) return null
    if (s.contacts && (!v.contact_id || !s.contacts.includes(v.contact_id as string))) return null
    const row = emailViewToRow(v as unknown as EmailViewRow)
    if (kind === 'email_campaign') {
      const { data } = await db.from('email_mkt_campaigns').select('id, name, subject, status, audience, scheduled_at, started_at, completed_at, last_error, created_at').eq('id', id).eq('user_id', s.ownerId).maybeSingle()
      return { row, record: data || {}, events: [] }
    }
    const table = kind === 'email_recipient' ? 'email_mkt_recipients' : 'email_mkt_single_sends'
    const [rec, ev] = await Promise.all([
      db.from(table).select('*').eq('id', id).eq('user_id', s.ownerId).maybeSingle(),
      db.from('email_mkt_events').select('id, type, provider, url, detail, created_at').eq('user_id', s.ownerId)
        .eq(kind === 'email_recipient' ? 'recipient_id' : 'single_send_id', id).order('created_at', { ascending: true }).limit(50),
    ])
    const record = { ...((rec.data || {}) as Record<string, unknown>) }
    delete record.link_urls
    return { row, record, events: ev.error ? [] : ev.data || [] }
  }
  if (!s.accountWide) return null
  const { data: v, error } = await db.from('message_log_groups').select(GROUP_COLS).eq('id', id).eq('kind', kind).eq('user_id', s.ownerId).maybeSingle()
  if (error) { viewError('groups', error); return null }
  if (!v) return null
  if (s.instances && !s.instances.includes(v.instance_id as string)) return null
  const row = groupViewToRow(v as unknown as GroupViewRow)
  const table = kind === 'group_message' ? 'wa_group_messages' : 'wa_newsletter_posts'
  const [rec, job] = await Promise.all([
    db.from(table).select('*').eq('id', id).eq('user_id', s.ownerId).maybeSingle(),
    row.send_id ? db.from('wa_group_sends').select('id, status, total, sent_count, failed_count, error, created_at, finished_at').eq('id', row.send_id).eq('user_id', s.ownerId).maybeSingle() : Promise.resolve({ data: null }),
  ])
  return { row, record: rec.data || {}, job: (job as { data: unknown }).data || null }
}
