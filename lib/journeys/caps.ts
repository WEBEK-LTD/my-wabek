// Frequency caps (pure). A cap of 0 means "no limit".
export const DAY_MS = 86_400_000

/**
 * Whether one more message may go to a contact now, given the times (ms) of
 * the messages journeys already sent them. When not, `until` is the first
 * moment the caps allow it again.
 */
export function capDecision(
  sends: number[], now: number,
  caps: { perDay: number; perWeek: number; journeyPerDay?: number; journeySends?: number[] },
): { ok: true } | { ok: false; until: number; reason: 'cap_day' | 'cap_week' | 'cap_journey_day' } {
  const check = (times: number[], cap: number, window: number, reason: 'cap_day' | 'cap_week' | 'cap_journey_day') => {
    if (!cap || cap <= 0) return null
    const inWin = times.filter(t => t > now - window && t <= now).sort((a, b) => a - b)
    if (inWin.length < cap) return null
    return { ok: false as const, until: inWin[inWin.length - cap] + window + 1000, reason }
  }
  const out = [
    check(sends, caps.perWeek, 7 * DAY_MS, 'cap_week'),
    check(sends, caps.perDay, DAY_MS, 'cap_day'),
    check(caps.journeySends || [], caps.journeyPerDay || 0, DAY_MS, 'cap_journey_day'),
  ].filter(Boolean) as Array<{ ok: false; until: number; reason: 'cap_day' | 'cap_week' | 'cap_journey_day' }>
  if (!out.length) return { ok: true }
  return out.sort((a, b) => b.until - a.until)[0]
}
