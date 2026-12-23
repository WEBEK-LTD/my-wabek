// Request-body validation for the scheduling dashboard APIs (server-side).
import { HEX_COLOR_RE, hoursProblems, sanitizeWorkingHours } from './core'
import { str } from './server'

type Body = Record<string, unknown>
export type Parsed<T> = { ok: true; value: Partial<T> } | { ok: false; fields: string[] }

const intIn = (v: unknown, min: number, max: number) => {
  const n = typeof v === 'number' ? v : parseInt(String(v ?? ''), 10)
  return Number.isInteger(n) && n >= min && n <= max ? n : null
}
const money = (v: unknown) => { const n = Number(v); return Number.isFinite(n) && n >= 0 && n <= 10_000_000 ? Math.round(n * 100) / 100 : null }

/** Service fields; `create` requires a name. */
export function parseService(b: Body, create: boolean): Parsed<Record<string, unknown>> & { staffIds?: string[] } {
  const v: Record<string, unknown> = {}
  const bad: string[] = []
  if ('name' in b || create) { const n = str(b.name, 120); if (!n) bad.push('name'); else v.name = n }
  if ('description' in b) v.description = str(b.description, 1000) || null
  if ('duration_min' in b || create) { const n = intIn(b.duration_min ?? 30, 5, 1440); if (n === null) bad.push('duration_min'); else v.duration_min = n }
  if ('price' in b) { const n = money(b.price); if (n === null) bad.push('price'); else v.price = n }
  if ('buffer_before_min' in b) { const n = intIn(b.buffer_before_min, 0, 240); if (n === null) bad.push('buffer_before_min'); else v.buffer_before_min = n }
  if ('buffer_after_min' in b) { const n = intIn(b.buffer_after_min, 0, 240); if (n === null) bad.push('buffer_after_min'); else v.buffer_after_min = n }
  if ('color' in b) { if (HEX_COLOR_RE.test(String(b.color))) v.color = b.color; else bad.push('color') }
  if ('deposit_override' in b) {
    if (b.deposit_override === null || b.deposit_override === '') v.deposit_override = null
    else { const n = money(b.deposit_override); if (n === null) bad.push('deposit_override'); else v.deposit_override = n }
  }
  if ('is_public' in b) v.is_public = b.is_public === true
  if ('is_active' in b) v.is_active = b.is_active === true
  if ('sort_order' in b) { const n = intIn(b.sort_order, 0, 10000); if (n !== null) v.sort_order = n }
  let staffIds: string[] | undefined
  if ('staff_ids' in b) {
    if (!Array.isArray(b.staff_ids) || b.staff_ids.some(x => typeof x !== 'string')) bad.push('staff_ids')
    else staffIds = Array.from(new Set(b.staff_ids as string[])).slice(0, 200)
  }
  return bad.length ? { ok: false, fields: bad } : { ok: true, value: v, staffIds }
}

export function parseStaff(b: Body, create: boolean): Parsed<Record<string, unknown>> {
  const v: Record<string, unknown> = {}
  const bad: string[] = []
  if ('name' in b || create) { const n = str(b.name, 120); if (!n) bad.push('name'); else v.name = n }
  if ('email' in b) { const e = str(b.email, 200); if (e && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) bad.push('email'); else v.email = e || null }
  if ('phone' in b) { const p = str(b.phone, 30).replace(/[^0-9+]/g, ''); v.phone = p || null }
  if ('color' in b) { if (HEX_COLOR_RE.test(String(b.color))) v.color = b.color; else bad.push('color') }
  if ('is_active' in b) v.is_active = b.is_active === true
  if ('working_hours' in b) { if (hoursProblems(b.working_hours).length) bad.push('working_hours'); else v.working_hours = sanitizeWorkingHours(b.working_hours) }
  if ('sort_order' in b) { const n = intIn(b.sort_order, 0, 10000); if (n !== null) v.sort_order = n }
  if ('member_user_id' in b) v.member_user_id = typeof b.member_user_id === 'string' && b.member_user_id ? b.member_user_id : null
  return bad.length ? { ok: false, fields: bad } : { ok: true, value: v }
}
