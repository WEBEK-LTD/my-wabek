// Companies / B2B (#96) — server side: CRUD with dedupe by domain, 360°
// roll-ups (contacts, deals, orders, tickets), contact / deal links, import.
import { supabaseAdmin } from '@/lib/supabase'
import { isAccountPerson } from '@/lib/crm/server'
import { underLimit, type IbPlan } from '@/lib/insights/plan'
import { chunks, runLimited, totalPastEnd } from '@/lib/contacts-query'
import { IMPORT_BATCH, isRowError, saveRows, type DbError, type ImportResult } from '@/lib/import-rows'
import { SCOPE_COLUMNS, applyAccess, applyContactAccess, applyScope, type RecordAccess } from '@/lib/governance/scope'
import { visibleRecords } from '@/lib/crm-objects/server'
import { moneyTotals } from '@/lib/crm-qw/logic'
import { selectAll } from '@/lib/reports/server'
import { importRowToCompany, sanitizeCompany, type CompanyError, type CompanyInput } from './core'

type DB = ReturnType<typeof supabaseAdmin>
const num = (v: unknown) => { const x = typeof v === 'number' ? v : parseFloat(String(v ?? '')); return Number.isFinite(x) ? x : 0 }

export const COMPANY_COLUMNS = 'id, name, domain, industry, size, phone, website, address, owner_id, tags, notes, source, created_at, updated_at'

export class CompanyErr extends Error {
  constructor(public code: CompanyError | 'plan_limit' | 'duplicate_domain' | 'not_found' | 'invalid_owner', public extra: Record<string, unknown> = {}) { super(code) }
}

export async function countCompanies(db: DB, ownerId: string): Promise<number> {
  const { count, error } = await db.from('crm_companies').select('id', { count: 'exact', head: true }).eq('user_id', ownerId)
  if (error) throw error
  return count || 0
}

async function checkOwner(db: DB, ownerId: string, values: Partial<CompanyInput>, companyId?: string) {
  if (!values.owner_id || await isAccountPerson(db, ownerId, values.owner_id)) return
  // A company keeps the owner it has, also one who left the team since.
  const { data } = companyId ? await db.from('crm_companies').select('id').eq('id', companyId).eq('user_id', ownerId).eq('owner_id', values.owner_id).maybeSingle() : { data: null }
  if (!data) throw new CompanyErr('invalid_owner')
}

/** Create a company. A domain already used by the account → CompanyErr('duplicate_domain', { id }). */
export async function createCompany(db: DB, ownerId: string, actorId: string | null, plan: IbPlan, raw: unknown, source: 'manual' | 'import' | 'api' | 'auto' = 'manual') {
  const v = sanitizeCompany(raw)
  if (!v.ok) throw new CompanyErr(v.error)
  await checkOwner(db, ownerId, v.values)
  if (v.values.domain) {
    const { data: dup } = await db.from('crm_companies').select('id, name').eq('user_id', ownerId).eq('domain', v.values.domain).maybeSingle()
    if (dup) throw new CompanyErr('duplicate_domain', { id: dup.id, name: dup.name })
  }
  // After the domain: a company that is already here can be updated at the limit too.
  if (!underLimit(plan.limits.max_companies, await countCompanies(db, ownerId))) throw new CompanyErr('plan_limit', { limit: plan.limits.max_companies })
  const { data, error } = await db.from('crm_companies').insert({ ...v.values, user_id: ownerId, created_by: actorId, source }).select(COMPANY_COLUMNS).single()
  if (error) {
    if ((error as { code?: string }).code === '23505') throw new CompanyErr('duplicate_domain')
    throw error
  }
  return data
}

export async function updateCompany(db: DB, ownerId: string, id: string, raw: unknown) {
  const v = sanitizeCompany(raw, true)
  if (!v.ok) throw new CompanyErr(v.error)
  await checkOwner(db, ownerId, v.values, id)
  if (v.values.domain) {
    const { data: dup } = await db.from('crm_companies').select('id, name').eq('user_id', ownerId).eq('domain', v.values.domain).neq('id', id).maybeSingle()
    if (dup) throw new CompanyErr('duplicate_domain', { id: dup.id, name: dup.name })
  }
  const { data, error } = await db.from('crm_companies').update({ ...v.values, updated_at: new Date().toISOString() })
    .eq('id', id).eq('user_id', ownerId).select(COMPANY_COLUMNS).maybeSingle()
  if (error) throw error
  if (!data) throw new CompanyErr('not_found')
  return data
}

const filled = (values: Partial<CompanyInput>) => Object.fromEntries(Object.entries(values)
  .filter(([, x]) => x !== null && x !== undefined && (typeof x !== 'object' || Object.keys(x).length > 0))) as Partial<CompanyInput>

