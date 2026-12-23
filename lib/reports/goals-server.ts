// Sales goals & commissions (#43) — data access. Server-only.
import { rangeBounds } from './core/dates'
import { computeStatement, planFor, sanitizeRules, type CommissionLine, type CommissionPlan, type Statement, type StatementLine } from './core/commission'
import type { Converter } from './core/sales'
import { check, isUuid, people, selectAll, soft, str, type DB, type Money, type Person } from './server'
import { toNumber } from '@/lib/commerce/money'

export interface GoalRow {
  id: string; user_id: string; name: string | null; scope: 'member' | 'team'; member_id: string | null
  metric: 'revenue' | 'deals_won' | 'messages_sent' | 'conversations' | 'new_leads'
  period: string; period_start: string; period_end: string; target: number | string; currency: string | null
  created_at: string
}

export async function loadGoals(db: DB, ownerId: string): Promise<GoalRow[]> {
  return selectAll<GoalRow>(db.from('sales_goals').select('*').eq('user_id', ownerId).order('period_end', { ascending: false }), 5000)
}

/**
 * What a goal is measured in. A revenue target keeps the currency it was set in and is
 * compared in the report currency; without a rate for it (`no_rate`) the goal stays in its
 * own currency and counts the deals of that currency.
 */
export function goalMoney(g: Pick<GoalRow, 'metric' | 'target' | 'currency'>, money: Pick<Money, 'currency' | 'conv' | 'to'>): { target: number; currency: string; conv: Converter; no_rate: boolean } {
  const target = Number(g.target)
  const same = g.metric !== 'revenue' || !g.currency || g.currency === money.currency
  const converted = same ? target : money.conv(target, g.currency!)
  if (converted !== null) return { target: converted, currency: money.currency, conv: money.conv, no_rate: false }
  return { target, currency: g.currency!, conv: money.to(g.currency!), no_rate: true }
}

/**
 * Actual value of each goal over its own period:
 *   revenue / deals_won → won deals closed in the period (deal owner for member goals)
 *   new_leads           → deals created in the period (deal owner)
 *   messages_sent       → replies a person typed (messages.meta.sent_by, no automatic texts)
 *   conversations       → distinct customers a person replied to
 */
export async function goalActuals(db: DB, ownerId: string, goals: GoalRow[], tz: string, money: Pick<Money, 'currency' | 'conv' | 'to'>): Promise<Map<string, number>> {
  const out = new Map<string, number>()
  if (!goals.length) return out
  const bounds = new Map(goals.map(g => [g.id, rangeBounds({ from: g.period_start, to: g.period_end }, tz)]))
  const minFrom = Array.from(bounds.values()).reduce((m, b) => (b.fromIso < m ? b.fromIso : m), '9999')

  const needDeals = goals.some(g => ['revenue', 'deals_won', 'new_leads'].includes(g.metric))
  const deals = needDeals ? await selectAll<{ status: string; value: number; currency: string; owner_member_id: string | null; created_at: string; closed_at: string | null }>(
    db.from('crm_deals').select('status, value, currency, owner_member_id, created_at, closed_at').eq('user_id', ownerId)
      .or(`created_at.gte.${minFrom},closed_at.gte.${minFrom}`).order('id'), 50000) : []
  // Replies and customers per period and person (member_id null = everybody), counted by migration 572.
  const key = (b: { fromIso: string; toIso: string }) => `${b.fromIso}|${b.toIso}`
  const periods = Array.from(new Set(goals.filter(g => g.metric === 'messages_sent' || g.metric === 'conversations').map(g => key(bounds.get(g.id)!))))
  const replies = new Map((periods.length ? await selectAll<{ period: number; member_id: string | null; messages: number; conversations: number }>(
    db.rpc('report_typed_replies', { p_user: ownerId, p_from: periods.map(p => p.split('|')[0]), p_to: periods.map(p => p.split('|')[1]) }).order('period').order('member_id')) : [])
    .map(r => [`${periods[r.period - 1]}|${r.member_id || ''}`, r]))

  for (const g of goals) {
    const b = bounds.get(g.id)!
    const { conv } = goalMoney(g, money)
    const mine = (who: string | null) => g.scope === 'team' || (who || ownerId) === g.member_id
    let v = 0
    if (g.metric === 'revenue' || g.metric === 'deals_won') {
      for (const d of deals) {
        if (d.status !== 'won' || !d.closed_at || d.closed_at < b.fromIso || d.closed_at >= b.toIso || !mine(d.owner_member_id)) continue
        v += g.metric === 'deals_won' ? 1 : conv(toNumber(d.value), d.currency) ?? 0
      }
    } else if (g.metric === 'new_leads') {
      for (const d of deals) if (d.created_at >= b.fromIso && d.created_at < b.toIso && mine(d.owner_member_id)) v++
    } else {
      const r = replies.get(`${key(b)}|${g.scope === 'team' ? '' : g.member_id}`)
      v = Number((g.metric === 'messages_sent' ? r?.messages : r?.conversations) || 0)
    }
    out.set(g.id, Math.round(v * 100) / 100)
  }
  return out
}

