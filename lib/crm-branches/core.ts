// Branches & regions (#98) — pure validation and opening-hours helpers.

export const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const
export type Weekday = (typeof WEEKDAYS)[number]
export interface Interval { open: string; close: string }
export type Hours = Partial<Record<Weekday, Interval[]>>
export interface BranchAddress { line?: string; city?: string; region?: string; postal_code?: string; country?: string; map_url?: string }

export interface BranchInput {
  name: string
  code: string | null
  region: string | null
  address: BranchAddress
  hours: Hours
  timezone: string
  phone: string | null
  instance_id: string | null
  is_active: boolean
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

export function isValidTimeZone(tz: string): boolean {
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true } catch { return false }
}

/** Valid, sorted, non-overlapping intervals per day (close after open; max 4 per day). */
export function sanitizeHours(raw: unknown): Hours | null {
  if (!raw || typeof raw !== 'object') return {}
  const out: Hours = {}
  for (const d of WEEKDAYS) {
    const list = (raw as Record<string, unknown>)[d]
    if (list === undefined || list === null) continue
    if (!Array.isArray(list) || list.length > 4) return null
    const iv: Interval[] = []
    for (const x of list) {
      const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>
      const open = String(o.open || ''), close = String(o.close || '')
      if (!TIME_RE.test(open) || !TIME_RE.test(close) || close <= open) return null
      iv.push({ open, close })
    }
    iv.sort((a, b) => a.open.localeCompare(b.open))
    for (let i = 1; i < iv.length; i++) if (iv[i].open < iv[i - 1].close) return null
    out[d] = iv
  }
  return out
}

export type BranchError = 'invalid_name' | 'invalid_code' | 'invalid_hours' | 'invalid_timezone'

export function sanitizeBranch(raw: unknown, partial = false): { ok: true; values: Partial<BranchInput> } | { ok: false; error: BranchError } {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const has = (k: string) => Object.prototype.hasOwnProperty.call(r, k)
  const out: Partial<BranchInput> = {}
  if (!partial || has('name')) {
    const name = str(r.name, 120)
    if (!name) return { ok: false, error: 'invalid_name' }
    out.name = name
  }
  if (has('code')) {
    const c = str(r.code, 20)
    if (c && !/^[A-Za-z0-9_-]{1,20}$/.test(c)) return { ok: false, error: 'invalid_code' }
    out.code = c || null
  }
  if (has('region')) out.region = str(r.region, 80) || null
  if (has('phone')) out.phone = str(r.phone, 40) || null
  if (has('instance_id')) out.instance_id = typeof r.instance_id === 'string' && UUID_RE.test(r.instance_id) ? r.instance_id : null
  if (has('is_active')) out.is_active = r.is_active !== false
  if (has('timezone') || !partial) {
    const tz = str(r.timezone, 64) || 'UTC'
    if (!isValidTimeZone(tz)) return { ok: false, error: 'invalid_timezone' }
    out.timezone = tz
  }
  if (has('hours')) {
    const h = sanitizeHours(r.hours)
    if (!h) return { ok: false, error: 'invalid_hours' }
    out.hours = h
  }
  if (has('address')) {
    const a = (r.address && typeof r.address === 'object' ? r.address : {}) as Record<string, unknown>
    const addr: BranchAddress = {}
    for (const k of ['line', 'city', 'region', 'postal_code', 'country', 'map_url'] as const) { const v = str(a[k], k === 'line' || k === 'map_url' ? 500 : 100); if (v) addr[k] = v }
    if (addr.map_url && !/^https:\/\//i.test(addr.map_url)) delete addr.map_url
    out.address = addr
  }
  return { ok: true, values: out }
}

/** Day + HH:MM of `now` in `tz`. */
export function localDayTime(now: Date, tz: string): { day: Weekday; time: string } {
  let parts: Intl.DateTimeFormatPart[]
  try { parts = new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now) } catch { parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now) }
  const get = (t: string) => parts.find(p => p.type === t)?.value || ''
  const day = get('weekday').slice(0, 3).toLowerCase() as Weekday
  return { day, time: `${get('hour')}:${get('minute')}` }
}

/** Whether the branch is open at `now` (its own time zone). */
export function isOpenAt(hours: Hours, tz: string, now: Date): boolean {
  const { day, time } = localDayTime(now, tz)
  return (hours[day] || []).some(iv => time >= iv.open && time < iv.close)
}

export const ENTITY_TABLES = { contacts: 'contacts', deals: 'crm_deals', orders: 'commerce_orders', cod_orders: 'crm_orders', appointments: 'appointments' } as const
export type BranchEntity = keyof typeof ENTITY_TABLES
export const isBranchEntity = (v: unknown): v is BranchEntity => typeof v === 'string' && Object.prototype.hasOwnProperty.call(ENTITY_TABLES, v)
