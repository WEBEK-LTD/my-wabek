// Google reviews monitoring (roadmap #110) — pure rules, no I/O (unit-tested
// in tests/channels/reviews-core.test.ts).

export const STAR_WORDS = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 } as const

/** Google's StarRating enum ('FIVE') → 5; STAR_RATING_UNSPECIFIED / unknown → null. */
export function starToNumber(v: unknown): number | null {
  if (typeof v === 'number') return Number.isInteger(v) && v >= 1 && v <= 5 ? v : null
  const k = String(v || '').toUpperCase() as keyof typeof STAR_WORDS
  return STAR_WORDS[k] ?? null
}

/** Negative = rated at or below the account's threshold (1–3, default 3). */
export function clampThreshold(v: unknown): 1 | 2 | 3 {
  const n = Math.round(Number(v))
  return (n >= 1 && n <= 3 ? n : 3) as 1 | 2 | 3
}
export const isNegative = (star: number | null | undefined, threshold: number) =>
  typeof star === 'number' && star >= 1 && star <= clampThreshold(threshold)

/** One review as returned by the My Business API v4 (fields we use). */
export interface ApiReview {
  name?: string
  reviewId?: string
  reviewer?: { displayName?: string; profilePhotoUrl?: string; isAnonymous?: boolean }
  starRating?: string
  comment?: string
  createTime?: string
  updateTime?: string
  reviewReply?: { comment?: string; updateTime?: string }
}

export interface ReviewRow {
  review_id: string
  star: number | null
  comment: string | null
  reviewer_name: string | null
  reviewer_photo_url: string | null
  is_anonymous: boolean
  review_created_at: string | null
  review_updated_at: string | null
  reply: string | null
  reply_updated_at: string | null
}

const isoOrNull = (v: unknown) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null)
const clip = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.slice(0, max) : null)

/** API review → stored columns. Reviews without an id are dropped (null). */
export function normalizeReview(r: ApiReview): ReviewRow | null {
  const id = String(r.reviewId || String(r.name || '').split('/').pop() || '').trim()
  if (!id || id.length > 300) return null
  const photo = clip(r.reviewer?.profilePhotoUrl, 1000)
  return {
    review_id: id,
    star: starToNumber(r.starRating),
    comment: clip(r.comment, 8000),
    reviewer_name: clip(r.reviewer?.displayName, 200),
    reviewer_photo_url: photo && /^https:\/\//.test(photo) ? photo : null,
    is_anonymous: !!r.reviewer?.isAnonymous,
    review_created_at: isoOrNull(r.createTime),
    review_updated_at: isoOrNull(r.updateTime) || isoOrNull(r.createTime),
    reply: clip(r.reviewReply?.comment, 4096),
    reply_updated_at: isoOrNull(r.reviewReply?.updateTime),
  }
}

/** Several API pages → one list, newest wins on a duplicate review id. */
export function mergePages(pages: ApiReview[][]): ReviewRow[] {
  const byId = new Map<string, ReviewRow>()
  for (const page of pages) {
    for (const raw of page || []) {
      const r = normalizeReview(raw)
      if (!r) continue
      const prev = byId.get(r.review_id)
      if (!prev || (r.review_updated_at || '') > (prev.review_updated_at || '')) byId.set(r.review_id, r)
    }
  }
  return Array.from(byId.values())
}

/** Whether to fetch the next page: stop once a page reaches reviews updated before `since`. */
export function needMorePages(page: ApiReview[], since: string | null, pagesDone: number, maxPages: number): boolean {
  if (pagesDone >= maxPages || !page.length) return false
  if (!since) return true
  const oldest = page.reduce<string | null>((m, r) => {
    const u = isoOrNull(r.updateTime) || isoOrNull(r.createTime)
    return u && (!m || u < m) ? u : m
  }, null)
  return !oldest || oldest > since
}

export interface KnownReview { review_id: string; review_updated_at: string | null; reply: string | null; star: number | null }

/** Incoming reviews split into brand-new ones and changed ones (rating, text or reply edited). */
export function diffReviews(known: KnownReview[], incoming: ReviewRow[]): { created: ReviewRow[]; updated: ReviewRow[]; unchanged: number } {
  const map = new Map(known.map(k => [k.review_id, k]))
  const created: ReviewRow[] = []
  const updated: ReviewRow[] = []
  let unchanged = 0
  for (const r of incoming) {
    const k = map.get(r.review_id)
    if (!k) { created.push(r); continue }
    const changed = (r.review_updated_at || '') !== (k.review_updated_at || '') || (r.reply || null) !== (k.reply || null) || r.star !== k.star
    if (changed) updated.push(r)
    else unchanged++
  }
  return { created, updated, unchanged }
}

