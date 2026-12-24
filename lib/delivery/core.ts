// Own delivery (roadmap #63) — pure rules: job statuses, proof of delivery,
// OTP / link tokens, route order, ETA, courier auto-assignment by zone, cash
// reconciliation, navigation / call / WhatsApp links, signature rendering.
// No database access here (see ./server.ts); covered by tests/delivery.
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'crypto'

export const JOB_STATUSES = ['unassigned', 'assigned', 'picked_up', 'on_the_way', 'delivered', 'failed', 'cancelled'] as const
export type JobStatus = (typeof JOB_STATUSES)[number]

/** Statuses that still need the courier (the route list). */
export const ACTIVE_STATUSES: JobStatus[] = ['assigned', 'picked_up', 'on_the_way']
/** Statuses that block a second delivery of the same order (unique index in 260). */
export const OPEN_STATUSES: JobStatus[] = ['unassigned', 'assigned', 'picked_up', 'on_the_way', 'delivered']
export const FINAL_STATUSES: JobStatus[] = ['delivered', 'failed', 'cancelled']
/**
 * Jobs that stop when their order is cancelled (crm/gaps): anything not yet
 * delivered or cancelled. A failed job is still open (it can be retried).
 */
export const CANCEL_ON_ORDER_CANCEL: JobStatus[] = ['unassigned', 'assigned', 'picked_up', 'on_the_way', 'failed']
export const cancelsWithOrder = (status: unknown) => (CANCEL_ON_ORDER_CANCEL as readonly string[]).includes(String(status))
/** The courier is told only when the stop was on their route (assigned and not just failed). */
export const courierShouldHear = (j: { status?: unknown; courier_id?: unknown }) => !!j.courier_id && ['assigned', 'picked_up', 'on_the_way'].includes(String(j.status))

export const TRANSITIONS: Record<JobStatus, JobStatus[]> = {
  unassigned: ['assigned', 'cancelled'],
  assigned: ['picked_up', 'on_the_way', 'failed', 'cancelled', 'unassigned'],
  picked_up: ['on_the_way', 'delivered', 'failed', 'cancelled'],
  on_the_way: ['delivered', 'failed', 'cancelled'],
  // A failed delivery can be tried again (same job, new day / courier).
  failed: ['assigned', 'unassigned', 'cancelled'],
  delivered: [],
  cancelled: [],
}
export const canMove = (from: JobStatus, to: JobStatus) => from !== to && (TRANSITIONS[from] || []).includes(to)

/** What a courier may set (staff may also cancel / unassign / retry). */
export const COURIER_STATUSES: JobStatus[] = ['picked_up', 'on_the_way', 'delivered', 'failed']

/** Timestamp column stamped when a job enters a status. */
export const STATUS_TS: Partial<Record<JobStatus, string>> = {
  assigned: 'assigned_at', picked_up: 'picked_up_at', on_the_way: 'on_the_way_at', delivered: 'delivered_at', failed: 'failed_at', cancelled: 'cancelled_at',
}

export const FAILURE_REASONS = ['no_answer', 'not_home', 'wrong_address', 'refused', 'rescheduled', 'no_cash', 'damaged', 'other'] as const
export type FailureReason = (typeof FAILURE_REASONS)[number]
export const isFailureReason = (v: unknown): v is FailureReason => (FAILURE_REASONS as readonly string[]).includes(String(v))

export const isJobStatus = (v: unknown): v is JobStatus => (JOB_STATUSES as readonly string[]).includes(String(v))

// ── Proof of delivery ───────────────────────────────────────────────────────

export interface ProofRules { require_photo: boolean; require_signature: boolean; require_otp: boolean }
export interface ProofState { photo_path?: string | null; signature_svg?: string | null; otp_verified_at?: string | null; cod_amount?: number | string | null; cash_collected?: number | string | null }
export type MissingProof = 'photo' | 'signature' | 'otp' | 'cash'

