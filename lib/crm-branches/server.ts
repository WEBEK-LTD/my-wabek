// Branches & regions (#98) — server side.
import { supabaseAdmin } from '@/lib/supabase'
import { underLimit, type IbPlan } from '@/lib/insights/plan'
import { activePeople } from '@/lib/team-people'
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

/** Tag rows with a branch (or clear it). Returns how many rows changed. */
export async function assignBranch(db: DB, ownerId: string, entity: BranchEntity, ids: string[], branchId: string | null) {
  if (branchId) {
    const { data } = await db.from('crm_branches').select('id').eq('user_id', ownerId).eq('id', branchId).maybeSingle()
    if (!data) throw new BranchErr('not_found')
  }
  const { data, error } = await db.from(ENTITY_TABLES[entity]).update({ branch_id: branchId }).eq('user_id', ownerId).in('id', ids.slice(0, 500)).select('id')
  if (error) throw error
  return data?.length || 0
}

/**
 * Per-branch report for the last `days` days (and a "no branch" bucket):
 * contacts, open deals (count / value), won deals value, orders (count /
 * revenue in base currency), upcoming appointments and no-shows in the period.
 */
export async function branchReport(db: DB, ownerId: string, scope: string[] | null, days = 30) {
  const since = new Date(Date.now() - days * 86_400_000).toISOString()
  const nowIso = new Date().toISOString()
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const scoped = (q: any): any => (scope ? q.in('branch_id', scope.length ? scope : ['00000000-0000-0000-0000-000000000000']) : q)
  const [contacts, deals, won, orders, cod, appts] = await Promise.all([
    scoped(db.from('contacts').select('branch_id').eq('user_id', ownerId).not('branch_id', 'is', null)).limit(50000),
    scoped(db.from('crm_deals').select('branch_id, value').eq('user_id', ownerId).eq('status', 'open')).limit(20000),
    scoped(db.from('crm_deals').select('branch_id, value').eq('user_id', ownerId).eq('status', 'won').gte('closed_at', since)).limit(20000),
    scoped(db.from('commerce_orders').select('branch_id, total, exchange_rate').eq('user_id', ownerId).not('status', 'in', '(cancelled,returned)').gte('created_at', since)).limit(20000),
    scoped(db.from('crm_orders').select('branch_id, total').eq('user_id', ownerId).not('status', 'in', '(cancelled,failed,flagged,no_answer)').gte('created_at', since)).limit(20000),
    scoped(db.from('appointments').select('branch_id, status, starts_at').eq('user_id', ownerId).gte('starts_at', since)).limit(20000),
  ])
  for (const r of [contacts, deals, won, orders, cod, appts] as Array<{ error: unknown }>) if (r.error) throw r.error
  type Row = { contacts: number; open_deals: number; open_value: number; won_value: number; orders: number; revenue: number; upcoming: number; no_shows: number; past_appointments: number }
  const by = new Map<string, Row>()
  const row = (id: string | null) => { const k = id || 'none'; let r = by.get(k); if (!r) { r = { contacts: 0, open_deals: 0, open_value: 0, won_value: 0, orders: 0, revenue: 0, upcoming: 0, no_shows: 0, past_appointments: 0 }; by.set(k, r) } return r }
  type R = Record<string, unknown>
  for (const c of (contacts.data || []) as R[]) row(c.branch_id as string).contacts++
  for (const d of (deals.data || []) as R[]) { const r = row(d.branch_id as string | null); r.open_deals++; r.open_value += num(d.value) }
  for (const d of (won.data || []) as R[]) row(d.branch_id as string | null).won_value += num(d.value)
  for (const o of (orders.data || []) as R[]) { const r = row(o.branch_id as string | null); r.orders++; r.revenue += num(o.total) / (num(o.exchange_rate) || 1) }
  for (const o of (cod.data || []) as R[]) { const r = row(o.branch_id as string | null); r.orders++; r.revenue += num(o.total) }
  for (const a of (appts.data || []) as R[]) {
    const r = row(a.branch_id as string | null)
    if (String(a.starts_at) >= nowIso && ['pending', 'confirmed'].includes(String(a.status))) r.upcoming++
    else if (String(a.starts_at) < nowIso && ['completed', 'no_show'].includes(String(a.status))) { r.past_appointments++; if (a.status === 'no_show') r.no_shows++ }
  }
  const out: Record<string, Row> = {}
  by.forEach((v, k) => { out[k] = { ...v, open_value: Math.round(v.open_value * 100) / 100, won_value: Math.round(v.won_value * 100) / 100, revenue: Math.round(v.revenue * 100) / 100 } })
  return { days, since, branches: out }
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

/** Tag untagged contacts / orders that came in on a branch's WhatsApp number (SQL branches_autotag). */
export async function autotagBranches(db: DB, ownerId: string): Promise<number> {
  const { data, error } = await db.rpc('branches_autotag', { p_user: ownerId })
  if (error) throw error
  return Number(data) || 0
}

/** Runner: every account with a branch linked to a WhatsApp number. */
export async function runBranchAutotag(deadline: number): Promise<{ accounts: number; tagged: number }> {
  const db = supabaseAdmin()
  const { data, error } = await db.from('crm_branches').select('user_id').not('instance_id', 'is', null).eq('is_active', true).limit(5000)
  if (error) throw error
  let accounts = 0, tagged = 0
  for (const userId of Array.from(new Set((data || []).map(r => r.user_id as string)))) {
    if (Date.now() > deadline) break
    try { tagged += await autotagBranches(db, userId); accounts++ } catch (e) { console.error('[branches] autotag failed:', userId, (e as Error)?.message) }
  }
  return { accounts, tagged }
}
