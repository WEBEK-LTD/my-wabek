// Custom objects (#97) — server side: object types and their records.
import { createHash } from 'crypto'
import { supabaseAdmin } from '@/lib/supabase'
import { underLimit, type IbPlan } from '@/lib/insights/plan'
import { chunks } from '@/lib/contacts-query'
import { IMPORT_BATCH, saveRows, type ImportResult } from '@/lib/import-rows'
import {
  importRowToValues, recordTitle, sanitizeObjectType, validateRecordValues,
  type ObjectField, type ObjectRelations, type ObjectTypeError,
} from './core'

type DB = ReturnType<typeof supabaseAdmin>

export interface ObjectTypeRow {
  id: string; user_id: string; key: string; label: string; label_plural: string; icon: string; description: string | null
  fields: ObjectField[]; primary_field: string; relations: ObjectRelations; source: string; position: number; created_at: string; updated_at: string
}

export class ObjectErr extends Error {
  constructor(public code: ObjectTypeError | 'plan_limit' | 'duplicate_key' | 'not_found' | 'invalid_values' | 'invalid_link', public extra: Record<string, unknown> = {}) { super(code) }
}

export const TYPE_COLUMNS = 'id, user_id, key, label, label_plural, icon, description, fields, primary_field, relations, source, position, created_at, updated_at'
export const RECORD_COLUMNS = 'id, type_id, title, values, contact_id, company_id, deal_id, external_id, created_by, created_at, updated_at, contact:contacts(id, name, phone), company:crm_companies(id, name), deal:crm_deals(id, title)'

export async function listTypes(db: DB, ownerId: string): Promise<Array<ObjectTypeRow & { records_count: number }>> {
  const { data, error } = await db.from('crm_object_types').select(`${TYPE_COLUMNS}, crm_object_records(count)`).eq('user_id', ownerId).order('position').order('created_at')
  if (error) throw error
  return (data || []).map(r => {
    const x = r as unknown as ObjectTypeRow & { crm_object_records?: Array<{ count: number }> }
    const n = x.crm_object_records?.[0]?.count ?? 0
    delete x.crm_object_records
    return { ...x, records_count: n }
  })
}

export async function getType(db: DB, ownerId: string, key: string): Promise<ObjectTypeRow | null> {
  const { data, error } = await db.from('crm_object_types').select(TYPE_COLUMNS).eq('user_id', ownerId).eq('key', key).maybeSingle()
  if (error) throw error
  return data as ObjectTypeRow | null
}

export async function createType(db: DB, ownerId: string, actorId: string | null, plan: IbPlan, raw: unknown, source = 'manual'): Promise<ObjectTypeRow> {
  const v = sanitizeObjectType(raw)
  if (!v.ok) throw new ObjectErr(v.error, v.field ? { field: v.field } : {})
  const { count } = await db.from('crm_object_types').select('id', { count: 'exact', head: true }).eq('user_id', ownerId)
  if (!underLimit(plan.limits.max_custom_objects, count || 0)) throw new ObjectErr('plan_limit', { limit: plan.limits.max_custom_objects })
  const { data, error } = await db.from('crm_object_types').insert({ ...v.values, user_id: ownerId, created_by: actorId, source: String(source).slice(0, 60), position: count || 0 })
    .select(TYPE_COLUMNS).single()
  if (error) {
    if ((error as { code?: string }).code === '23505') throw new ObjectErr('duplicate_key')
    throw error
  }
  return data as ObjectTypeRow
}

export async function updateType(db: DB, ownerId: string, key: string, raw: unknown): Promise<ObjectTypeRow> {
  const v = sanitizeObjectType(raw, true)
  if (!v.ok) throw new ObjectErr(v.error, v.field ? { field: v.field } : {})
  const { data, error } = await db.from('crm_object_types').update({ ...v.values, updated_at: new Date().toISOString() }).eq('user_id', ownerId).eq('key', key).select(TYPE_COLUMNS).maybeSingle()
  if (error) throw error
  if (!data) throw new ObjectErr('not_found')
  return data as ObjectTypeRow
}