/** Saved reply → text: {name} = the reviewer's first name (or nothing), {business} = location title. */
export function fillTemplate(body: string, vars: { name?: string | null; business?: string | null }): string {
  const first = String(vars.name || '').trim().split(/\s+/)[0] || ''
  return String(body || '')
    .replace(/\{\s*name\s*\}/gi, first)
    .replace(/\{\s*business\s*\}/gi, String(vars.business || '').trim())
    .replace(/[ \t]+([,.!?،؟])/g, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .trim()
}

export const REPLY_MAX = 4096

export interface StatInput { star: number | null; reply: string | null; review_created_at: string | null }
export interface ReviewStats {
  total: number
  average: number | null
  byStar: Record<1 | 2 | 3 | 4 | 5, number>
  replied: number
  responseRate: number | null
  unanswered: number
  newThisMonth: number
  negative: number
}

/** Stats over the stored reviews. `now` decides "this month" (UTC calendar month). */
export function computeStats(rows: StatInput[], threshold: number, now: Date = new Date()): ReviewStats {
  const byStar = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 } as ReviewStats['byStar']
  let sum = 0, rated = 0, replied = 0, newThisMonth = 0, negative = 0
  const monthStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)
  for (const r of rows) {
    if (r.star && r.star >= 1 && r.star <= 5) { byStar[r.star as 1]++; sum += r.star; rated++ }
    if (r.reply) replied++
    if (isNegative(r.star, threshold)) negative++
    const t = r.review_created_at ? Date.parse(r.review_created_at) : NaN
    if (!Number.isNaN(t) && t >= monthStart) newThisMonth++
  }
  return {
    total: rows.length,
    average: rated ? Math.round((sum / rated) * 10) / 10 : null,
    byStar,
    replied,
    responseRate: rows.length ? Math.round((replied / rows.length) * 100) : null,
    unanswered: rows.length - replied,
    newThisMonth,
    negative,
  }
}

/** Lower-case letters/digits; Arabic alef/taa-marbuta variants folded; diacritics removed. */
export function nameTokens(name: string | null | undefined): string[] {
  return String(name || '')
    .normalize('NFKD')
    .replace(/[̀-ًͯ-ٰٟـ]/g, '')
    .replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .filter(w => w.length >= 2)
}

export interface RequestCandidate { id: string; name: string | null; contact_id: string | null; sent_at: string | null; status: string }

/**
 * Best-effort attribution of a new Google review to a review request sent
 * through WABEK (lib/growth): same first name (and same last name when both
 * have one), request sent in the 30 days before the review. Requests the
 * customer clicked through to Google win over merely sent ones; then the most
 * recent. Null when nothing matches or the match is ambiguous.
 */
export function matchRequest(review: { reviewer_name: string | null; review_created_at: string | null; is_anonymous?: boolean }, candidates: RequestCandidate[]): RequestCandidate | null {
  if (review.is_anonymous) return null
  const rt = nameTokens(review.reviewer_name)
  if (!rt.length) return null
  const at = review.review_created_at ? Date.parse(review.review_created_at) : Date.now()
  const windowStart = at - 30 * 86_400_000
  const scored: { c: RequestCandidate; score: number; t: number }[] = []
  for (const c of candidates) {
    const t = c.sent_at ? Date.parse(c.sent_at) : NaN
    if (Number.isNaN(t) || t > at || t < windowStart) continue
    const ct = nameTokens(c.name)
    if (!ct.length || ct[0] !== rt[0]) continue
    if (ct.length > 1 && rt.length > 1 && ct[ct.length - 1] !== rt[rt.length - 1]) continue
    const full = ct.length > 1 && rt.length > 1 ? 2 : 0
    const clicked = c.status === 'clicked' ? 3 : c.status === 'rated' ? 1 : 0
    scored.push({ c, score: full + clicked, t })
  }
  if (!scored.length) return null
  scored.sort((a, b) => b.score - a.score || b.t - a.t)
  // Two equally good candidates with different people → don't guess.
  if (scored.length > 1 && scored[0].score === scored[1].score && scored[0].c.contact_id !== scored[1].c.contact_id && scored[0].score < 2) return null
  return scored[0].c
}

export type ReviewFilter = 'all' | 'unanswered' | 'negative'
export const REVIEW_FILTERS: ReviewFilter[] = ['all', 'unanswered', 'negative']
export const parseFilter = (v: unknown): ReviewFilter => (REVIEW_FILTERS.includes(v as ReviewFilter) ? v as ReviewFilter : 'all')

/** Settings patch from the dashboard (unknown keys ignored). Null = invalid. */
export function parseSettings(b: Record<string, unknown>): { alerts_enabled?: boolean; negative_threshold?: number; auto_ticket?: boolean } | null {
  const out: { alerts_enabled?: boolean; negative_threshold?: number; auto_ticket?: boolean } = {}
  if (b.alerts_enabled !== undefined) { if (typeof b.alerts_enabled !== 'boolean') return null; out.alerts_enabled = b.alerts_enabled }
  if (b.auto_ticket !== undefined) { if (typeof b.auto_ticket !== 'boolean') return null; out.auto_ticket = b.auto_ticket }
  if (b.negative_threshold !== undefined) {
    const n = Number(b.negative_threshold)
    if (!Number.isInteger(n) || n < 1 || n > 3) return null
    out.negative_threshold = n
  }
  return out
}

/** "accounts/123" + "locations/456" → v4 parent path; null when either is malformed. */
export function v4LocationPath(account: string | null | undefined, location: string | null | undefined): string | null {
  if (!account || !location) return null
  if (!/^accounts\/[\w-]{1,100}$/.test(account) || !/^locations\/[\w-]{1,100}$/.test(location)) return null
  return `${account}/${location}`
}

/** Single-line storefront address for display. */
export function formatAddress(a: { addressLines?: string[]; locality?: string; administrativeArea?: string } | null | undefined): string | null {
  if (!a) return null
  const parts = [...(a.addressLines || []), a.locality, a.administrativeArea].map(x => String(x || '').trim()).filter(Boolean)
  return parts.length ? parts.join(', ').slice(0, 300) : null
}

/** OAuth state payload of this flow (signed by lib/security signState: { k: 'gbp', uid }). */
export const STATE_KIND = 'gbp'
export function reviewsStateUser(st: unknown): string | null {
  const s = st as { k?: unknown; uid?: unknown } | null
  if (!s || s.k !== STATE_KIND || typeof s.uid !== 'string') return null
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s.uid) ? s.uid : null
}
