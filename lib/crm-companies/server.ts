// Companies / B2B (#96) — server side: CRUD with dedupe by domain, 360°
// roll-ups (contacts, deals, orders, tickets), contact / deal links, import.
import { supabaseAdmin } from '@/lib/supabase'
import { isAccountPerson } from '@/lib/crm/server'
import { underLimit, type IbPlan } from '@/lib/insights/plan'
import { SCOPE_COLUMNS, applyAccess, applyContactAccess, applyScope, type RecordAccess } from '@/lib/governance/scope'
import { visibleRecords } from '@/lib/crm-objects/server'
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

async function checkOwner(db: DB, ownerId: string, values: Partial<CompanyInput>) {
  if (values.owner_id && !(await isAccountPerson(db, ownerId, values.owner_id))) throw new CompanyErr('invalid_owner')
}

/** Create a company. A domain already used by the account → CompanyErr('duplicate_domain', { id }). */
export async function createCompany(db: DB, ownerId: string, actorId: string | null, plan: IbPlan, raw: unknown, source: 'manual' | 'import' | 'api' | 'auto' = 'manual') {
  const v = sanitizeCompany(raw)
  if (!v.ok) throw new CompanyErr(v.error)
  if (!underLimit(plan.limits.max_companies, await countCompanies(db, ownerId))) throw new CompanyErr('plan_limit', { limit: plan.limits.max_companies })
  await checkOwner(db, ownerId, v.values)
  if (v.values.domain) {
    const { data: dup } = await db.from('crm_companies').select('id, name').eq('user_id', ownerId).eq('domain', v.values.domain).maybeSingle()
    if (dup) throw new CompanyErr('duplicate_domain', { id: dup.id, name: dup.name })
  }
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
  await checkOwner(db, ownerId, v.values)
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

/**
 * Import rows (CSV columns or API objects). A row whose domain matches an
 * existing company updates it; a row without domain matches by exact name
 * (case-insensitive). Others are created while the plan allows.
 */
export async function importCompanies(db: DB, ownerId: string, actorId: string | null, plan: IbPlan, rows: Array<Record<string, unknown>>, opts: { mapHeaders?: boolean } = {}) {
  const result = { created: 0, updated: 0, skipped: [] as Array<{ row: number; error: string }> }
  let count = await countCompanies(db, ownerId)
  for (let i = 0; i < rows.length && i < 5000; i++) {
    const input = opts.mapHeaders ? importRowToCompany(rows[i]) : rows[i]
    const v = sanitizeCompany(input)
    if (!v.ok) { result.skipped.push({ row: i + 1, error: v.error }); continue }
    delete v.values.owner_id // owners are set in the dashboard, not by an import
    let existing: { id: string } | null = null
    if (v.values.domain) {
      const { data } = await db.from('crm_companies').select('id').eq('user_id', ownerId).eq('domain', v.values.domain).maybeSingle()
      existing = data as { id: string } | null
    } else {
      const { data } = await db.from('crm_companies').select('id').eq('user_id', ownerId).ilike('name', v.values.name!.replace(/[%_\\]/g, '\\$&')).limit(1)
      existing = (data?.[0] as { id: string }) || null
    }
    if (existing) {
      const patch = Object.fromEntries(Object.entries(v.values).filter(([, x]) => x !== null && x !== undefined && !(Array.isArray(x) && !x.length) && !(typeof x === 'object' && !Array.isArray(x) && !Object.keys(x as object).length)))
      const { error } = await db.from('crm_companies').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', existing.id)
      if (error) result.skipped.push({ row: i + 1, error: 'db_error' }); else result.updated++
      continue
    }
    if (!underLimit(plan.limits.max_companies, count)) { result.skipped.push({ row: i + 1, error: 'plan_limit' }); continue }
    const { error } = await db.from('crm_companies').insert({ ...v.values, user_id: ownerId, created_by: actorId, source: 'import' })
    if (error) result.skipped.push({ row: i + 1, error: (error as { code?: string }).code === '23505' ? 'duplicate_domain' : 'db_error' })
    else { result.created++; count++ }
  }
  return result
}

/* ── 360° ─────────────────────────────────────────────────────────────────── */

/** A company with what belongs to it, as far as the person may see it (record access, branches). */
export async function company360(db: DB, ownerId: string, id: string, access: RecordAccess) {
  const { data: company, error } = await db.from('crm_companies').select(COMPANY_COLUMNS).eq('id', id).eq('user_id', ownerId).maybeSingle()
  if (error) throw error
  if (!company) return null
  const { data: contacts, error: cErr } = await applyAccess(db.from('contacts')
    .select('id, name, phone, email, company_role, lifecycle_stage, lead_score, churn_risk, rfm_segment, created_at')
    .eq('user_id', ownerId).eq('company_id', id), access, 'contact').order('name', { ascending: true, nullsFirst: false }).limit(500)
  if (cErr) throw cErr
  const ids = (contacts || []).map(c => c.id as string)
  const inIds = ids.length ? `(${ids.join(',')})` : null

  // Deals linked to the company or to one of its contacts.
  let dq = applyAccess(db.from('crm_deals').select('id, title, value, currency, status, stage_id, expected_close_date, contact_id, company_id, closed_at, created_at, stage:crm_stages(name, color)')
    .eq('user_id', ownerId), access, 'deal')
  dq = inIds ? dq.or(`company_id.eq.${id},contact_id.in.${inIds}`) : dq.eq('company_id', id)
  const [deals, orders, codOrders, tickets, records, domainSuggestions] = await Promise.all([
    dq.order('created_at', { ascending: false }).limit(200),
    inIds ? applyAccess(db.from('commerce_orders').select('id, number, total, currency, exchange_rate, status, created_at, contact_id').eq('user_id', ownerId).in('contact_id', ids).not('status', 'in', '(cancelled,returned)'), access, 'order').order('created_at', { ascending: false }).limit(200) : Promise.resolve({ data: [] }),
    inIds ? db.from('crm_orders').select('id, order_number, total, currency, status, created_at, contact_id').eq('user_id', ownerId).in('contact_id', ids).not('status', 'in', '(cancelled,failed,flagged,no_answer)').order('created_at', { ascending: false }).limit(200) : Promise.resolve({ data: [] }),
    inIds ? applyScope(db.from('helpdesk_tickets').select('id, number, subject, status, priority, created_at, contact_id').eq('user_id', ownerId).in('contact_id', ids), access.scope, SCOPE_COLUMNS.ticket).order('created_at', { ascending: false }).limit(100) : Promise.resolve({ data: [] }),
    db.from('crm_object_records').select('id, title, type_id, updated_at, type:crm_object_types(key, label, icon)').eq('user_id', ownerId).eq('company_id', id).order('updated_at', { ascending: false }).limit(50),
    company.domain ? applyAccess(db.from('contacts').select('id, name, phone, email').eq('user_id', ownerId).is('company_id', null).ilike('email', `%@${String(company.domain).replace(/[%_\\]/g, '')}`), access, 'contact').limit(20) : Promise.resolve({ data: [] }),
  ])
  let objectRecords = ((records as { data: unknown[] | null }).data || []) as { id: string }[]
  if (access.limited && objectRecords.length) {
    const open = new Set((await visibleRecords(db, ownerId, access, q => q.eq('company_id', id))).map(r => r.id))
    objectRecords = objectRecords.filter(r => open.has(r.id))
  }
  const dealRows = ((deals as { data: unknown[] | null }).data || []) as Array<Record<string, unknown>>
  const orderRows = [
    ...(((orders as { data: unknown[] | null }).data || []) as Array<Record<string, unknown>>).map(o => ({ id: o.id, kind: 'commerce', ref: `#${o.number}`, amount: num(o.total) / (num(o.exchange_rate) || 1), currency: o.currency, status: o.status, created_at: o.created_at, contact_id: o.contact_id })),
    ...(((codOrders as { data: unknown[] | null }).data || []) as Array<Record<string, unknown>>).map(o => ({ id: o.id, kind: 'cod', ref: o.order_number ? `#${o.order_number}` : '', amount: num(o.total), currency: o.currency, status: o.status, created_at: o.created_at, contact_id: o.contact_id })),
  ].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
  const ticketRows = ((tickets as { data: unknown[] | null }).data || []) as Array<Record<string, unknown>>
  const open = dealRows.filter(d => d.status === 'open')
  const won = dealRows.filter(d => d.status === 'won')
  return {
    company,
    contacts: contacts || [],
    deals: dealRows,
    orders: orderRows.slice(0, 50),
    tickets: ticketRows.slice(0, 50),
    records: objectRecords,
    suggestions: (domainSuggestions as { data: unknown[] | null }).data || [],
    rollups: {
      contacts: ids.length,
      open_deals: open.length,
      open_deals_value: open.reduce((s, d) => s + num(d.value), 0),
      won_deals: won.length,
      won_value: won.reduce((s, d) => s + num(d.value), 0),
      orders: orderRows.length,
      orders_value: Math.round(orderRows.reduce((s, o) => s + num(o.amount), 0) * 100) / 100,
      open_tickets: ticketRows.filter(x => !['resolved', 'closed'].includes(String(x.status))).length,
      tickets: ticketRows.length,
      deal_currency: (dealRows[0]?.currency as string) || null,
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
