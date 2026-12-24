// Message logs — query-string filters and keyset paging (pure; shared by the
// API routes and unit tests).
import { isLogSource, isStatusBucket, searchDigits, type LogSource, type StatusBucket, type LogTab } from './sources'
import { addDays, isDay, startOfDayUtc } from '../reports/core/dates'
import { channelStatuses, emailCampaignFilter, searchText, type EmailOrigin, type TargetType } from './channels'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
// As the database writes it (microseconds); quoted into a filter, so nothing else may pass.
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/
const DAY = 86400_000
export const MAX_RANGE_DAYS = 92

// ── Filters ──────────────────────────────────────────────────────────────────
export type LogsTab = LogTab | 'webhooks' | 'email' | 'groups'
export const LOGS_TABS: readonly LogsTab[] = ['api', 'system', 'webhooks', 'email', 'groups']
export const isChannelTab = (t: LogsTab): t is 'email' | 'groups' => t === 'email' || t === 'groups'
export interface LogFilters {
  tab: LogsTab
  from: string
  to: string
  status: StatusBucket | null
  channel: string | null
  instanceId: string | null
  source: LogSource | null
  apiKeyId: string | null
  q: string | null
  /** created_at (unchanged, with microseconds) and id of the last row of the page before. */
  cursor: { at: string; id: string } | null
  // Email / Groups & Channels tabs only (null elsewhere):
  /** View statuses selected by ?status= (a bucket or one exact status). */
  statuses: string[] | null
  /** Email: ?campaign=<uuid> */
  campaignId: string | null
  /** Email: ?campaign=api|journey|other (single sends of that origin) */
  origin: Exclude<EmailOrigin, 'campaign'> | null
  /** Groups: ?target_type=group|channel, ?target_id=<uuid> */
  targetType: TargetType | null
  targetId: string | null
  /** Free text (?q=): email / subject, or group / Channel name / content. */
  text: string | null
}

const one = (v: unknown) => (Array.isArray(v) ? v[0] : v)
const strQ = (v: unknown) => { const s = one(v); return typeof s === 'string' && s.trim() ? s.trim() : null }

export const CHANNELS = ['whatsapp', 'sms', 'email', 'messenger', 'instagram', 'telegram'] as const

/**
 * Parses query-string filters (defaults: last 7 days, API tab). A day
 * (YYYY-MM-DD) is one of the time zone `tz`; a full timestamp is that moment.
 * Exported for tests.
 */
export function parseFilters(q: Record<string, unknown>, now = Date.now(), tz = 'UTC'): LogFilters {
  const tabRaw = strQ(q.tab)
  const tab: LogsTab = tabRaw && (LOGS_TABS as readonly string[]).includes(tabRaw) ? (tabRaw as LogsTab) : 'api'
  const channelTab = isChannelTab(tab)
  const toMs = (s: string | null, endOfDay: boolean) => {
    if (!s) return null
    const d = isDay(s) ? Date.parse(startOfDayUtc(endOfDay ? addDays(s, 1) : s, tz)) - (endOfDay ? 1 : 0) : Date.parse(s)
    return Number.isFinite(d) ? d : null
  }
  let to = toMs(strQ(q.to), true) ?? now
  let from = toMs(strQ(q.from), false) ?? to - 7 * DAY
  if (to > now + DAY) to = now + DAY
  if (from > to) from = to - DAY
  // Two hours more: a period in which the clocks changed.
  if (to - from > MAX_RANGE_DAYS * DAY + 7200_000) from = to - MAX_RANGE_DAYS * DAY
  const status = strQ(q.status)
  const channel = strQ(q.channel)
  const source = strQ(q.source)
  const inst = strQ(q.instance_id)
  const key = strQ(q.api_key_id)
  const camp = tab === 'email' ? emailCampaignFilter(strQ(q.campaign)) : null
  const tType = strQ(q.target_type)
  const tId = strQ(q.target_id)
  return {
    tab,
    from: new Date(from).toISOString(),
    to: new Date(to).toISOString(),
    status: isStatusBucket(status) ? status : null,
    channel: !channelTab && channel && (CHANNELS as readonly string[]).includes(channel) ? channel : null,
    instanceId: tab !== 'email' && inst && UUID.test(inst) ? inst : null,
    source: tab === 'system' && isLogSource(source) && source !== 'api' ? source : null,
    apiKeyId: tab === 'api' && key && UUID.test(key) ? key : null,
    q: channelTab ? null : searchDigits(strQ(q.q)),
    cursor: parseCursor(strQ(q.cursor)),
    statuses: channelTab ? channelStatuses(tab, status) : null,
    campaignId: camp && 'campaignId' in camp ? camp.campaignId : null,
    origin: camp && 'origin' in camp ? camp.origin : null,
    targetType: tab === 'groups' && (tType === 'group' || tType === 'channel') ? tType : null,
    targetId: tab === 'groups' && tId && UUID.test(tId) ? tId : null,
    text: channelTab ? searchText(strQ(q.q)) : null,
  }
}

// ── Paging ──────────────────────────────────────────────────────────────────
/** Reads the `next` of a page. */
export function parseCursor(raw: string | null): LogFilters['cursor'] {
  const [at, id] = (raw || '').split('|')
  return TIMESTAMP.test(at) && Number.isFinite(Date.parse(at)) && UUID.test(id || '') ? { at, id } : null
}

/** The rows after the cursor, for a query ordered by created_at and id, newest first. */
export function applyCursor<Q>(q: Q, c: LogFilters['cursor']): Q {
  if (!c) return q
  return (q as unknown as { or: (f: string) => Q }).or(`created_at.lt."${c.at}",and(created_at.eq."${c.at}",id.lt.${c.id})`)
}

/** Microseconds past the millisecond: a Date does not keep them. */
const micros = (at: string) => Number((/\.\d{3}(\d{1,3})/.exec(at)?.[1] || '').padEnd(3, '0'))
const byNewest = (a: { created_at: string; id: string }, b: { created_at: string; id: string }) =>
  Date.parse(b.created_at) - Date.parse(a.created_at) || micros(b.created_at) - micros(a.created_at) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)

/** Merges two newest-first lists and returns one page plus the next cursor. Exported for tests. */
export function mergePage<T extends { created_at: string; id: string }>(a: T[], b: T[], limit: number): { rows: T[]; next: string | null } {
  const all = [...a, ...b].sort(byNewest)
  const rows = all.slice(0, limit)
  const more = all.length > limit
  const last = rows[rows.length - 1]
  // Z instead of +00:00: a "+" that a client does not encode arrives as a space.
  return { rows, next: more && last ? `${last.created_at.replace('+00:00', 'Z')}|${last.id}` : null }
}
