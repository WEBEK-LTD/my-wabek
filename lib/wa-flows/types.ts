// WhatsApp Flows (#27) — shared types and settings sanitising. Pure (no
// imports with side effects): used by the server, the dashboard and the tests.

import { isCurrencyCode } from '../currencies'
export const FLOW_KINDS = ['booking', 'quote'] as const
export type FlowKind = (typeof FLOW_KINDS)[number]
export const FLOW_LANGS = ['en', 'ar', 'fr', 'tr'] as const
export type FlowLang = (typeof FLOW_LANGS)[number]
export const FLOW_STATUSES = ['draft', 'uploaded', 'published', 'deprecated', 'error'] as const
export type FlowStatus = (typeof FLOW_STATUSES)[number]

export type FieldMode = 'off' | 'optional' | 'required'
export const FIELD_MODES: FieldMode[] = ['off', 'optional', 'required']

/** A CRM custom field (crm_field_definitions) asked in the flow. */
export interface CustomFieldCfg { key: string; required: boolean }

export interface ContactCfg {
  email: FieldMode
  custom: CustomFieldCfg[]
}

export interface BookingSettings {
  /** Empty = every active public service. */
  service_ids: string[]
  /** How many days ahead the date picker allows (capped by the booking settings). */
  days_ahead: number
  notes: boolean
  contact: ContactCfg
}

export interface QuoteOption { id: string; title: string }

export interface QuoteSettings {
  pipeline_id: string | null
  stage_id: string | null
  fields: { product: FieldMode; quantity: FieldMode; budget: FieldMode; deadline: FieldMode; notes: FieldMode }
  /** Choices of the product field: commerce products (id = product id) or own options (id = "o1"…). */
  products: QuoteOption[]
  currency: string
  contact: ContactCfg
}

/**
 * What the last build put in the Flow (component name → meaning). Kept with
 * the flow so an answer is always read with the mapping it was asked with,
 * even when the builder settings changed since.
 */
export interface BuiltField {
  name: string
  /** 'name' | 'email' | 'notes' | 'custom' | quote fields */
  role: 'name' | 'email' | 'notes' | 'custom' | 'product' | 'quantity' | 'budget' | 'deadline'
  key?: string
  type?: 'text' | 'number' | 'date' | 'select' | 'currency'
  /** select: option id → option text */
  options?: Record<string, string>
  label?: string
}
export interface BuiltMap { kind: FlowKind; fields: BuiltField[]; products?: Record<string, string> }

export const MAX_CUSTOM_FIELDS = 5
export const MAX_QUOTE_OPTIONS = 50
export const MAX_DAYS_AHEAD = 60

const isMode = (v: unknown): v is FieldMode => v === 'off' || v === 'optional' || v === 'required'
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID_RE.test(v)
const KEY_RE = /^[A-Za-z0-9_.-]{1,64}$/

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {})

export function sanitizeContactCfg(raw: unknown): ContactCfg {
  const r = obj(raw)
  const seen = new Set<string>()
  const custom: CustomFieldCfg[] = []
  for (const c of Array.isArray(r.custom) ? r.custom : []) {
    const o = obj(c)
    const key = typeof o.key === 'string' ? o.key.trim() : ''
    if (!KEY_RE.test(key) || seen.has(key)) continue
    seen.add(key)
    custom.push({ key, required: o.required === true })
    if (custom.length >= MAX_CUSTOM_FIELDS) break
  }
  return { email: isMode(r.email) ? r.email : 'optional', custom }
}

export function sanitizeBookingSettings(raw: unknown): BookingSettings {
  const r = obj(raw)
  const ids = Array.isArray(r.service_ids) ? Array.from(new Set(r.service_ids.filter(isUuid))).slice(0, 50) : []
  const days = Math.round(Number(r.days_ahead))
  return {
    service_ids: ids,
    days_ahead: Number.isFinite(days) ? Math.max(1, Math.min(MAX_DAYS_AHEAD, days)) : 14,
    notes: r.notes !== false,
    contact: sanitizeContactCfg(r.contact),
  }
}

export function sanitizeQuoteSettings(raw: unknown): QuoteSettings {
  const r = obj(raw)
  const f = obj(r.fields)
  const seen = new Set<string>()
  const products: QuoteOption[] = []
  for (const p of Array.isArray(r.products) ? r.products : []) {
    const o = obj(p)
    const title = typeof o.title === 'string' ? o.title.replace(/\s+/g, ' ').trim().slice(0, 80) : ''
    let id = typeof o.id === 'string' ? o.id.trim() : ''
    if (!title) continue
    if (!isUuid(id) && !/^o\d{1,3}$/.test(id)) id = `o${products.length + 1}`
    if (seen.has(id)) continue
    seen.add(id)
    products.push({ id, title })
    if (products.length >= MAX_QUOTE_OPTIONS) break
  }
  const cur = typeof r.currency === 'string' ? r.currency.trim().toUpperCase() : ''
  return {
    pipeline_id: isUuid(r.pipeline_id) ? r.pipeline_id : null,
    stage_id: isUuid(r.stage_id) ? r.stage_id : null,
    fields: {
      product: isMode(f.product) ? f.product : 'required',
      quantity: isMode(f.quantity) ? f.quantity : 'optional',
      budget: isMode(f.budget) ? f.budget : 'optional',
      deadline: isMode(f.deadline) ? f.deadline : 'optional',
      notes: isMode(f.notes) ? f.notes : 'optional',
    },
    products,
    currency: isCurrencyCode(cur) ? cur : 'USD',
    contact: sanitizeContactCfg(r.contact),
  }
}

export function sanitizeSettings(kind: FlowKind, raw: unknown): BookingSettings | QuoteSettings {
  return kind === 'booking' ? sanitizeBookingSettings(raw) : sanitizeQuoteSettings(raw)
}

export const isFlowKind = (v: unknown): v is FlowKind => (FLOW_KINDS as readonly unknown[]).includes(v)
export const isFlowLang = (v: unknown): v is FlowLang => (FLOW_LANGS as readonly unknown[]).includes(v)