/** What is still missing before a job can be marked delivered. */
export function missingProof(rules: ProofRules, s: ProofState): MissingProof[] {
  const out: MissingProof[] = []
  if (rules.require_photo && !s.photo_path) out.push('photo')
  if (rules.require_signature && !s.signature_svg) out.push('signature')
  if (rules.require_otp && !s.otp_verified_at) out.push('otp')
  if (num(s.cod_amount) > 0 && (s.cash_collected === null || s.cash_collected === undefined || s.cash_collected === '')) out.push('cash')
  return out
}

// ── Secrets ─────────────────────────────────────────────────────────────────

export const sha256 = (s: string) => createHash('sha256').update(String(s)).digest('hex')

/** Courier link token: 32 random bytes, URL-safe. Only its hash is stored. */
export const newLinkToken = () => randomBytes(32).toString('base64url')
export const LINK_TOKEN_RE = /^[A-Za-z0-9_-]{40,64}$/

/** Customer tracking token (stored as is; read-only status page). */
export const TRACK_TOKEN_RE = /^[a-f0-9]{32}$/

export const OTP_LENGTH = 4
export const OTP_MAX_ATTEMPTS = 5
export const OTP_TTL_MS = 24 * 3600_000

export const newOtp = (len = OTP_LENGTH) => String(randomInt(0, 10 ** len)).padStart(len, '0')
/** OTPs are hashed with the job id so equal codes on two jobs differ. */
export const otpHash = (jobId: string, code: string) => sha256(`${jobId}:${String(code).trim()}`)

export type OtpCheck = 'ok' | 'wrong' | 'locked' | 'expired' | 'not_sent'
export function checkOtp(job: { id: string; otp_hash?: string | null; otp_sent_at?: string | null; otp_attempts?: number | null }, code: string, now = Date.now()): OtpCheck {
  if (!job.otp_hash || !job.otp_sent_at) return 'not_sent'
  if ((job.otp_attempts || 0) >= OTP_MAX_ATTEMPTS) return 'locked'
  if (now - new Date(job.otp_sent_at).getTime() > OTP_TTL_MS) return 'expired'
  const clean = String(code || '').replace(/\D/g, '')
  if (!clean) return 'wrong'
  const a = Buffer.from(otpHash(job.id, clean))
  const b = Buffer.from(job.otp_hash)
  return a.length === b.length && timingSafeEqual(a, b) ? 'ok' : 'wrong'
}

// ── Money ───────────────────────────────────────────────────────────────────

export function num(v: unknown, d = 0): number {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? ''))
  return Number.isFinite(n) ? n : d
}
export const round3 = (n: number) => Math.round(n * 1000) / 1000 + 0 // + 0: no -0

/** Cash to collect for a commerce order: what is still unpaid. */
export function codForCommerce(o: { total?: unknown; amount_paid?: unknown; payment_status?: string | null }): number {
  if (o.payment_status === 'paid' || o.payment_status === 'refunded') return 0
  return Math.max(0, round3(num(o.total) - num(o.amount_paid)))
}
/** Cash to collect for a COD order (crm_orders). */
export function codForCodOrder(o: { total?: unknown; payment_status?: string | null }): number {
  return o.payment_status === 'unpaid' ? Math.max(0, round3(num(o.total))) : 0
}

export interface CashJob { status: string; cod_amount?: unknown; cash_collected?: unknown; settlement_id?: string | null; currency?: string | null }
export interface CashSummary { jobs: number; delivered: number; failed: number; due: number; collected: number; short: number; unsettled: number; currency: string | null }

/**
 * End-of-day cash for one courier: due = COD of delivered jobs, collected =
 * what the courier entered, unsettled = collected and not yet handed over.
 * Money is counted in one currency, `currency` or else the first one; the other
 * currencies of the day are in cashByCurrency().
 */
