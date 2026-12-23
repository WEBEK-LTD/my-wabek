// Branches & regions (#98) — server side.
import { supabaseAdmin } from '@/lib/supabase'
import { underLimit, type IbPlan } from '@/lib/insights/plan'
import { activePeople } from '@/lib/team-people'
import { applyAccess, applyCodAccess, codSelect, idsInAccess, type RecordAccess } from '@/lib/governance/scope'
import { selectAll } from '@/lib/reports/server'
import { ENTITY_TABLES, sanitizeBranch, type BranchEntity, type BranchError } from './core'

type DB = ReturnType<typeof supabaseAdmin>
const num = (v: unknown) => { const x = typeof v === 'number' ? v : parseFloat(String(v ?? '')); return Number.isFinite(x) ? x : 0 }

export const BRANCH_COLUMNS = 'id, name, code, region, address, hours, timezone, phone, instance_id, is_active, position, created_at, updated_at'

export class BranchErr extends Error {
  constructor(public code: BranchError | 'plan_limit' | 'not_found' | 'invalid_instance' | 'forbidden' | 'duplicate_code', public extra: Record<string, unknown> = {}) { super(code) }
}

async function checkInstance(db: DB, ownerId: string, instanceId: string | null | undefined) {
  if (!instanceId) return
  const { data } = await db.from('whatsapp_instances').select('id').eq('user_id', ownerId).eq('id', instanceId).maybeSingle()
  if (!data) throw new BranchErr('invalid_instance')
}

export async function listBranches(db: DB, ownerId: string, scope: string[] | null) {
  let q = db.from('crm_branches').select(`${BRANCH_COLUMNS}, members:crm_branch_members(member_id, role)`).eq('user_id', ownerId)
  if (scope) q = q.in('id', scope.length ? scope : ['00000000-0000-0000-0000-000000000000'])
  const { data, error } = await q.order('position').order('name')
  if (error) throw error
  return data || []
}

export async function createBranch(db: DB, ownerId: string, plan: IbPlan, raw: unknown) {
  const v = sanitizeBranch(raw)
  if (!v.ok) throw new BranchErr(v.error)
  const { count } = await db.from('crm_branches').select('id', { count: 'exact', head: true }).eq('user_id', ownerId)
  if (!underLimit(plan.limits.max_branches, count || 0)) throw new BranchErr('plan_limit', { limit: plan.limits.max_branches })
  await checkInstance(db, ownerId, v.values.instance_id)
  const { data, error } = await db.from('crm_branches').insert({ ...v.values, user_id: ownerId, position: count || 0 }).select(BRANCH_COLUMNS).single()
  if (error) { if ((error as { code?: string }).code === '23505') throw new BranchErr('duplicate_code'); throw error }
  return data
}

export async function updateBranch(db: DB, ownerId: string, id: string, raw: unknown) {
  const v = sanitizeBranch(raw, true)
  if (!v.ok) throw new BranchErr(v.error)
  await checkInstance(db, ownerId, v.values.instance_id)
  const { data, error } = await db.from('crm_branches').update({ ...v.values, updated_at: new Date().toISOString() }).eq('id', id).eq('user_id', ownerId).select(BRANCH_COLUMNS).maybeSingle()
  if (error) { if ((error as { code?: string }).code === '23505') throw new BranchErr('duplicate_code'); throw error }
  if (!data) throw new BranchErr('not_found')
  return data
}

/**
 * Replace the team of a branch: [{ member_id, role }]. Only active team members
 * change: someone who left is ignored, and a suspended member keeps the branch,
 * because without one they would see every branch once they are back.
 */
export async function setMembers(db: DB, ownerId: string, branchId: string, members: Array<{ member_id: string; role: 'manager' | 'member' }>) {
  const active = await activePeople(db, ownerId)
  active.delete(ownerId)
  const ids = Array.from(new Set(members.map(m => m.member_id))).filter(id => active.has(id))
  const { data: before, error: readErr } = await db.from('crm_branch_members').select('member_id').eq('user_id', ownerId).eq('branch_id', branchId)
  if (readErr) throw readErr
  const replaced = (before || []).map(r => r.member_id as string).filter(id => active.has(id))
  if (replaced.length) {
    const { error: delErr } = await db.from('crm_branch_members').delete().eq('user_id', ownerId).eq('branch_id', branchId).in('member_id', replaced)
    if (delErr) throw delErr
  }
  if (ids.length) {
    const rows = ids.map(id => ({ user_id: ownerId, branch_id: branchId, member_id: id, role: members.find(m => m.member_id === id)?.role === 'manager' ? 'manager' : 'member' }))
    const { error } = await db.from('crm_branch_members').insert(rows)
    if (error) throw error
  }
}

