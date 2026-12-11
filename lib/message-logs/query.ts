// Message logs — query-string filters and keyset paging (pure; shared by the
// API routes and unit tests).
import { isLogSource, isStatusBucket, searchDigits, type LogSource, type StatusBucket, type LogTab } from './sources'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DAY = 86400_000
export const MAX_RANGE_DAYS = 92

// ── Filters ──────────────────────────────────────────────────────────────────
export type LogsTab = LogTab | 'webhooks'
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
  cursor: { at: string; id: string } | null
}

const one = (v: unknown) => (Array.isArray(v) ? v[0] : v)
const strQ = (v: unknown) => { const s = one(v); return typeof s === 'string' && s.trim() ? s.trim() : null }

export const CHANNELS = ['whatsapp', 'sms', 'email', 'messenger', 'instagram', 'telegram'] as const

/** Parses query-string filters (defaults: last 7 days, API tab). Exported for tests. */
export function parseFilters(q: Record<string, unknown>, now = Date.now()): LogFilters {
  const tabRaw = strQ(q.tab)
  const tab: LogsTab = tabRaw === 'system' || tabRaw === 'webhooks' ? tabRaw : 'api'
  const toMs = (s: string | null, endOfDay: boolean) => {
    if (!s) return null
    const d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? Date.parse(`${s}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}Z`) : Date.parse(s)
    return Number.isFinite(d) ? d : null
  }
  let to = toMs(strQ(q.to), true) ?? now
  let from = toMs(strQ(q.from), false) ?? to - 7 * DAY
  if (to > now + DAY) to = now + DAY
  if (from > to) from = to - DAY
  if (to - from > MAX_RANGE_DAYS * DAY) from = to - MAX_RANGE_DAYS * DAY
  const status = strQ(q.status)
  const channel = strQ(q.channel)
  const source = strQ(q.source)
  const cursorRaw = strQ(q.cursor)
  let cursor: LogFilters['cursor'] = null
  if (cursorRaw) {
    const [at, id] = cursorRaw.split('|')
    if (at && id && Number.isFinite(Date.parse(at)) && UUID.test(id)) cursor = { at: new Date(Date.parse(at)).toISOString(), id }
  }
  const inst = strQ(q.instance_id)
  const key = strQ(q.api_key_id)
  return {
    tab,
    from: new Date(from).toISOString(),
    to: new Date(to).toISOString(),
    status: isStatusBucket(status) ? status : null,
    channel: channel && (CHANNELS as readonly string[]).includes(channel) ? channel : null,
    instanceId: inst && UUID.test(inst) ? inst : null,
    source: tab === 'system' && isLogSource(source) && source !== 'api' ? source : null,
    apiKeyId: tab === 'api' && key && UUID.test(key) ? key : null,
    q: searchDigits(strQ(q.q)),
    cursor,
  }
}

// ── Paging ──────────────────────────────────────────────────────────────────
const byNewest = (a: { created_at: string; id: string }, b: { created_at: string; id: string }) => {
  const ta = Date.parse(a.created_at), tb = Date.parse(b.created_at)
  if (ta !== tb) return tb - ta
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0
}

/** Merges two newest-first lists and returns one page plus the next cursor. Exported for tests. */
export function mergePage<T extends { created_at: string; id: string }>(a: T[], b: T[], limit: number): { rows: T[]; next: string | null } {
  const all = [...a, ...b].sort(byNewest)
  const rows = all.slice(0, limit)
  const more = all.length > limit
  const last = rows[rows.length - 1]
  return { rows, next: more && last ? `${new Date(Date.parse(last.created_at)).toISOString()}|${last.id}` : null }
}