/**
 * Import rows (CSV columns or API objects). A row whose domain matches an
 * existing company updates it; a row without domain matches by exact name
 * (case-insensitive). Others are created while the plan allows.
 */
export async function importCompanies(db: DB, ownerId: string, actorId: string | null, plan: IbPlan, rows: Array<Record<string, unknown>>, opts: { mapHeaders?: boolean; firstRow?: number } = {}): Promise<ImportResult> {
  const result: ImportResult = { created: 0, updated: 0, skipped: [] }
  let count = await countCompanies(db, ownerId)
  const checked = rows.map((r, i) => ({ row: (opts.firstRow || 1) + i, v: sanitizeCompany(opts.mapHeaders ? importRowToCompany(r) : r) }))
  for (const batch of chunks(checked, IMPORT_BATCH)) {
    const good: Array<{ row: number; values: Partial<CompanyInput> }> = []
    for (const { row, v } of batch) {
      if (!v.ok) { result.skipped.push({ row, error: v.error }); continue }
      delete v.values.owner_id // owners are set in the dashboard, not by an import
      good.push({ row, values: filled(v.values) })
    }
    if (!good.length) continue
    const nameKey = (values: Partial<CompanyInput>) => values.name!.toLowerCase()
    const names = Array.from(new Map(good.filter(g => !g.values.domain).map(g => [nameKey(g.values), g.values.name!])))
    const { data: known, error } = await db.rpc('crm_match_companies', {
      p_user: ownerId, p_domains: good.flatMap(g => g.values.domain || []), p_names: names.map(([, name]) => name),
    })
    if (error) throw error

    // Several rows can be the same company, known before or added by an earlier row: they are written together.
    type Company = { id: string | null; values: Partial<CompanyInput>; rows: number[] }
    const byId = new Map<string, Company>()
    const byDomain = new Map<string, Company>()
    const byName = new Map<string, Company>()
    for (const k of (known || []) as Array<{ id: string; domain: string | null; name_no: number | null }>) {
      const company = byId.get(k.id) || { id: k.id, values: {}, rows: [] }
      byId.set(k.id, company)
      if (k.domain) byDomain.set(k.domain, company)
      if (k.name_no) byName.set(names[k.name_no - 1][0], company)
    }
    const added: Company[] = []
    for (const { row, values } of good) {
      let company = values.domain ? byDomain.get(values.domain) : byName.get(nameKey(values))
      if (!company) {
        if (!underLimit(plan.limits.max_companies, count)) { result.skipped.push({ row, error: 'plan_limit' }); continue }
        count++
        added.push(company = { id: null, values: {}, rows: [] })
      }
      Object.assign(company.values, values)
      company.rows.push(row)
      if (values.domain) byDomain.set(values.domain, company)
      if (!byName.has(nameKey(values))) byName.set(nameKey(values), company)
    }

    const refused = (company: Company, e: DbError) => {
      if (!company.id) count--
      for (const row of company.rows) result.skipped.push({ row, error: e.code === '23505' ? 'duplicate_domain' : 'db_error' })
      company.rows = []
    }
    await saveRows(added, list => db.from('crm_companies').insert(list.map(c => ({
      domain: null, industry: null, size: null, phone: null, website: null, address: {}, tags: [], notes: null,
      ...c.values, user_id: ownerId, created_by: actorId, source: 'import',
    }))).select('id'), refused)
    for (const c of added) if (c.rows.length) { result.created++; result.updated += c.rows.length - 1 }
    await runLimited(Array.from(byId.values()).filter(c => c.rows.length), 10, async c => {
      const { error: failed } = await db.from('crm_companies').update({ ...c.values, updated_at: new Date().toISOString() }).eq('id', c.id!).eq('user_id', ownerId)
      if (failed && !isRowError(failed)) throw failed
      if (failed) refused(c, failed); else result.updated += c.rows.length
    })
  }
  result.skipped.sort((a, b) => a.row - b.row)
  return result
}

/* ── 360° ─────────────────────────────────────────────────────────────────── */

type Row = Record<string, unknown>
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Query = any
const newestFirst = (a: Row, b: Row) => String(b.created_at).localeCompare(String(a.created_at))
const totals = <K extends string>(rows: Array<{ currency?: unknown } & { [k in K]?: unknown }>, amount: K) => moneyTotals(rows.map(r => ({ currency: r.currency as string | null, amount: r[amount] })))