/** Links of a record must be rows of this account, and allowed by the type. */
async function checkLinks(db: DB, ownerId: string, type: ObjectTypeRow, raw: Record<string, unknown>) {
  const out: { contact_id?: string | null; company_id?: string | null; deal_id?: string | null } = {}
  const pairs: Array<[keyof ObjectRelations, 'contact_id' | 'company_id' | 'deal_id', string]> = [['contact', 'contact_id', 'contacts'], ['company', 'company_id', 'crm_companies'], ['deal', 'deal_id', 'crm_deals']]
  for (const [rel, col, table] of pairs) {
    if (!Object.prototype.hasOwnProperty.call(raw, col)) continue
    const v = raw[col]
    if (v === null || v === '') { out[col] = null; continue }
    if (!type.relations?.[rel] || typeof v !== 'string') throw new ObjectErr('invalid_link', { field: col })
    const { data } = await db.from(table).select('id').eq('user_id', ownerId).eq('id', v).maybeSingle()
    if (!data) throw new ObjectErr('invalid_link', { field: col })
    out[col] = v
  }
  return out
}

export async function createRecord(db: DB, ownerId: string, actorId: string | null, type: ObjectTypeRow, raw: Record<string, unknown>) {
  const v = validateRecordValues(type.fields, raw.values)
  if (!v.ok) throw new ObjectErr('invalid_values', { errors: v.errors })
  const links = await checkLinks(db, ownerId, type, raw)
  const externalId = typeof raw.external_id === 'string' && raw.external_id.trim() ? raw.external_id.trim().slice(0, 120) : null
  const row = { user_id: ownerId, type_id: type.id, values: v.values, title: recordTitle(type.fields, type.primary_field, v.values), ...links, external_id: externalId, created_by: actorId }
  const { data, error } = externalId
    ? await db.from('crm_object_records').upsert({ ...row, updated_at: new Date().toISOString() }, { onConflict: 'type_id,external_id' }).select(RECORD_COLUMNS).single()
    : await db.from('crm_object_records').insert(row).select(RECORD_COLUMNS).single()
  if (error) throw error
  return data
}

export async function updateRecord(db: DB, ownerId: string, type: ObjectTypeRow, id: string, raw: Record<string, unknown>) {
  const { data: cur, error: curErr } = await db.from('crm_object_records').select('id, values').eq('user_id', ownerId).eq('type_id', type.id).eq('id', id).maybeSingle()
  if (curErr) throw curErr
  if (!cur) throw new ObjectErr('not_found')
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() }
  if (raw.values !== undefined) {
    const v = validateRecordValues(type.fields, raw.values, (cur.values || {}) as Record<string, string>)
    if (!v.ok) throw new ObjectErr('invalid_values', { errors: v.errors })
    patch.values = v.values
    patch.title = recordTitle(type.fields, type.primary_field, v.values)
  }
  Object.assign(patch, await checkLinks(db, ownerId, type, raw))
  const { data, error } = await db.from('crm_object_records').update(patch).eq('id', id).select(RECORD_COLUMNS).single()
  if (error) throw error
  return data
}

