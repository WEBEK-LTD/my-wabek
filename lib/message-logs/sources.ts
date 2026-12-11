// Message logs — where a sent message came from (pure, no imports; shared by
// the API, the dashboard, the mobile app's copy and unit tests).
//
// messages.meta.source holds the raw value the sender wrote. Older rows (and a
// few senders before this change) wrote feature-specific values, provider-
// dependent values, or nothing at all. `classifySource()` folds all of them
// into one of LOG_SOURCES:
//
//   api            public API / gateway / API webhooks trigger
//   untagged       no source stored (older dashboard inbox and campaign rows):
//                  shown under System, see the page hint
//   everything else is "System": what WABEK sent on the account's behalf.

export const LOG_SOURCES = [
  'api', 'campaign', 'auto_campaign', 'automation', 'sequence', 'journey', 'chatbot', 'ai',
  'inbox', 'notification', 'flow', 'group', 'commerce', 'appointments', 'other', 'untagged',
] as const
export type LogSource = (typeof LOG_SOURCES)[number]
export const SYSTEM_SOURCES = LOG_SOURCES.filter(s => s !== 'api') as Exclude<LogSource, 'api'>[]
export type LogTab = 'api' | 'system'

/** Raw meta.source values that map straight to a log source. */
export const RAW_SOURCES: Record<Exclude<LogSource, 'untagged' | 'other'>, readonly string[]> = {
  api: ['api', 'wa_flow_api'],
  campaign: ['campaign'],
  auto_campaign: ['auto_campaign'],
  // 'automation' rows are refined by journey_id / sequence_id / growth (below).
  automation: ['automation'],
  sequence: ['sequence', 'crm_sequence'],
  journey: ['journey'],
  chatbot: ['chatbot'],
  ai: ['ai_assistant', 'ai'],
  inbox: ['inbox', 'live_chat', 'support_reply', 'channel_echo'],
  notification: ['notification', 'opt_out_confirmation', 'otp'],
  flow: ['flow', 'wa_flow_dashboard', 'wa_flow'],
  group: ['group', 'wa_group'],
  commerce: ['commerce', 'cod_confirmation', 'receipt_reader'],
  appointments: ['appointments'],
}

const BY_RAW: Record<string, LogSource> = Object.fromEntries(
  Object.entries(RAW_SOURCES).flatMap(([k, raws]) => raws.map(r => [r, k as LogSource])),
)
const KNOWN_RAW = Object.keys(BY_RAW)

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().toLowerCase() : null)
const has = (meta: Record<string, unknown>, k: string) => meta[k] !== undefined && meta[k] !== null && meta[k] !== ''

/**
 * The log source of a messages row (or a send-failure row, whose `source` is
 * already a log source). Missing source + campaign_id → campaign; missing
 * source otherwise → untagged.
 */
export function classifySource(meta: Record<string, unknown> | null | undefined, campaignId?: string | null): LogSource {
  const m = meta && typeof meta === 'object' ? meta : {}
  const raw = str(m.source)
  if (!raw) return campaignId ? 'campaign' : 'untagged'
  if (raw === 'automation') {
    if (has(m, 'journey_id')) return 'journey'
    if (has(m, 'sequence_id')) return 'sequence'
    if (has(m, 'growth')) return 'auto_campaign'
    return 'automation'
  }
  if (BY_RAW[raw]) return BY_RAW[raw]
  if (raw.startsWith('wa_flow')) return 'flow'
  return (LOG_SOURCES as readonly string[]).includes(raw) ? (raw as LogSource) : 'other'
}

export const tabOf = (s: LogSource): LogTab => (s === 'api' ? 'api' : 'system')

const list = (vals: readonly string[]) => `(${vals.map(v => `"${v}"`).join(',')})`
const SRC = 'meta->>source'

/**
 * PostgREST `or=(…)` body selecting messages rows of a tab / source.
 * Used as `query.or(filter)`; null = no filter.
 */