/** A company with what belongs to it, as far as the person may see it (record access, branches). */
export async function company360(db: DB, ownerId: string, id: string, access: RecordAccess) {
  const { data: company, error } = await db.from('crm_companies').select(COMPANY_COLUMNS).eq('id', id).eq('user_id', ownerId).maybeSingle()
  if (error) throw error
  if (!company) return null
  // Read completely: the totals count everything, the lists show the newest.
  const contacts = await selectAll(applyAccess(db.from('contacts')
    .select('id, name, phone, email, company_role, lifecycle_stage, lead_score, churn_risk, rfm_segment, created_at')
    .eq('user_id', ownerId).eq('company_id', id), access, 'contact').order('name', { ascending: true, nullsFirst: false }).order('id'))
  const parts = chunks(contacts.map(c => c.id as string), 200)
  /** Rows of all the contacts, newest first. */
  const ofContacts = async (query: (ids: string[]) => Query) => {
    const rows: Row[] = []
    await runLimited(parts, 4, async ids => { rows.push(...await selectAll<Row>(query(ids).order('created_at', { ascending: false }).order('id'))) })
    return rows.sort(newestFirst)
  }

  // Deals linked to the company or to one of its contacts.
  const dealQuery = () => applyAccess(db.from('crm_deals').select('id, title, value, currency, status, stage_id, expected_close_date, contact_id, company_id, closed_at, created_at, stage:crm_stages(name, color)').eq('user_id', ownerId), access, 'deal')
  const [ownDeals, contactDeals, orders, codOrders, tickets, records, domainSuggestions] = await Promise.all([
    selectAll<Row>(dealQuery().eq('company_id', id).order('created_at', { ascending: false }).order('id')),
    ofContacts(ids => dealQuery().in('contact_id', ids)),
    ofContacts(ids => applyAccess(db.from('commerce_orders').select('id, number, total, currency, base_currency, exchange_rate, status, created_at, contact_id').eq('user_id', ownerId).in('contact_id', ids).not('status', 'in', '(cancelled,returned)'), access, 'order')),
    ofContacts(ids => db.from('crm_orders').select('id, order_number, total, currency, status, created_at, contact_id').eq('user_id', ownerId).in('contact_id', ids).not('status', 'in', '(cancelled,failed,flagged,no_answer)')),
    ofContacts(ids => applyScope(db.from('helpdesk_tickets').select('id, number, subject, status, priority, created_at, contact_id').eq('user_id', ownerId).in('contact_id', ids), access.scope, SCOPE_COLUMNS.ticket)),
    db.from('crm_object_records').select('id, title, type_id, updated_at, type:crm_object_types(key, label, icon)').eq('user_id', ownerId).eq('company_id', id).order('updated_at', { ascending: false }).limit(50),
    company.domain ? applyAccess(db.from('contacts').select('id, name, phone, email').eq('user_id', ownerId).is('company_id', null).ilike('email', `%@${String(company.domain).replace(/[%_\\]/g, '')}`), access, 'contact').limit(20) : Promise.resolve({ data: [], error: null }),
  ])
  for (const r of [records, domainSuggestions]) if (r.error) throw r.error
  let objectRecords = ((records as { data: unknown[] | null }).data || []) as { id: string }[]
  if (access.limited && objectRecords.length) {
    const open = new Set((await visibleRecords(db, ownerId, access, q => q.eq('company_id', id))).map(r => r.id))
    objectRecords = objectRecords.filter(r => open.has(r.id))
  }
  const dealRows = [...ownDeals, ...contactDeals.filter(d => d.company_id !== id)].sort(newestFirst)
  // A shop order counts in the shop's own currency, which its rate leads to.
  const orderRows = [
    ...orders.map(o => ({ id: o.id, kind: 'commerce', ref: `#${o.number}`, amount: num(o.total) / (num(o.exchange_rate) || 1), currency: (o.base_currency || o.currency) as string | null, status: o.status, created_at: o.created_at, contact_id: o.contact_id })),
    ...codOrders.map(o => ({ id: o.id, kind: 'cod', ref: o.order_number ? `#${o.order_number}` : '', amount: num(o.total), currency: o.currency as string | null, status: o.status, created_at: o.created_at, contact_id: o.contact_id })),
  ].sort(newestFirst)
  const open = dealRows.filter(d => d.status === 'open')
  const won = dealRows.filter(d => d.status === 'won')
  return {
    company,
    contacts: contacts.slice(0, 500),
    deals: dealRows.slice(0, 200),
    orders: orderRows.slice(0, 50),
    tickets: tickets.slice(0, 50),
    records: objectRecords,
    suggestions: domainSuggestions.data || [],
    rollups: {
      contacts: contacts.length,
      open_deals: open.length,
      open_deals_value: open.reduce((s, d) => s + num(d.value), 0),
      won_deals: won.length,
      won_value: won.reduce((s, d) => s + num(d.value), 0),
      orders: orderRows.length,
      orders_value: Math.round(orderRows.reduce((s, o) => s + num(o.amount), 0) * 100) / 100,
      open_tickets: tickets.filter(x => !['resolved', 'closed'].includes(String(x.status))).length,
      tickets: tickets.length,
      deal_currency: (dealRows[0]?.currency as string) || null,
      // One total per currency: the sums above add them up as they are.
      open_totals: totals(open, 'value'),
      won_totals: totals(won, 'value'),
      orders_totals: totals(orderRows, 'amount'),
    },
  }
}

