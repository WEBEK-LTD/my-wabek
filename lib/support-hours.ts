// Support team hours, defined in ONE time zone (not the visitor's browser).
//
// Configurable with the system setting `support_hours`
// ({"timezone": "Europe/Istanbul", "start": 9, "end": 18}) or the env vars
// SUPPORT_TIMEZONE / SUPPORT_HOURS_START / SUPPORT_HOURS_END.
import { getSetting } from './settings'

export interface SupportHours {
  timezone: string
  start: number   // hour, 0–23 (inclusive)
  end: number     // hour, 1–24 (exclusive)
  online: boolean
}

function validZone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || !tz) return false
  try { new Intl.DateTimeFormat('en-GB', { timeZone: tz }); return true } catch { return false }
}

function hourOr(v: unknown, def: number, min: number, max: number): number {
  const n = typeof v === 'number' ? v : parseInt(String(v ?? ''), 10)
  return Number.isFinite(n) && n >= min && n <= max ? Math.floor(n) : def
}

export async function getSupportHours(now: Date = new Date()): Promise<SupportHours> {
  let cfg: Record<string, unknown> = {}
  try {
    const raw = await getSetting('support_hours', null)
    if (raw && typeof raw === 'object') cfg = raw as Record<string, unknown>
    else if (typeof raw === 'string' && raw.trim().startsWith('{')) cfg = JSON.parse(raw)
  } catch { /* defaults */ }

  const timezone = validZone(cfg.timezone) ? cfg.timezone : validZone(process.env.SUPPORT_TIMEZONE) ? process.env.SUPPORT_TIMEZONE! : 'Europe/Istanbul'
  const start = hourOr(cfg.start ?? process.env.SUPPORT_HOURS_START, 9, 0, 23)
  const end = hourOr(cfg.end ?? process.env.SUPPORT_HOURS_END, 18, 1, 24)

  const hour = parseInt(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone: timezone }).format(now), 10)
  const online = start < end ? hour >= start && hour < end : hour >= start || hour < end
  return { timezone, start, end, online }
}
