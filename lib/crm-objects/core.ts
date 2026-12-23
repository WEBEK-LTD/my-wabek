// Custom objects (#97) — pure schema and value validation (no server imports).
// Field types are the contact custom-field types of lib/crm (FIELD_TYPES,
// normalizeFieldValue), so values are stored the same way: strings.
import { FIELD_KEY_RE, FIELD_TYPES, normalizeFieldValue, sanitizeFieldDefinition, type FieldType, type FieldValueError } from '@/lib/crm/core'

export const OBJECT_ICONS = ['cube', 'home', 'car', 'academic', 'calendar', 'key', 'briefcase', 'truck', 'wrench', 'heart', 'shopping', 'document', 'map', 'tag'] as const
export type ObjectIcon = (typeof OBJECT_ICONS)[number]

export interface ObjectField { key: string; label: string; type: FieldType; options: string[]; currency: string | null; required: boolean }
export interface ObjectRelations { contact: boolean; company: boolean; deal: boolean }
export interface ObjectTypeInput {
  key: string
  label: string
  label_plural: string
  icon: ObjectIcon
  description: string | null
  fields: ObjectField[]
  primary_field: string
  relations: ObjectRelations
}

export const OBJECT_KEY_RE = /^[a-z][a-z0-9_]{1,39}$/
export const MAX_OBJECT_FIELDS = 40

/** "Booking unit" → "booking_unit" (Latin letters, digits, underscores; Arabic etc. → "object"). */
export function slugKey(label: string, fallback = 'object'): string {
  const s = String(label || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^(\d)/, 'x$1').slice(0, 40)
  return OBJECT_KEY_RE.test(s) ? s : fallback
}

/** Whether a key made from the name says all of it: "سعر VIP" becomes "vip", like any other name with VIP in it. */
export const isLatinName = (label: string) => !/[^\x00-\x7f]/.test(label.normalize('NFKD').replace(/[\u0300-\u036f]/g, ''))

/** Keys for a new field, best first: price, price_2… and field_1, field_2… for a name without Latin letters. */
export function* fieldKeys(label: string): Generator<string> {
  const base = slugKey(label, '')
  if (base) yield base
  for (let n = base ? 2 : 1; ; n++) yield base ? `${base.slice(0, 36)}_${n}` : `field_${n}`
}

/** Key of a new object when none was typed. A second "Property" keeps the key that exists and is refused; names in other scripts are numbered. */
export function newObjectKey(label: string, taken: string[]): string {
  const base = slugKey(label)
  if (isLatinName(label) && slugKey(label, '')) return base
  let key = base
  for (let n = 2; taken.includes(key); n++) key = `${base.slice(0, 36)}_${n}`
  return key
}

export type ObjectTypeError = 'invalid_key' | 'invalid_label' | 'invalid_fields' | 'duplicate_field' | 'invalid_primary' | 'invalid_field'