export async function listRecords(db: DB, ownerId: string, type: ObjectTypeRow, q: { search?: string; contact?: string; company?: string; deal?: string; from: number; to: number }) {
  let query = db.from('crm_object_records').select(RECORD_COLUMNS, { count: 'exact' }).eq('user_id', ownerId).eq('type_id', type.id)
  const s = (q.search || '').replace(/[%_*\\(),."]/g, ' ').trim()
  if (s) query = query.ilike('title', `%${s}%`)
  if (q.contact) query = query.eq('contact_id', q.contact)
  if (q.company) query = query.eq('company_id', q.company)
  if (q.deal) query = query.eq('deal_id', q.deal)
  const { data, error, count } = await query.order('updated_at', { ascending: false }).order('id').range(q.from, q.to)
  if (error) throw error
  return { records: data || [], total: count || 0 }
}

/** Id of a row of an imported file: the same row of the same file always gets the same one. */
function importedRowId(typeId: string, importKey: string, row: number): string {
  const h = createHash('sha256').update(`${typeId}:${importKey}:${row}`).digest('hex')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`
}

/** Import CSV rows (columns = field keys or labels; optional external_id column upserts). */
export async function importRecords(db: DB, ownerId: string, actorId: string | null, type: ObjectTypeRow, rows: Array<Record<string, unknown>>, opts: { firstRow?: number; importKey?: string } = {}): Promise<ImportResult> {
  const result: ImportResult = { created: 0, updated: 0, skipped: [] }
  const label = (key: string) => type.fields.find(f => f.key === key)?.label
  type Rec = { rows: number[]; data: Record<string, unknown> }
  const refused = (r: Rec) => { for (const row of r.rows) result.skipped.push({ row, error: 'db_error' }); r.rows = [] }
  const table = () => db.from('crm_object_records')
  const numbered = rows.map((r, i) => ({ row: (opts.firstRow || 1) + i, r }))
  for (const batch of chunks(numbered, IMPORT_BATCH)) {
    const plain: Rec[] = []
    const byExternalId = new Map<string, Rec>()
    for (const { row, r } of batch) {
      const values = importRowToValues(type.fields, r)
      if (!Object.keys(values).length) { result.skipped.push({ row, error: 'empty' }); continue }
      const v = validateRecordValues(type.fields, values)
      if (!v.ok) { result.skipped.push({ row, error: v.errors[0].error, field: label(v.errors[0].field) }); continue }
      const ext = String(r.external_id ?? r.id ?? '').trim().slice(0, 120)
      const data = {
        user_id: ownerId, type_id: type.id, values: v.values, title: recordTitle(type.fields, type.primary_field, v.values),
        external_id: ext || null, created_by: actorId, updated_at: new Date().toISOString(),
      }
      if (!ext) { plain.push({ rows: [row], data: opts.importKey ? { id: importedRowId(type.id, opts.importKey, row), ...data } : data }); continue }
      // The last row of an external id wins, as when rows are saved one after the other.
      byExternalId.set(ext, { rows: [...(byExternalId.get(ext)?.rows || []), row], data })
    }

    const added = await saveRows(plain, list => {
      const data = list.map(x => x.data)
      return (opts.importKey ? table().upsert(data, { onConflict: 'id', ignoreDuplicates: true }) : table().insert(data)).select('id')
    }, refused)
    result.created += added.length
    if (opts.importKey) {
      const ids = new Set(added.map(x => x.id))
      for (const x of plain) if (x.rows.length && !ids.has(x.data.id as string)) result.skipped.push({ row: x.rows[0], error: 'already_imported' })
    }

    const withId = Array.from(byExternalId.values())
    const fresh = await saveRows(withId, list => table()
      .upsert(list.map(x => x.data), { onConflict: 'type_id,external_id', ignoreDuplicates: true }).select('external_id'), refused)
    const isNew = new Set(fresh.map(x => x.external_id))
    await saveRows(withId.filter(x => x.rows.length && !isNew.has(x.data.external_id as string)), list => table()
      .upsert(list.map(x => x.data), { onConflict: 'type_id,external_id' }).select('id'), refused)
    result.created += isNew.size
    result.updated += withId.reduce((n, x) => n + x.rows.length, 0) - isNew.size
  }
  result.skipped.sort((a, b) => a.row - b.row)
  return result
}

export function objectErrorStatus(e: unknown): { status: number; body: Record<string, unknown> } | null {
  if (!(e instanceof ObjectErr)) return null
  switch (e.code) {
    case 'plan_limit': return { status: 403, body: { error: 'You have reached the number of custom objects of your plan.', code: 'plan_limit', ...e.extra, upgrade_required: true } }
    case 'duplicate_key': return { status: 409, body: { error: 'An object with this key already exists.', code: 'duplicate_key' } }
    case 'not_found': return { status: 404, body: { error: 'Not found', code: 'not_found' } }
    case 'invalid_values': return { status: 400, body: { error: 'Some values are not valid.', code: 'invalid_values', ...e.extra } }
    case 'invalid_link': return { status: 400, body: { error: 'Linked record not found or not allowed for this object.', code: 'invalid_link', ...e.extra } }
    default: return { status: 400, body: { error: 'Invalid object definition', code: e.code, ...e.extra } }
  }
}
