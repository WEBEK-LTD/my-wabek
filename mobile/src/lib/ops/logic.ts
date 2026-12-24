// Pure helpers of the ops screens (no React Native imports: unit-tested in tests/mobile-ops).

/** 75 → "1:15", 3725 → "1:02:05". */
export function fmtDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds < 0) return '—'
  const s = Math.round(seconds)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = String(s % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`
}

/** Text key of a system line in a call's transcript (max_duration, cap, cap_reached, disabled, forward_*). */
export const systemLine = (code: string) =>
  /^forward_/.test(code) ? 'call_sys_no_answer' as const : code === 'max_duration' ? 'call_sys_time' as const : /^cap/.test(code) ? 'call_sys_cap' as const : 'call_sys_off' as const

/** Calls that left a callback task (the outcome alone misses calls whose better outcome won). */
export function callbackCalls<C extends { callback_task_id: string | null }>(calls: C[]): C[] {
  return calls.filter(c => !!c.callback_task_id)
}

/** "TIER_1K" → { perDay: 1000 }, "TIER_UNLIMITED" → { unlimited }, anything else → null. */
export function parseTier(tier: string | null | undefined): { perDay: number | null; unlimited: boolean } | null {
  if (!tier) return null
  const t = tier.toUpperCase()
  if (t.includes('UNLIMITED')) return { perDay: null, unlimited: true }
  const m = /TIER_(\d+)(K)?/.exec(t)
  if (!m) return null
  return { perDay: Number(m[1]) * (m[2] ? 1000 : 1), unlimited: false }
}

export type Tone = 'success' | 'warning' | 'danger' | 'neutral'
export function qualityTone(q: string | null | undefined): Tone {
  return q === 'GREEN' ? 'success' : q === 'YELLOW' ? 'warning' : q === 'RED' ? 'danger' : 'neutral'
}
export function severityTone(s: string | null | undefined): Tone {
  return s === 'ok' ? 'success' : s === 'info' ? 'neutral' : s === 'warning' ? 'warning' : s === 'critical' ? 'danger' : 'neutral'
}

/** Whole percent (0–100) or null when nothing to divide by. */
export function pct(part: number | null | undefined, whole: number | null | undefined): number | null {
  if (!whole || whole <= 0 || part === null || part === undefined) return null
  return Math.max(0, Math.min(100, Math.round((part / whole) * 100)))
}

/** Warm-up day progress: day 3 of 14 → 21. */
export function warmupPct(w: { days: number; today: { day: number } } | null | undefined): number {
  if (!w || !w.days) return 0
  return Math.max(0, Math.min(100, Math.round((Math.min(w.today.day, w.days) / w.days) * 100)))
}

/** Setup wizard: share of steps done or skipped, and the next step to do. */
export function setupState<S extends { id: string; done: boolean; skipped: boolean }>(checklist: S[], progress?: { done: number; total: number }) {
  const total = progress?.total ?? checklist.length
  const done = progress?.done ?? checklist.filter(s => s.done || s.skipped).length
  const next = checklist.find(s => !s.done && !s.skipped) || null
  return { done, total, pct: total ? Math.round((done / total) * 100) : 0, next, finished: total > 0 && done >= total }
}

/** Whether the home setup card should show (same rule as the web checklist). */
export function showSetupCard(o: { migrated?: boolean; state: { completed_at: string | null; dismissed_at: string | null }; progress: { done: number; total: number } } | null | undefined): boolean {
  if (!o || o.migrated === false) return false
  return !o.state.dismissed_at && !o.state.completed_at && o.progress.done < o.progress.total
}

// ── Warranty serials (same rules as lib/field-team/core/serials.ts on the server) ──

/** What was typed or scanned → canonical serial, or null. Arabic-Indic / Persian digits are accepted. */
export function normalizeSerial(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const s = raw
    .replace(/[\u0660-\u0669]/g, c => String(c.charCodeAt(0) - 0x660))
    .replace(/[\u06f0-\u06f9]/g, c => String(c.charCodeAt(0) - 0x6f0))
    .toUpperCase()
    .replace(/[\s_\u2013\u2014.]+/g, '-')
    .replace(/[^A-Z0-9-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
  return /^[A-Z0-9-]{6,40}$/.test(s) ? s : null
}

/**
 * A scanned code → serial (+ registration page slug when the QR is a label URL
 * like https://host/warranty/{slug}?s=SERIAL). Plain text is read as a serial.
 */
export function parseWarrantyScan(data: string): { serial: string | null; pageSlug: string | null } {
  const raw = (data || '').trim()
  const m = /^https?:\/\/[^/]+\/warranty\/([a-z0-9-]+)\/?(?:\?(.*))?$/i.exec(raw)
  if (m) {
    const params = (m[2] || '').split('&').map(p => p.split('='))
    const s = params.find(([k]) => k === 's')?.[1]
    let serial: string | null = null
    try { serial = s ? normalizeSerial(decodeURIComponent(s)) : null } catch { serial = null }
    return { serial, pageSlug: m[1].toLowerCase() }
  }
  // Any other link is not a serial (normalising it would glue the URL into one).
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) return { serial: null, pageSlug: null }
  return { serial: normalizeSerial(raw), pageSlug: null }
}

// ── Plans comparison (same cell rules as lib/pricing/compare.ts on the web) ──

export const UNLIMITED_FROM = 1_000_000
export type Cell = { kind: 'yes' } | { kind: 'no' } | { kind: 'unlimited' } | { kind: 'number'; value: number }

/** One cell: `allow_*` is included only when exactly true; `max_*` -1 or ≥1e6 = unlimited, 0/missing = not included. */
export function cellFor(plan: Record<string, unknown>, column: string): Cell {
  const v = plan[column]
  if (column.startsWith('allow_')) return v === true ? { kind: 'yes' } : { kind: 'no' }
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN
  if (!Number.isFinite(n) || n === 0) return { kind: 'no' }
  if (n < 0 || n >= UNLIMITED_FROM) return { kind: 'unlimited' }
  return { kind: 'number', value: n }
}

/** Rows worth showing: columns at least one plan has, and that differ between plans unless `keepSame`. */
export function compareRows(plans: Record<string, unknown>[], columns: string[], keepSame = false): string[] {
  return columns.filter(col => {
    if (!plans.some(p => col in p)) return false
    const cells = plans.map(p => JSON.stringify(cellFor(p, col)))
    if (cells.every(c => c === JSON.stringify({ kind: 'no' }))) return false
    return keepSame || new Set(cells).size > 1
  })
}

/** Audit trail filter → API query (only the filters the server accepts). */
export function auditQuery(f: { q?: string; entity?: string; from?: string; to?: string; page?: number }): Record<string, string> {
  const out: Record<string, string> = { limit: '30', page: String(Math.max(1, f.page || 1)) }
  const q = (f.q || '').trim().slice(0, 80)
  if (q) out.q = q
  if (f.entity && /^[a-z_]{1,40}$/.test(f.entity)) out.entity_type = f.entity
  if (f.from && /^\d{4}-\d{2}-\d{2}$/.test(f.from)) out.from = f.from
  if (f.to && /^\d{4}-\d{2}-\d{2}$/.test(f.to)) out.to = f.to
  return out
}

/** YYYY-MM-DD of `days` ago (local), for "last 7 / 30 days" filters. */
export function daysAgo(days: number, now = new Date()): string {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - days)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Bytes → "1.2 MB". */
export function fmtBytes(n: number | null | undefined): string {
  if (!n || n < 0) return '—'
  const u = ['B', 'KB', 'MB', 'GB']
  let i = 0
  let v = n
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++ }
  return `${v >= 10 || i === 0 ? Math.round(v) : v.toFixed(1)} ${u[i]}`
}

/** Kiosk state from the device row (the API has no status field). */
export function kioskState(d: { is_active: boolean; paired: boolean; online: boolean }): 'off' | 'unpaired' | 'online' | 'offline' {
  if (!d.is_active) return 'off'
  if (!d.paired) return 'unpaired'
  return d.online ? 'online' : 'offline'
}

/** Badge tone of an AI video campaign status. */
export const CAMPAIGN_TONE: Record<'generating' | 'paused' | 'completed' | 'cancelled', 'brand' | 'warning' | 'success' | 'neutral'> = { generating: 'brand', paused: 'warning', completed: 'success', cancelled: 'neutral' }