export function messageSourceFilter(tab: LogTab, source?: LogSource | null): string | null {
  if (tab === 'api') return `${SRC}.in.${list(RAW_SOURCES.api)}`
  if (!source) return `${SRC}.is.null,${SRC}.not.in.${list(RAW_SOURCES.api)}`
  switch (source) {
    case 'untagged': return `and(${SRC}.is.null,campaign_id.is.null)`
    case 'campaign': return `${SRC}.in.${list(RAW_SOURCES.campaign)},and(${SRC}.is.null,campaign_id.not.is.null)`
    case 'automation': return `and(${SRC}.eq.automation,meta->>journey_id.is.null,meta->>sequence_id.is.null,meta->>growth.is.null)`
    case 'journey': return `${SRC}.in.${list(RAW_SOURCES.journey)},and(${SRC}.eq.automation,meta->>journey_id.not.is.null)`
    case 'sequence': return `${SRC}.in.${list(RAW_SOURCES.sequence)},and(${SRC}.eq.automation,meta->>journey_id.is.null,meta->>sequence_id.not.is.null)`
    case 'auto_campaign': return `${SRC}.in.${list(RAW_SOURCES.auto_campaign)},and(${SRC}.eq.automation,meta->>journey_id.is.null,meta->>sequence_id.is.null,meta->>growth.not.is.null)`
    case 'flow': return `${SRC}.in.${list(RAW_SOURCES.flow)},${SRC}.like.wa_flow*`
    case 'other': return `and(${SRC}.not.is.null,${SRC}.not.in.${list([...KNOWN_RAW, ...LOG_SOURCES])},${SRC}.not.like.wa_flow*)`
    default: return `${SRC}.in.${list(RAW_SOURCES[source])}`
  }
}

/** Source column values of message_send_failures for a tab / source (rows store log sources). */
export function failureSources(tab: LogTab, source?: LogSource | null): string[] | null {
  if (tab === 'api') return ['api']
  if (source) return [source]
  return null // every non-api row: caller adds .neq('source', 'api')
}

export const isLogSource = (v: unknown): v is LogSource => typeof v === 'string' && (LOG_SOURCES as readonly string[]).includes(v)

// ── Status buckets ───────────────────────────────────────────────────────────
export const STATUS_BUCKETS = ['success', 'pending', 'failed'] as const
export type StatusBucket = (typeof STATUS_BUCKETS)[number]
export const BUCKET_STATUSES: Record<StatusBucket, readonly string[]> = {
  success: ['delivered', 'read', 'played'],
  pending: ['sent', 'pending', 'queued', 'sending', 'accepted'],
  failed: ['failed', 'error', 'undelivered', 'rejected'],
}
export function statusBucket(status: string | null | undefined): StatusBucket {
  const s = String(status || '').toLowerCase()
  for (const b of STATUS_BUCKETS) if (BUCKET_STATUSES[b].includes(s)) return b
  return 'pending'
}
export const isStatusBucket = (v: unknown): v is StatusBucket => typeof v === 'string' && (STATUS_BUCKETS as readonly string[]).includes(v)

/** Success rate in percent (0–100, one decimal) of delivered+read over everything sent; null when nothing was sent. */
export function successRate(c: { success: number; pending: number; failed: number }): number | null {
  const total = c.success + c.pending + c.failed
  if (!total) return null
  return Math.round((c.success / total) * 1000) / 10
}

/** Short preview of a message body (no newlines). */
export function preview(text: unknown, max = 90): string {
  const s = typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : ''
  return s.length > max ? `${s.slice(0, max - 1)}…` : s
}

/** Phone digits for search ("+966 50-123" → "96650123"); null when too short to search. */
export function searchDigits(q: unknown): string | null {
  const d = String(q ?? '').replace(/\D/g, '')
  return d.length >= 3 && d.length <= 15 ? d : null
}

/** Verification codes never land in the log: "Your code is 123456" → "Your code is ••••". */
export function maskCodes(text: string): string {
  return /code|otp|verif|pin|رمز|كود|تحقق|doğrulama|kod/i.test(text) ? text.replace(/\b\d{4,8}\b/g, '••••') : text
}
