// Custom objects (#97) — server side: object types and their records.
import { supabaseAdmin } from '@/lib/supabase'
import { underLimit, type IbPlan } from '@/lib/insights/plan'
import { FULL_ACCESS, applyAccess, applyContactAccess, hiddenLink, recordVisible, type RecordAccess } from '@/lib/governance/scope'
import { selectAll } from '@/lib/reports/server'
import {
  importRowToValues, recordTitle, sanitizeObjectType, validateRecordValues,
  type ObjectField, type ObjectRelations, type ObjectTypeError, type RecordError,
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

/**
 * Records a limited person may see, newest first: one linked to a customer or
 * a deal they may not see is left out, one without such a link is not. A link
 * can be empty, so this is decided after reading. `customerOpen`: the filter
 * names one customer who is already checked.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function visibleRecords(db: DB, ownerId: string, access: RecordAccess, where: (q: any) => any, customerOpen = false): Promise<{ id: string; type_id: string }[]> {
  const q = where(db.from('crm_object_records').select('id, type_id, contact_id, deal_id, contact:contacts(id), deal:crm_deals(id)').eq('user_id', ownerId))
  const rows = await selectAll<{ id: string; type_id: string; contact_id: string | null; deal_id: string | null; contact: unknown; deal: unknown }>(
    applyAccess(applyContactAccess(q, access, 'contact'), access, 'deal', '', 'deal').order('updated_at', { ascending: false }).order('id'))
  return rows.filter(r => (!r.contact_id || r.contact || customerOpen) && (!r.deal_id || r.deal))
}

export async function listTypes(db: DB, ownerId: string, access: RecordAccess = FULL_ACCESS): Promise<Array<ObjectTypeRow & { records_count: number }>> {
  const { data, error } = await db.from('crm_object_types').select(`${TYPE_COLUMNS}, crm_object_records(count)`).eq('user_id', ownerId).order('position').order('created_at')
  if (error) throw error
  const visible = access.limited ? await visibleRecords(db, ownerId, access, q => q) : null
  return (data || []).map(r => {
    const x = r as unknown as ObjectTypeRow & { crm_object_records?: Array<{ count: number }> }
    const n = visible ? visible.filter(v => v.type_id === x.id).length : x.crm_object_records?.[0]?.count ?? 0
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

/** Links of a record must be rows of this account that are open to the caller, and allowed by the type. */
async function checkLinks(db: DB, ownerId: string, type: ObjectTypeRow, raw: Record<string, unknown>, access: RecordAccess) {
  const out: { contact_id?: string | null; company_id?: string | null; deal_id?: string | null } = {}
  const pairs: Array<[keyof ObjectRelations, 'contact_id' | 'company_id' | 'deal_id', string]> = [['contact', 'contact_id', 'contacts'], ['company', 'company_id', 'crm_companies'], ['deal', 'deal_id', 'crm_deals']]
  for (const [rel, col, table] of pairs) {
    if (!Object.prototype.hasOwnProperty.call(raw, col)) continue
    const v = raw[col]
    if (v === null || v === '') { out[col] = null; continue }
    if (!type.relations?.[rel] || typeof v !== 'string') throw new ObjectErr('invalid_link', { field: col })
    const { data } = await db.from(table).select('id').eq('user_id', ownerId).eq('id', v).maybeSingle()
    if (!data || (rel !== 'company' && !(await recordVisible(access, rel, v)))) throw new ObjectErr('invalid_link', { field: col })
    out[col] = v
  }
  return out
}

/** `access`: who creates it (without it: the account itself). */
export async function createRecord(db: DB, ownerId: string, actorId: string | null, type: ObjectTypeRow, raw: Record<string, unknown>, access: RecordAccess = FULL_ACCESS) {
  const v = validateRecordValues(type.fields, raw.values)
  if (!v.ok) throw new ObjectErr('invalid_values', { errors: v.errors })
  const links = await checkLinks(db, ownerId, type, raw, access)
  const externalId = typeof raw.external_id === 'string' && raw.external_id.trim() ? raw.external_id.trim().slice(0, 120) : null
  if (externalId && access.limited) {
    const { data: cur } = await db.from('crm_object_records').select('contact_id, deal_id').eq('type_id', type.id).eq('external_id', externalId).maybeSingle()
    if (cur && await hiddenLink(access, { contact: cur.contact_id, deal: cur.deal_id })) throw new ObjectErr('not_found')
  }
  const row = { user_id: ownerId, type_id: type.id, values: v.values, title: recordTitle(type.fields, type.primary_field, v.values), ...links, external_id: externalId, created_by: actorId }
  const { data, error } = externalId
    ? await db.from('crm_object_records').upsert({ ...row, updated_at: new Date().toISOString() }, { onConflict: 'type_id,external_id' }).select(RECORD_COLUMNS).single()
    : await db.from('crm_object_records').insert(row).select(RECORD_COLUMNS).single()
  if (error) throw error
  return data
}

/** One record, or null when there is none or its customer or deal is not open to the caller. */
export async function getRecord(db: DB, ownerId: string, type: ObjectTypeRow, id: string, access: RecordAccess) {
  const { data, error } = await db.from('crm_object_records').select(RECORD_COLUMNS).eq('user_id', ownerId).eq('type_id', type.id).eq('id', id).maybeSingle()
  if (error) throw error
  return data && !(await hiddenLink(access, { contact: data.contact_id, deal: data.deal_id })) ? data : null
}

export async function updateRecord(db: DB, ownerId: string, type: ObjectTypeRow, id: string, raw: Record<string, unknown>, access: RecordAccess) {
  const cur = await getRecord(db, ownerId, type, id, access)
  if (!cur) throw new ObjectErr('not_found')
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() }
  if (raw.values !== undefined) {
    const v = validateRecordValues(type.fields, raw.values, (cur.values || {}) as Record<string, string>)
    if (!v.ok) throw new ObjectErr('invalid_values', { errors: v.errors })
    patch.values = v.values
    patch.title = recordTitle(type.fields, type.primary_field, v.values)
  }
  Object.assign(patch, await checkLinks(db, ownerId, type, raw, access))
  const { data, error } = await db.from('crm_object_records').update(patch).eq('id', id).select(RECORD_COLUMNS).single()
  if (error) throw error
  return data
}

