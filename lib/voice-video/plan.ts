// Plan row → voice & video access (pure; the server reads the plan in ./server.ts).
//   allow_voice_bot / allow_ai_videos: explicit true only.
//   max_*: -1 = unlimited, 0 = none; a missing column = 0 (migration 310 not applied).
export interface VvAccess {
  voice: boolean
  video: boolean
  maxNumbers: number
  maxMinutesMonth: number
  maxVideosMonth: number
}

export const NO_VV_ACCESS: VvAccess = { voice: false, video: false, maxNumbers: 0, maxMinutesMonth: 0, maxVideosMonth: 0 }

const lim = (v: unknown, on: boolean): number => {
  if (!on) return 0
  const n = parseInt(String(v ?? ''), 10)
  return Number.isFinite(n) ? (n < 0 ? -1 : n) : 0
}

export function vvAccessFromPlan(plan: Record<string, unknown> | null): VvAccess {
  if (!plan) return NO_VV_ACCESS
  const voice = plan.allow_voice_bot === true
  const video = plan.allow_ai_videos === true
  return {
    voice, video,
    maxNumbers: lim(plan.max_voice_numbers, voice),
    maxMinutesMonth: lim(plan.max_voice_minutes_month, voice),
    maxVideosMonth: lim(plan.max_ai_videos_month, video),
  }
}

/** The hard cap in force: the account's own cap when it is lower than the plan quota. -1 = unlimited. */
export function effectiveCap(planMax: number, accountCap: number | null | undefined): number {
  if (planMax === 0) return 0
  if (accountCap === null || accountCap === undefined || accountCap < 0) return planMax
  return planMax < 0 ? accountCap : Math.min(planMax, accountCap)
}

/** Units left this month under a cap (-1 = unlimited → Infinity). */
export function remaining(cap: number, used: number): number {
  if (cap < 0) return Infinity
  return Math.max(0, cap - Math.max(0, used))
}

/** First day of the month (UTC) as YYYY-MM-01, the vv_usage key. */
export function monthKey(at: number | Date = Date.now()): string {
  const d = new Date(at)
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-01`
}

/** Billable minutes of a call: started minutes, at least 1 for an answered call. */
export function billableMinutes(seconds: number | null | undefined): number {
  const s = Math.max(0, Math.round(Number(seconds) || 0))
  return s === 0 ? 0 : Math.ceil(s / 60)
}

/** Whether a usage alert at `pct` % should fire now (once per month and kind). */
export function shouldAlert(cap: number, used: number, pct: number, lastSentMonth: string | null | undefined, month: string): boolean {
  if (cap <= 0) return false
  if (lastSentMonth === month) return false
  return used >= (cap * Math.max(10, Math.min(100, pct))) / 100
}