const ENTITY_ACCESS = { contacts: 'contact', deals: 'deal', orders: 'order', cod_orders: 'cod_order', appointments: 'appointment' } as const

/** Tag rows the person may see with a branch (or clear it; people limited to branches: only with one of theirs). Returns how many rows changed. */
export async function assignBranch(db: DB, ownerId: string, entity: BranchEntity, ids: string[], branchId: string | null, access: RecordAccess) {
  if (access.branches && (!branchId || !access.branches.includes(branchId))) throw new BranchErr('forbidden')
  if (branchId) {
    const { data } = await db.from('crm_branches').select('id').eq('user_id', ownerId).eq('id', branchId).maybeSingle()
    if (!data) throw new BranchErr('not_found')
  }
  const rows = await idsInAccess(access, ENTITY_ACCESS[entity], ids.slice(0, 500))
  if (!rows.length) return 0
  const { data, error } = await db.from(ENTITY_TABLES[entity]).update({ branch_id: branchId }).eq('user_id', ownerId).in('id', rows).select('id')
  if (error) throw error
  return data?.length || 0
}

export interface BranchStats {
  contacts: number; open_deals: number; open_value: number; won_value: number
  orders: number; revenue: number; upcoming: number; no_shows: number; past_appointments: number
  /** Every currency, the account's first. The plain amounts above are the account's currency alone. */
  open_totals: CurrencyAmount[]; won_totals: CurrencyAmount[]; revenue_totals: CurrencyAmount[]
}
export interface CurrencyAmount { currency: string; value: number }

/**
 * Per-branch report for the last `days` days (and a "no branch" bucket):
 * contacts, open deals (count / value), won deals value, orders (count /
 * revenue), upcoming appointments and no-shows in the period. It counts all
 * records the person may see. Shop orders are in `currency` (the shop's own);
 * deals and cash-on-delivery orders keep theirs and are never added across currencies.
 */