export async function listRecords(db: DB, ownerId: string, type: ObjectTypeRow, q: { search?: string; contact?: string; company?: string; deal?: string; from: number; to: number }, access: RecordAccess) {
  const s = (q.search || '').replace(/[%_*\\(),."]/g, ' ').trim()
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const filters = (query: any) => {
    query = query.eq('type_id', type.id)
    if (s) query = query.ilike('title', `%${s}%`)
    if (q.contact) query = query.eq('contact_id', q.contact)
    if (q.company) query = query.eq('company_id', q.company)
    if (q.deal) query = query.eq('deal_id', q.deal)
    return query
  }
  const read = () => db.from('crm_object_records').select(RECORD_COLUMNS, { count: 'exact' }).eq('user_id', ownerId)
  if (access.limited) {
    if (q.contact && !(await recordVisible(access, 'contact', q.contact))) return { records: [], total: 0 }
    const visible = await visibleRecords(db, ownerId, access, filters, !!q.contact)
    const ids = visible.slice(q.from, q.to + 1).map(r => r.id)
    const { data, error } = await read().in('id', ids).order('updated_at', { ascending: false }).order('id')
    if (error) throw error
    return { records: data || [], total: visible.length }
  }
  const { data, error, count } = await (filters(read()) as ReturnType<typeof read>).order('updated_at', { ascending: false }).order('id').range(q.from, q.to)
  if (error) throw error
  return { records: data || [], total: count || 0 }
}

/** Import CSV rows (columns = field keys or labels; optional external_id column upserts). */
export async function importRecords(db: DB, ownerId: string, actorId: string | null, type: ObjectTypeRow, rows: Array<Record<string, unknown>>, access: RecordAccess) {
  const result = { created: 0, updated: 0, skipped: [] as Array<{ row: number; error: string }> }
  for (let i = 0; i < rows.length && i < 5000; i++) {
    const r = rows[i]
    const ext = String(r.external_id ?? r.id ?? '').trim() || null
    try {
      let existed = false
      if (ext) {
        const { data } = await db.from('crm_object_records').select('id').eq('type_id', type.id).eq('external_id', ext).maybeSingle()
        existed = !!data
      }
      await createRecord(db, ownerId, actorId, type, { values: importRowToValues(type.fields, r), ...(ext ? { external_id: ext } : {}) }, access)
      if (existed) result.updated++; else result.created++
    } catch (e) {
      result.skipped.push({ row: i + 1, error: e instanceof ObjectErr ? (e.code === 'invalid_values' ? ((e.extra.errors as RecordError[])?.[0]?.error || 'invalid_values') : e.code) : 'db_error' })
    }
  }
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