export function cashSummary(jobs: CashJob[], currency?: string): CashSummary {
  const first = currency || jobs.find(j => j.status === 'delivered' && (num(j.cod_amount) > 0 || num(j.cash_collected) > 0) && j.currency)?.currency || jobs.find(j => j.currency)?.currency || null
  const s: CashSummary = { jobs: jobs.length, delivered: 0, failed: 0, due: 0, collected: 0, short: 0, unsettled: 0, currency: first }
  for (const j of jobs) {
    if (j.status === 'failed') s.failed++
    if (j.status !== 'delivered') continue
    s.delivered++
    if ((j.currency || first) !== first) continue
    s.due += num(j.cod_amount)
    const c = num(j.cash_collected)
    s.collected += c
    if (!j.settlement_id) s.unsettled += c
  }
  s.due = round3(s.due); s.collected = round3(s.collected); s.unsettled = round3(s.unsettled)
  s.short = round3(Math.max(0, s.due - s.collected))
  return s
}

/** The same per currency: amounts of two currencies are never added up. Only currencies with money in them. */
export function cashByCurrency(jobs: CashJob[]): CashSummary[] {
  const main = cashSummary(jobs).currency
  const all = [...new Set([main, ...jobs.map(j => j.currency)])].filter((c): c is string => !!c)
  return all.map(c => cashSummary(jobs, c)).filter(s => s.due > 0 || s.collected > 0)
}

/** Settlement difference: received − expected (negative = courier handed over less). */
export const settlementDifference = (expected: number, received: number) => round3(num(received) - num(expected))

// ── Routes, ETA, assignment ─────────────────────────────────────────────────

export interface LatLng { lat: number; lng: number }
export const isLatLng = (lat: unknown, lng: unknown): boolean =>
  typeof lat === 'number' && typeof lng === 'number' && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0)

export function distanceKm(a: LatLng, b: LatLng): number {
  const r = (d: number) => (d * Math.PI) / 180
  const dLat = r(b.lat - a.lat)
  const dLng = r(b.lng - a.lng)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLng / 2) ** 2
  return 2 * 6371.0088 * Math.asin(Math.min(1, Math.sqrt(h)))
}

/**
 * Suggested stop order: nearest neighbour from `start` (the store or the
 * courier), roads ≈ 1.3 × straight line. Stops without coordinates keep their
 * relative order at the end.
 */
export function orderStops<T extends { id: string; lat?: number | null; lng?: number | null }>(stops: T[], start?: LatLng | null): T[] {
  const located = stops.filter(s => isLatLng(s.lat, s.lng))
  const rest = stops.filter(s => !isLatLng(s.lat, s.lng))
  const out: T[] = []
  let cur: LatLng | null = start && isLatLng(start.lat, start.lng) ? start : null
  const left = [...located]
  while (left.length) {
    let best = 0
    if (cur) {
      let bestD = Infinity
      left.forEach((s, i) => { const d = distanceKm(cur!, { lat: s.lat!, lng: s.lng! }); if (d < bestD) { bestD = d; best = i } })
    }
    const [next] = left.splice(best, 1)
    out.push(next)
    cur = { lat: next.lat!, lng: next.lng! }
  }
  return [...out, ...rest]
}

export const ROAD_FACTOR = 1.3

/**
 * Minutes until the courier reaches this stop. With both positions known:
 * road distance at `speedKmh` + `perStop` minutes for each stop before it.
 * Otherwise `perStop` × (stops before + 1).
 */
export function etaMinutes(p: { from?: LatLng | null; to?: LatLng | null; stopsBefore: number; perStop: number; speedKmh: number }): number {
  const before = Math.max(0, Math.floor(p.stopsBefore)) * p.perStop
  if (p.from && p.to && isLatLng(p.from.lat, p.from.lng) && isLatLng(p.to.lat, p.to.lng)) {
    const km = distanceKm(p.from, p.to) * ROAD_FACTOR
    return Math.max(3, Math.round(before + (km / Math.max(5, p.speedKmh)) * 60))
  }
  return Math.max(5, Math.round(before + p.perStop))
}

export interface CourierLike { id: string; name: string; is_active: boolean; zone_ids?: string[] | null }

/**
 * Courier for a job in `zoneId`: active couriers serving that zone, fewest open
 * jobs today first, then name. Null when nobody covers the zone.
 */
