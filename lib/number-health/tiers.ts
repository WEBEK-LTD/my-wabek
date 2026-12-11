// Meta Cloud API number quality / messaging-limit helpers. Pure (browser + server).
//
// Graph API fields on GET /{phone-number-id}:
//   quality_rating        GREEN | YELLOW | RED | UNKNOWN (sometimes NA)
//   messaging_limit_tier  TIER_50 | TIER_250 | TIER_1K | TIER_2K | TIER_10K | TIER_100K | TIER_UNLIMITED
//   status                CONNECTED | FLAGGED | RESTRICTED | PENDING | DISCONNECTED | BANNED | ...
// Webhook field `phone_number_quality_update` carries `event`
// (FLAGGED | UNFLAGGED | DOWNGRADE | UPGRADE | ONBOARDING) and `current_limit`.

export type Quality = 'GREEN' | 'YELLOW' | 'RED' | 'UNKNOWN'
export type Severity = 'ok' | 'info' | 'warning' | 'critical'

export function normQuality(v: unknown): Quality {
  const s = String(v || '').toUpperCase()
  if (s === 'GREEN' || s === 'HIGH') return 'GREEN'
  if (s === 'YELLOW' || s === 'MEDIUM') return 'YELLOW'
  if (s === 'RED' || s === 'LOW') return 'RED'
  return 'UNKNOWN'
}

const QUALITY_RANK: Record<Quality, number> = { GREEN: 3, YELLOW: 2, RED: 1, UNKNOWN: 0 }

/** True when quality moved down (GREEN→YELLOW, YELLOW→RED, GREEN→RED). UNKNOWN never counts. */
export function qualityDropped(prev: unknown, next: unknown): boolean {
  const a = normQuality(prev), b = normQuality(next)
  if (a === 'UNKNOWN' || b === 'UNKNOWN') return false
  return QUALITY_RANK[b] < QUALITY_RANK[a]
}

/** Unique business-initiated recipients per rolling 24h for a tier; null = unlimited / unknown. */
export function tierLimit(tier: unknown): number | null {
  const s = String(tier || '').toUpperCase().replace(/^TIER_/, '')
  if (!s) return null
  if (s === 'UNLIMITED') return null
  const m = s.match(/^(\d+)(K)?$/)
  if (!m) return null
  return Number(m[1]) * (m[2] ? 1000 : 1)
}

export function normTier(tier: unknown): string | null {
  const s = String(tier || '').toUpperCase().trim()
  if (!s) return null
  if (/^TIER_(\d+K?|UNLIMITED)$/.test(s)) return s
  if (/^\d+K?$/.test(s)) return `TIER_${s}`
  if (s === 'UNLIMITED') return 'TIER_UNLIMITED'
  return null
}

/** Ordering of tiers (higher = bigger limit). */
export function tierRank(tier: unknown): number {
  const t = normTier(tier)
  if (!t) return 0
  if (t === 'TIER_UNLIMITED') return Number.MAX_SAFE_INTEGER
  return tierLimit(t) || 0
}

export function normNumberStatus(v: unknown): string {
  return String(v || '').toUpperCase().replace(/[^A-Z_]/g, '') || 'UNKNOWN'
}

/** How serious a number's state is, for the health card colour and alerts. */
export function cloudSeverity(s: { quality?: unknown; status?: unknown; usagePct?: number | null; flagged?: boolean }): Severity {
  const st = normNumberStatus(s.status)
  if (['BANNED', 'RESTRICTED', 'DISCONNECTED', 'DELETED'].includes(st)) return 'critical'
  const q = normQuality(s.quality)
  if (q === 'RED' || s.flagged || st === 'FLAGGED') return 'critical'
  if (q === 'YELLOW') return 'warning'
  if (s.usagePct !== null && s.usagePct !== undefined && s.usagePct >= 80) return 'warning'
  if (st === 'PENDING' || st === 'UNVERIFIED' || st === 'RATE_LIMITED') return 'info'
  return 'ok'
}

/** Percentage of the tier used by `sent` unique recipients in the last 24h (null when unlimited). */
export function limitUsagePct(sent: number, tier: unknown): number | null {
  const lim = tierLimit(tier)
  if (!lim) return null
  return Math.min(999, Math.round((Math.max(0, sent) / lim) * 100))
}