export async function loadCommissionPlans(db: DB, ownerId: string): Promise<CommissionPlan[]> {
  const rows = await selectAll<CommissionPlan & { created_at: string }>(db.from('commission_plans').select('id, name, kind, rules, member_ids, is_active, created_at').eq('user_id', ownerId).order('created_at'), 500)
  return rows.map(r => ({ ...r, member_ids: r.member_ids || [], rules: r.rules || {} }))
}

export interface PayoutRow {
  id: string; period_start: string; period_end: string; amount: number; currency: string; note: string | null; paid_at: string; paid_by: string | null
}
export interface MemberStatement extends Statement {
  /** Deals in a currency without an exchange rate, left out of the statement. */
  unconverted: number
  /** Deals won in the period that a payout of another period already covers (won, reopened and won again). */
  paid_elsewhere: number
  /** Payouts with a deal of this period, oldest first. */
  payouts: PayoutRow[]
}

/**
 * The people whose statement of the range can be opened: the team, and whoever is not
 * active or no longer in it but has won deals or a payout in the range. `also`: the person
 * whose statement is open; they stay in the list for a month without anything.
 */
export async function statementPeople(db: DB, ownerId: string, range: { from: string; to: string }, tz: string, also: string): Promise<Person[]> {
  const team = await people(db, ownerId)
  const { fromIso, toIso } = rangeBounds(range, tz)
  const [deals, payouts] = await Promise.all([
    selectAll<{ owner_member_id: string }>(db.from('crm_deals').select('owner_member_id').eq('user_id', ownerId).eq('status', 'won')
      .gte('closed_at', fromIso).lt('closed_at', toIso).not('owner_member_id', 'is', null).order('id'), 20000),
    selectAll<{ member_id: string }>(db.from('commission_payouts').select('member_id').eq('user_id', ownerId)
      .lte('period_start', range.to).gte('period_end', range.from).order('id'), 5000),
  ])
  const inRange = new Set([also, ...deals.map(d => d.owner_member_id), ...payouts.map(p => p.member_id)])
  const gone = Array.from(inRange).filter(id => !team.some(p => p.id === id))
  const names = gone.length ? soft(await db.from('users').select('id, name, email').in('id', gone.slice(0, 200)), [] as { id: string; name: string | null; email: string | null }[]) : []
  return [
    ...team.filter(p => p.active || inRange.has(p.id)),
    ...names.map(u => ({ id: u.id, name: u.name || u.email || '—', email: u.email, role: 'agent' as const, active: false })),
  ]
}

/** Is this person of the team, or was: they own deals here or were paid by it. */
export async function inAccount(db: DB, ownerId: string, id: string): Promise<boolean> {
  if ((await people(db, ownerId)).some(p => p.id === id)) return true
  const had = await Promise.all((['crm_deals', 'commission_payouts'] as const).map(async t =>
    check(await db.from(t).select('id').eq('user_id', ownerId).eq(t === 'crm_deals' ? 'owner_member_id' : 'member_id', id).limit(1))?.length))
  return had.some(Boolean)
}

/**
 * Commission statement of one member for a day range: their won deals closed
 * in the range (deal owner; the owner's own deals have no owner set), with the
 * items of each deal's accepted quote for per-product rules. A deal that is in a
 * payout of the member keeps the numbers it was paid with and is never open again.
 */
