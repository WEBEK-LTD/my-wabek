// Automatic campaign kinds and their config — no server imports (shared with the dashboard).
import { toLatinDigits } from '../bot-text'
import { GROWTH_LANGS, type LangText } from './messages'

export const AUTO_KINDS = ['birthday', 'renewal', 'winback'] as const
export type AutoKind = (typeof AUTO_KINDS)[number]

export interface AutoCampaignConfig {
  messages: Partial<LangText>
  send_hour: number
  /** Contact variable holding the date (birthday / renewal). */
  field: string
  /** Renewal: send N days before the date (one message per value). */
  days_before: number[]
  /** Win-back: days without activity. */
  inactive_days: number
  /** Win-back: what counts as activity. */
  basis: 'order' | 'message'
  coupon: { enabled: boolean; discount_type: 'percent' | 'fixed'; discount_value: number; valid_days: number }
  max_per_run: number
}

export const DEFAULT_CONFIG: Record<AutoKind, AutoCampaignConfig> = {
  birthday: { messages: {}, send_hour: 10, field: 'birthday', days_before: [], inactive_days: 0, basis: 'order', coupon: { enabled: false, discount_type: 'percent', discount_value: 10, valid_days: 14 }, max_per_run: 500 },
  renewal: { messages: {}, send_hour: 10, field: 'renewal_date', days_before: [7, 1], inactive_days: 0, basis: 'order', coupon: { enabled: false, discount_type: 'percent', discount_value: 10, valid_days: 14 }, max_per_run: 500 },
  winback: { messages: {}, send_hour: 11, field: '', days_before: [], inactive_days: 60, basis: 'order', coupon: { enabled: true, discount_type: 'percent', discount_value: 15, valid_days: 21 }, max_per_run: 200 },
}

/** What could not be sent at the send hour is tried again until this hour of the day (24 = midnight). */
export const retryUntilHour = (sendHour: number): number => Math.min(24, Math.max(21, sendHour + 3))

const num = (v: unknown, min: number, max: number, fb: number) => {
  const x = v === '' || v === null ? NaN : Number(v)
  return Number.isFinite(x) ? Math.min(max, Math.max(min, x)) : fb
}

const MAX_DAYS_BEFORE = 90
/** "7, 1" as typed → [7, 1]; null when it is not one to three days from 0 (the day itself) to 90. */
export function parseDaysBefore(text: string): number[] | null {
  const parts = toLatinDigits(text).split(/[,\u060C;\s]+/).filter(Boolean)
  const days = Array.from(new Set(parts.map(p => (/^\d+$/.test(p) ? Number(p) : NaN))))
  return days.length >= 1 && days.length <= 3 && days.every(n => n <= MAX_DAYS_BEFORE) ? days : null
}

/** Whether a coupon with this discount can be made. */
export const couponValueOk = (c: Pick<AutoCampaignConfig['coupon'], 'discount_type' | 'discount_value'>): boolean =>
  c.discount_value > 0 && c.discount_value <= (c.discount_type === 'fixed' ? 1e6 : 100)

export function sanitizeConfig(kind: AutoKind, raw: unknown): AutoCampaignConfig {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>
  const d = DEFAULT_CONFIG[kind]
  const messages: Partial<LangText> = {}
  for (const l of GROWTH_LANGS) { const t = typeof r.messages?.[l] === 'string' ? r.messages[l].trim().slice(0, 1500) : ''; if (t) messages[l] = t }
  const field = typeof r.field === 'string' ? r.field.trim().replace(/[^\w.-]/g, '').slice(0, 60) : d.field
  const days = Array.isArray(r.days_before) ? Array.from(new Set(r.days_before.map((x: unknown) => Math.round(num(x, 0, MAX_DAYS_BEFORE, -1))).filter((x: number) => x >= 0))).slice(0, 3) as number[] : d.days_before
  const c = (r.coupon && typeof r.coupon === 'object' ? r.coupon : {}) as Record<string, unknown>
  return {
    messages,
    send_hour: Math.round(num(r.send_hour, 0, 23, d.send_hour)),
    field: field || d.field,
    days_before: kind === 'renewal' ? (days.length ? days.sort((a, b) => b - a) : d.days_before) : [],
    inactive_days: kind === 'winback' ? Math.round(num(r.inactive_days, 7, 730, d.inactive_days)) : 0,
    basis: r.basis === 'message' ? 'message' : 'order',
    coupon: {
      enabled: typeof c.enabled === 'boolean' ? c.enabled : d.coupon.enabled,
      discount_type: c.discount_type === 'fixed' ? 'fixed' : 'percent',
      discount_value: num(c.discount_value, 0, c.discount_type === 'fixed' ? 1e6 : 100, d.coupon.discount_value),
      valid_days: Math.round(num(c.valid_days, 1, 365, d.coupon.valid_days)),
    },
    max_per_run: Math.round(num(r.max_per_run, 1, 2000, d.max_per_run)),
  }
}