/** Validate a posted object type. `partial` = PATCH (the key never changes). The title field is named by `primary_field` or marked with `primary: true`. */
export function sanitizeObjectType(raw: unknown, partial = false): { ok: true; values: Partial<ObjectTypeInput> } | { ok: false; error: ObjectTypeError; field?: string } {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const has = (k: string) => Object.prototype.hasOwnProperty.call(r, k)
  const out: Partial<ObjectTypeInput> = {}
  let want = typeof r.primary_field === 'string' ? r.primary_field : ''
  if (!partial) {
    const key = typeof r.key === 'string' && r.key.trim() ? r.key.trim().toLowerCase() : slugKey(String(r.label || ''))
    if (!OBJECT_KEY_RE.test(key)) return { ok: false, error: 'invalid_key' }
    out.key = key
  }
  if (!partial || has('label')) {
    const label = typeof r.label === 'string' ? r.label.trim().slice(0, 60) : ''
    if (!label) return { ok: false, error: 'invalid_label' }
    out.label = label
  }
  if (!partial || has('label_plural')) {
    const p = typeof r.label_plural === 'string' ? r.label_plural.trim().slice(0, 60) : ''
    out.label_plural = p || out.label || ''
    if (!out.label_plural) return { ok: false, error: 'invalid_label' }
  }
  if (!partial || has('icon')) out.icon = (OBJECT_ICONS as readonly unknown[]).includes(r.icon) ? (r.icon as ObjectIcon) : 'cube'
  if (has('description')) out.description = typeof r.description === 'string' ? r.description.trim().slice(0, 500) || null : null
  if (!partial || has('fields')) {
    const list = Array.isArray(r.fields) ? r.fields : []
    if (!list.length || list.length > MAX_OBJECT_FIELDS) return { ok: false, error: 'invalid_fields' }
    const fields: ObjectField[] = []
    const seen = new Set<string>()
    for (const f of list) {
      const fr = (f && typeof f === 'object' ? f : {}) as Record<string, unknown>
      const key = typeof fr.key === 'string' && fr.key.trim() ? fr.key.trim() : slugKey(String(fr.label || ''), '')
      const def = sanitizeFieldDefinition({ ...fr, key }, []) // name, phone and email are fine here
      if (!def.ok) return { ok: false, error: 'invalid_field', field: key || String(fr.label || '') }
      if (seen.has(def.def.key)) return { ok: false, error: 'duplicate_field', field: def.def.key }
      seen.add(def.def.key)
      if (fr.primary === true) want = def.def.key
      fields.push({ ...def.def, required: fr.required === true })
    }
    out.fields = fields
  }
  if (!partial || has('primary_field') || out.fields) {
    const fields = out.fields
    if (fields) {
      const pick = fields.find(f => f.key === want) || fields.find(f => f.type === 'text') || fields[0]
      out.primary_field = pick.key
    } else if (has('primary_field')) {
      if (!FIELD_KEY_RE.test(want)) return { ok: false, error: 'invalid_primary' }
      out.primary_field = want
    }
  }
  if (!partial || has('relations')) {
    const rel = (r.relations && typeof r.relations === 'object' ? r.relations : {}) as Record<string, unknown>
    out.relations = { contact: rel.contact === true, company: rel.company === true, deal: rel.deal === true }
  }
  return { ok: true, values: out }
}

export type RecordError = { field: string; error: FieldValueError | 'required' | 'unknown_field' }

/**
 * Validate record values against the type's fields. Unknown keys are
 * rejected; '' / null remove a value; required fields must be set (on
 * create, or when present in a partial update).
 */
export function validateRecordValues(fields: ObjectField[], raw: unknown, existing: Record<string, string> | null = null): { ok: true; values: Record<string, string> } | { ok: false; errors: RecordError[] } {
  const r = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>
  const byKey = new Map(fields.map(f => [f.key, f]))
  const errors: RecordError[] = []
  const values: Record<string, string> = { ...(existing || {}) }
  for (const [k, v] of Object.entries(r)) {
    const f = byKey.get(k)
    if (!f) { errors.push({ field: k, error: 'unknown_field' }); continue }
    const n = normalizeFieldValue(f, v)
    if (!n.ok) { errors.push({ field: k, error: n.error }); continue }
    if (n.value === null) delete values[k]
    else values[k] = n.value
  }
  for (const f of fields) if (f.required && !values[f.key]) errors.push({ field: f.key, error: 'required' })
  return errors.length ? { ok: false, errors } : { ok: true, values }
}

/** The record's display title: the primary field, else the first set value. */
export function recordTitle(fields: ObjectField[], primary: string, values: Record<string, string>): string {
  const v = values[primary] || fields.map(f => values[f.key]).find(Boolean) || ''
  return String(v).slice(0, 300)
}

/** CSV row → values: columns match a field key or label (case-insensitive). */
export function importRowToValues(fields: ObjectField[], row: Record<string, unknown>): Record<string, unknown> {
  const map = new Map<string, string>()
  for (const f of fields) { map.set(f.key.toLowerCase(), f.key); map.set(f.label.trim().toLowerCase(), f.key) }
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(row || {})) {
    const key = map.get(k.trim().toLowerCase())
    if (key && v !== '' && v !== null && v !== undefined) out[key] = v
  }
  return out
}

export { FIELD_TYPES }