export async function memberStatement(db: DB, ownerId: string, memberId: string, range: { from: string; to: string }, tz: string, conv: Converter): Promise<MemberStatement> {
  const { fromIso, toIso } = rangeBounds(range, tz)
  let q = db.from('crm_deals').select('id, title, value, currency, closed_at, owner_member_id').eq('user_id', ownerId).eq('status', 'won')
    .gte('closed_at', fromIso).lt('closed_at', toIso)
  q = memberId === ownerId ? q.or(`owner_member_id.is.null,owner_member_id.eq.${ownerId}`) : q.eq('owner_member_id', memberId)
  const [won, plans, paidRows] = await Promise.all([
    selectAll<{ id: string; title: string; value: number; currency: string; closed_at: string }>(q.order('closed_at').order('id'), 5000),
    loadCommissionPlans(db, ownerId),
    db.from('commission_payouts').select('id, period_start, period_end, amount, currency, note, paid_at, paid_by, lines')
      .eq('user_id', ownerId).eq('member_id', memberId).order('paid_at').order('id').then(r => check(r) as (PayoutRow & { lines: unknown })[]),
  ])

  let unconverted = 0
  const inRange = (at: string | null) => !!at && Date.parse(at) >= Date.parse(fromIso) && Date.parse(at) < Date.parse(toIso)
  const paidIn = new Map<string, boolean>() // deal → is it paid with a line of this period
  const paid: StatementLine[] = []
  const payouts: PayoutRow[] = []
  for (const { lines: stored, ...p } of paidRows || []) {
    const its = (Array.isArray(stored) ? stored : []) as StatementLine[]
    if (its.length ? its.some(l => inRange(l.closed_at)) : p.period_start >= range.from && p.period_end <= range.to) payouts.push({ ...p, amount: toNumber(p.amount) })
    for (const l of its) {
      if (paidIn.has(l.id)) continue // rows from before migration 460 can hold a deal twice: the first payout counts
      paidIn.set(l.id, inRange(l.closed_at))
      if (!inRange(l.closed_at)) continue
      const value = conv(toNumber(l.value), p.currency), commission = conv(toNumber(l.commission), p.currency)
      if (value === null || commission === null) { unconverted++; continue }
      paid.push({ ...l, value, commission, paid_at: p.paid_at })
    }
  }
  const deals = won.filter(d => !paidIn.has(d.id))

  const plan = planFor(memberId, plans)
  const items = new Map<string, { name: string; qty: number; net: number }[]>()
  if (plan?.kind === 'product' && deals.length) {
    for (let i = 0; i < deals.length; i += 300) {
      type QuoteRow = { deal_id: string; items: { name?: string; qty?: number; net?: number }[]; currency: string }
      const quotes = soft((await db.from('quotes').select('deal_id, items, currency, accepted_at').eq('user_id', ownerId).eq('status', 'accepted')
        .in('deal_id', deals.slice(i, i + 300).map(d => d.id)).order('accepted_at', { ascending: false })) as unknown as { data: QuoteRow[] | null; error: unknown }, [])
      for (const qt of quotes) {
        if (items.has(qt.deal_id)) continue // newest accepted quote of the deal
        items.set(qt.deal_id, (Array.isArray(qt.items) ? qt.items : []).map(it => ({
          name: String(it.name || ''), qty: Number(it.qty) || 1, net: conv(toNumber(it.net), qt.currency) ?? 0,
        })))
      }
    }
  }
  const lines: CommissionLine[] = []
  for (const d of deals) {
    const v = conv(toNumber(d.value), d.currency)
    if (v === null) { unconverted++; continue }
    lines.push({ id: d.id, title: d.title, closed_at: d.closed_at, value: v, items: items.get(d.id) })
  }
  return { ...computeStatement(plan, lines, paid), unconverted, paid_elsewhere: won.filter(d => paidIn.get(d.id) === false).length, payouts }
}

/**
 * Validated commission plan body. `current`: the people the saved plan names. They
 * may stay when they left the team: a plan without its last name is one for everyone.
 */
export async function parsePlan(db: DB, ownerId: string, b: Record<string, unknown>, current: string[] = []) {
  const name = str(b.name, 80)
  if (!name) return { error: 'invalid_name' }
  const r = sanitizeRules(b.kind, b.rules)
  if (!r.ok) return { error: r.error }
  const ids = Array.from(new Set((Array.isArray(b.member_ids) ? b.member_ids : []).filter(isUuid))).slice(0, 200)
  if (ids.length) {
    const known = new Set([...(await people(db, ownerId)).map(p => p.id), ...current])
    if (ids.some(id => !known.has(id))) return { error: 'invalid_member' }
  }
  return { name, kind: r.kind, rules: r.rules, member_ids: ids, is_active: b.is_active !== false }
}