export async function branchReport(db: DB, ownerId: string, access: RecordAccess, days = 30, currency = 'USD') {
  const since = new Date(Date.now() - days * 86_400_000).toISOString()
  const nowIso = new Date().toISOString()
  const branches = await selectAll<{ id: string }>(db.from('crm_branches').select('id').eq('user_id', ownerId).order('id'))
  type Counted = { branch: string | null; n: number }
  const contactsOf = async (branch: string | null): Promise<Counted> => {
    const q = applyAccess(db.from('contacts').select('id', { count: 'exact', head: true }).eq('user_id', ownerId), access, 'contact')
    const { count, error } = await (branch ? q.eq('branch_id', branch) : q.is('branch_id', null))
    if (error) throw error
    return { branch, n: count || 0 }
  }
  type R = Record<string, unknown>
  const [contacts, open, won, orders, cod, appts] = await Promise.all([
    Promise.all([null, ...branches.map(b => b.id)].map(contactsOf)),
    selectAll<R>(applyAccess(db.from('crm_deals').select('branch_id, value, currency').eq('user_id', ownerId).eq('status', 'open'), access, 'deal').order('id')),
    selectAll<R>(applyAccess(db.from('crm_deals').select('branch_id, value, currency').eq('user_id', ownerId).eq('status', 'won').gte('closed_at', since), access, 'deal').order('id')),
    selectAll<R>(applyAccess(db.from('commerce_orders').select('branch_id, total, exchange_rate').eq('user_id', ownerId).not('status', 'in', '(cancelled,returned)').gte('created_at', since), access, 'order').order('id')),
    selectAll<R>(applyCodAccess(db.from('crm_orders').select(codSelect('branch_id, total, currency', access)).eq('user_id', ownerId).not('status', 'in', '(cancelled,failed,flagged,no_answer)').gte('created_at', since), access).order('id')),
    selectAll<R>(applyAccess(db.from('appointments').select('branch_id, status, starts_at').eq('user_id', ownerId).gte('starts_at', since), access, 'appointment').order('id')),
  ])

  type Sums = Record<'open' | 'won' | 'revenue', Map<string, number>>
  const by = new Map<string, { s: BranchStats; sums: Sums }>()
  const row = (id: unknown) => {
    const k = id ? String(id) : 'none'
    let r = by.get(k)
    if (!r) {
      r = {
        s: { contacts: 0, open_deals: 0, open_value: 0, won_value: 0, orders: 0, revenue: 0, upcoming: 0, no_shows: 0, past_appointments: 0, open_totals: [], won_totals: [], revenue_totals: [] },
        sums: { open: new Map(), won: new Map(), revenue: new Map() },
      }
      by.set(k, r)
    }
    return r
  }
  const add = (m: Map<string, number>, cur: unknown, v: number) => { const c = String(cur || currency); m.set(c, (m.get(c) || 0) + v) }
  for (const c of contacts) if (c.n) row(c.branch).s.contacts = c.n
  for (const d of open) { const r = row(d.branch_id); r.s.open_deals++; add(r.sums.open, d.currency, num(d.value)) }
  for (const d of won) add(row(d.branch_id).sums.won, d.currency, num(d.value))
  for (const o of orders) { const r = row(o.branch_id); r.s.orders++; add(r.sums.revenue, currency, num(o.total) / (num(o.exchange_rate) || 1)) }
  for (const o of cod) { const r = row(o.branch_id); r.s.orders++; add(r.sums.revenue, o.currency, num(o.total)) }
  for (const a of appts) {
    const { s } = row(a.branch_id)
    const past = Date.parse(String(a.starts_at)) < Date.parse(nowIso)
    if (!past && ['pending', 'confirmed'].includes(String(a.status))) s.upcoming++
    else if (past && ['completed', 'no_show'].includes(String(a.status))) { s.past_appointments++; if (a.status === 'no_show') s.no_shows++ }
  }
  const list = (m: Map<string, number>): CurrencyAmount[] => Array.from(m, ([c, value]) => ({ currency: c, value: Math.round(value * 100) / 100 }))
    .filter(x => x.value).sort((a, b) => Number(b.currency === currency) - Number(a.currency === currency) || b.value - a.value)
  const own = (l: CurrencyAmount[]) => l.find(x => x.currency === currency)?.value || 0
  const out: Record<string, BranchStats> = {}
  by.forEach(({ s, sums }, k) => {
    const [o, w, r] = [list(sums.open), list(sums.won), list(sums.revenue)]
    out[k] = { ...s, open_value: own(o), won_value: own(w), revenue: own(r), open_totals: o, won_totals: w, revenue_totals: r }
  })
  return { days, since, currency, branches: out }
}

export function branchErrorStatus(e: unknown): { status: number; body: Record<string, unknown> } | null {
  if (!(e instanceof BranchErr)) return null
  switch (e.code) {
    case 'plan_limit': return { status: 403, body: { error: 'You have reached the number of branches of your plan.', code: 'plan_limit', ...e.extra, upgrade_required: true } }
    case 'not_found': return { status: 404, body: { error: 'Branch not found', code: 'not_found' } }
    case 'forbidden': return { status: 403, body: { error: 'You can only manage your own branches.', code: 'member_forbidden' } }
    case 'duplicate_code': return { status: 409, body: { error: 'Another branch uses this code.', code: 'duplicate_code' } }
    default: return { status: 400, body: { error: 'Invalid branch', code: e.code } }
  }
}

/** Tag what has no branch yet: contacts / orders by the WhatsApp number they came in on, then deals, appointments, quotes and orders by their customer (SQL branches_autotag). */
export async function autotagBranches(db: DB, ownerId: string): Promise<number> {
  const { data, error } = await db.rpc('branches_autotag', { p_user: ownerId })
  if (error) throw error
  return Number(data) || 0
}

/** Runner: every account with an active branch. */
export async function runBranchAutotag(deadline: number): Promise<{ accounts: number; tagged: number }> {
  const db = supabaseAdmin()
  const rows = await selectAll<{ user_id: string }>(db.from('crm_branches').select('user_id').eq('is_active', true).order('id'))
  let accounts = 0, tagged = 0
  for (const userId of Array.from(new Set(rows.map(r => r.user_id)))) {
    if (Date.now() > deadline) break
    try { tagged += await autotagBranches(db, userId); accounts++ } catch (e) { console.error('[branches] autotag failed:', userId, (e as Error)?.message) }
  }
  return { accounts, tagged }
}
