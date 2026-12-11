// Reading a Flow answer (nfm_reply.response_json) back with the BuiltMap the
// flow was built with. Pure.
import type { BuiltMap, FlowLang } from './types'
import { flowText } from './texts'
import { isFlowToken } from './crypto'

export interface ParsedFlowResponse { flowToken: string | null; values: Record<string, string> }

/** response_json is a JSON string: { flow_token, ...the complete payload }. Invalid JSON → null. */
export function parseFlowResponse(responseJson: unknown): ParsedFlowResponse | null {
  let o: unknown = responseJson
  if (typeof responseJson === 'string') {
    if (responseJson.length > 100_000) return null
    try { o = JSON.parse(responseJson) } catch { return null }
  }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null
  const values: Record<string, string> = {}
  for (const [k, v] of Object.entries(o as Record<string, unknown>)) {
    if (k === 'flow_token' || k === '__proto__') continue
    if (typeof v === 'string') values[k] = v.trim().slice(0, 2000)
    else if (typeof v === 'number' || typeof v === 'boolean') values[k] = String(v)
    else if (Array.isArray(v)) values[k] = v.filter(x => typeof x === 'string' || typeof x === 'number').join(', ').slice(0, 2000)
  }
  const token = (o as Record<string, unknown>).flow_token
  return { flowToken: isFlowToken(token) ? token : null, values }
}

/** Unfilled optional fields can come back as "" or the literal reference. */
const clean = (v: string | undefined) => {
  const s = (v ?? '').trim()
  return !s || /^\$\{(form|data)\.[a-zA-Z0-9_]+\}$/.test(s) ? '' : s
}

export const slotId = (startIso: string, staffId: string) => `${startIso}|${staffId}`
export function parseSlotId(v: string): { startsAt: string; staffId: string | null } | null {
  const [iso, staff] = v.split('|')
  if (!iso || !Number.isFinite(Date.parse(iso))) return null
  return { startsAt: new Date(Date.parse(iso)).toISOString(), staffId: staff && /^[0-9a-f-]{36}$/i.test(staff) ? staff : null }
}

export const toNumber = (v: string): number | null => {
  const s = v.replace(/[\s,]/g, '').replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
  if (!/^-?\d{1,12}(\.\d{1,4})?$/.test(s)) return null
  const n = Number(s)
  return Number.isFinite(n) ? n : null
}

export interface MappedAnswers {
  name: string | null
  email: string | null
  notes: string | null
  /** CRM custom field key → raw value (validated with normalizeFieldValue before saving). */
  custom: Record<string, string>
  booking?: { serviceId: string; startsAt: string; staffId: string | null } | null
  quote?: { productId: string | null; productTitle: string | null; quantity: number | null; budget: number | null; deadline: string | null }
}

export function mapAnswers(built: BuiltMap, values: Record<string, string>): MappedAnswers {
  const out: MappedAnswers = { name: null, email: null, notes: null, custom: {} }
  const quote: NonNullable<MappedAnswers['quote']> = { productId: null, productTitle: null, quantity: null, budget: null, deadline: null }
  for (const f of built.fields) {
    const v = clean(values[f.name])
    if (!v) continue
    switch (f.role) {
      case 'name': out.name = v.slice(0, 120); break
      case 'email': out.email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? v.slice(0, 200) : null; break
      case 'notes': out.notes = v.slice(0, 2000); break
      case 'custom':
        if (f.key) out.custom[f.key] = f.type === 'select' ? (f.options?.[v] ?? '') : v
        if (f.key && !out.custom[f.key]) delete out.custom[f.key]
        break
      case 'product':
        quote.productId = v
        quote.productTitle = built.products?.[v] ?? null
        break
      case 'quantity': quote.quantity = toNumber(v); break
      case 'budget': quote.budget = toNumber(v); break
      case 'deadline': quote.deadline = /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null; break
    }
  }
  if (built.kind === 'booking') {
    const slot = parseSlotId(clean(values.slot))
    const service = clean(values.service)
    out.booking = slot && /^[0-9a-f-]{36}$/i.test(service) ? { serviceId: service, ...slot } : null
  } else {
    out.quote = quote
  }
  return out
}

/** Deal title for a quote request. */
export function quoteDealTitle(a: MappedAnswers, fallback: string): string {
  const what = a.quote?.productTitle || fallback
  const who = a.name ? ` — ${a.name}` : ''
  return `${what}${who}`.slice(0, 200)
}

/** Human-readable summary of a quote request (deal notes + CRM note), in the flow language. */
export function quoteSummary(a: MappedAnswers, lang: FlowLang, currency: string, customLabels: Record<string, string> = {}): string {
  const lines: string[] = []
  const q = a.quote
  if (q?.productTitle) lines.push(`${flowText(lang, 'q_product_label')}: ${q.productTitle}`)
  if (q?.quantity !== null && q?.quantity !== undefined) lines.push(`${flowText(lang, 'q_quantity_label')}: ${q.quantity}`)
  if (q?.budget !== null && q?.budget !== undefined) lines.push(`${flowText(lang, 'q_budget_label')}: ${q.budget} ${currency}`)
  if (q?.deadline) lines.push(`${flowText(lang, 'q_deadline_label')}: ${q.deadline}`)
  if (a.name) lines.push(`${flowText(lang, 'c_name_label')}: ${a.name}`)
  if (a.email) lines.push(`${flowText(lang, 'c_email_label')}: ${a.email}`)
  for (const [k, v] of Object.entries(a.custom)) lines.push(`${customLabels[k] || k}: ${v}`)
  if (a.notes) lines.push(`${flowText(lang, 'q_notes_label')}: ${a.notes}`)
  return lines.join('\n').slice(0, 4900)
}