export function pickCourier(couriers: CourierLike[], zoneId: string | null | undefined, load: Record<string, number>): CourierLike | null {
  if (!zoneId) return null
  const fit = couriers.filter(c => c.is_active && (c.zone_ids || []).includes(zoneId))
  fit.sort((a, b) => (load[a.id] || 0) - (load[b.id] || 0) || a.name.localeCompare(b.name))
  return fit[0] || null
}

// ── Dates ───────────────────────────────────────────────────────────────────

export function validTz(tz: unknown): string {
  try { if (typeof tz === 'string' && tz) { new Intl.DateTimeFormat('en', { timeZone: tz }); return tz } } catch { /* fall through */ }
  return 'UTC'
}
/** YYYY-MM-DD of `at` in `tz`. */
export function dayKey(at: number | Date = Date.now(), tz = 'UTC'): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: validTz(tz), year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(at))
}
export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
export const isDateKey = (s: unknown): s is string => typeof s === 'string' && DATE_RE.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z'))

// ── Links ───────────────────────────────────────────────────────────────────

export const digits = (p: unknown) => String(p ?? '').replace(/\D/g, '')
export function cleanPhone(p: unknown): string | null {
  const d = digits(p)
  return d.length >= 7 && d.length <= 15 ? d : null
}

/** Turn-by-turn navigation (no API key): Google Maps directions URL. */
export function navigationUrl(s: { lat?: number | null; lng?: number | null; address_text?: string | null; city?: string | null }): string | null {
  if (isLatLng(s.lat, s.lng)) return `https://www.google.com/maps/dir/?api=1&destination=${s.lat},${s.lng}&travelmode=driving`
  const q = [s.address_text, s.city].filter(Boolean).join(', ').trim()
  return q ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(q.slice(0, 300))}&travelmode=driving` : null
}
export const telUrl = (phone: unknown) => { const d = digits(phone); return d ? `tel:+${d}` : null }
export const whatsappUrl = (phone: unknown, text?: string) => { const d = digits(phone); return d ? `https://wa.me/${d}${text ? `?text=${encodeURIComponent(text)}` : ''}` : null }

// ── Signature ───────────────────────────────────────────────────────────────

export const SIG_W = 600
export const SIG_H = 240
const MAX_POINTS = 4000

/**
 * The customer's signature as SVG, rendered on the server from stroke points
 * (normalised 0…1). Never stores client SVG/HTML. Null when the input is not
 * a plausible signature (too few points).
 */
export function signatureSvg(strokes: unknown): string | null {
  if (!Array.isArray(strokes)) return null
  let total = 0
  const paths: string[] = []
  for (const s of strokes.slice(0, 100)) {
    if (!Array.isArray(s)) continue
    const pts: string[] = []
    for (const p of s) {
      if (total >= MAX_POINTS) break
      const x = Array.isArray(p) ? Number(p[0]) : NaN
      const y = Array.isArray(p) ? Number(p[1]) : NaN
      if (!Number.isFinite(x) || !Number.isFinite(y) || x < -0.05 || x > 1.05 || y < -0.05 || y > 1.05) continue
      pts.push(`${(Math.min(1, Math.max(0, x)) * SIG_W).toFixed(1)} ${(Math.min(1, Math.max(0, y)) * SIG_H).toFixed(1)}`)
      total++
    }
    if (pts.length === 1) pts.push(pts[0])
    if (pts.length) paths.push(`M${pts[0]}${pts.slice(1).map(q => ` L${q}`).join('')}`)
  }
  if (total < 6) return null
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SIG_W} ${SIG_H}" width="${SIG_W}" height="${SIG_H}"><path d="${paths.join(' ')}" fill="none" stroke="#0B1F24" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`
}

/** A courier-facing summary of the day's route. */
export function routeProgress(jobs: { status: string }[]) {
  const total = jobs.filter(j => j.status !== 'cancelled').length
  const done = jobs.filter(j => j.status === 'delivered' || j.status === 'failed').length
  return { total, done, left: Math.max(0, total - done), pct: total ? Math.round((done / total) * 100) : 0 }
}