// Linking and unlinking only touch contacts and deals of the person's own lists.

/** Put contacts in a company (with a role). Returns how many changed. */
export async function linkContacts(db: DB, ownerId: string, companyId: string, contactIds: string[], role: string | null, access: RecordAccess) {
  const { data, error } = await applyAccess(db.from('contacts').update({ company_id: companyId, company_role: role ? role.trim().slice(0, 80) || null : null, updated_at: new Date().toISOString() })
    .eq('user_id', ownerId).in('id', contactIds.slice(0, 500)), access, 'contact').select('id')
  if (error) throw error
  return data?.length || 0
}

export async function setContactRole(db: DB, ownerId: string, companyId: string, contactId: string, role: string | null, access: RecordAccess) {
  const { error } = await applyAccess(db.from('contacts').update({ company_role: role ? role.trim().slice(0, 80) || null : null }).eq('user_id', ownerId).eq('company_id', companyId).eq('id', contactId), access, 'contact')
  if (error) throw error
}

export async function unlinkContact(db: DB, ownerId: string, companyId: string, contactId: string, access: RecordAccess) {
  const { error } = await applyAccess(db.from('contacts').update({ company_id: null, company_role: null }).eq('user_id', ownerId).eq('company_id', companyId).eq('id', contactId), access, 'contact')
  if (error) throw error
}

export async function setDealCompany(db: DB, ownerId: string, dealId: string, companyId: string | null, access: RecordAccess) {
  const { data, error } = await applyAccess(db.from('crm_deals').update({ company_id: companyId, updated_at: new Date().toISOString() }).eq('user_id', ownerId).eq('id', dealId), access, 'deal').select('id').maybeSingle()
  if (error) throw error
  return !!data
}

/** Company list with counts (of the contacts and deals the person may see). */
export async function listCompanies(db: DB, ownerId: string, q: { search?: string; industry?: string; size?: string; owner?: string; sort?: string; from: number; to: number }, access: RecordAccess) {
  let query = applyAccess(applyContactAccess(
    db.from('crm_companies').select(`${COMPANY_COLUMNS}, contacts(count), crm_deals(count)`, { count: 'exact' }).eq('user_id', ownerId), access), access, 'deal', '', 'crm_deals')
  const s = (q.search || '').replace(/[%_*\\(),."]/g, ' ').trim()
  if (s) query = query.or(`name.ilike.%${s}%,domain.ilike.%${s}%,industry.ilike.%${s}%`)
  if (q.industry) query = query.eq('industry', q.industry)
  if (q.size) query = query.eq('size', q.size)
  if (q.owner === 'none') query = query.is('owner_id', null)
  else if (q.owner) query = query.eq('owner_id', q.owner)
  query = q.sort === 'name' ? query.order('name', { ascending: true }) : q.sort === 'created' ? query.order('created_at', { ascending: false }) : query.order('updated_at', { ascending: false })
  const { data, error, count } = await query.order('id').range(q.from, q.to)
  const past = totalPastEnd(error)
  if (past !== null) return { companies: [], total: past }
  if (error) throw error
  return {
    companies: (data || []).map(r => {
      const x = r as Record<string, unknown>
      const c = (x.contacts as Array<{ count: number }> | undefined)?.[0]?.count ?? 0
      const d = (x.crm_deals as Array<{ count: number }> | undefined)?.[0]?.count ?? 0
      delete x.contacts; delete x.crm_deals
      return { ...x, contacts_count: c, deals_count: d }
    }),
    total: count || 0,
  }
}

/** CompanyErr → JSON answer; other errors are rethrown. */
export function companyErrorStatus(e: unknown): { status: number; body: Record<string, unknown> } | null {
  if (!(e instanceof CompanyErr)) return null
  switch (e.code) {
    case 'plan_limit': return { status: 403, body: { error: 'You have reached the number of companies of your plan.', code: 'plan_limit', ...e.extra, upgrade_required: true } }
    case 'duplicate_domain': return { status: 409, body: { error: 'A company with this domain already exists.', code: 'duplicate_domain', existing: e.extra } }
    case 'not_found': return { status: 404, body: { error: 'Company not found', code: 'not_found' } }
    case 'invalid_owner': return { status: 400, body: { error: 'The owner must be a person of this account.', code: 'invalid_owner' } }
    default: return { status: 400, body: { error: 'Invalid company', code: e.code } }
  }
}
