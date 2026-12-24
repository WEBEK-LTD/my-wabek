// What redeeming a gift code does to the plan an account has now. A gift must
// never quietly end, shorten or lower something the customer already has.

const DAY_MS = 86_400_000

export interface CurrentPlan { id: string; name: string; free: boolean; expires_at: string | null }

export type GiftOutcome =
  /** Nothing of value now: the gift starts today. */
  | { kind: 'start'; until: string }
  /** The same plan with an end date: the days are added to it. */
  | { kind: 'extend'; until: string }
  /** The same plan without an end date: the gift could only take something away. */
  | { kind: 'permanent' }
  /** Another valid plan ends the moment the gift starts: only after a clear yes. */
  | { kind: 'replace'; until: string; current: CurrentPlan }

export function giftOutcome(current: CurrentPlan | null, gift: { plan_id: string; days: number }, now = Date.now()): GiftOutcome {
  const end = current?.expires_at ? Date.parse(current.expires_at) : null
  const until = (from: number) => new Date(from + gift.days * DAY_MS).toISOString()
  if (!current || current.free || (end !== null && end <= now)) return { kind: 'start', until: until(now) }
  if (current.id === gift.plan_id) return end === null ? { kind: 'permanent' } : { kind: 'extend', until: until(end) }
  return { kind: 'replace', until: until(now), current }
}
