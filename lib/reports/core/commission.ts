// Commission rules (#43) — validation and maths. Pure.
//   percent  { rate }                                    rate % of each won deal
//   tiered   { mode: 'marginal' | 'flat', tiers: [{ from, rate }] }
//            flat:     the tier reached by the period total applies to all of it
//            marginal: each part of the total earns its own tier's rate (like tax brackets)
//   product  { rate, products: [{ product_id, name, rate? , fixed? }] }
//            items of the deal's accepted quote that match a product (by name)
//            earn that product's rate (or a fixed amount per unit); the rest of
//            the deal value earns `rate`.
import { round2 } from './sales'

export type CommissionKind = 'percent' | 'tiered' | 'product'
export interface Tier { from: number; rate: number }
export interface ProductRule { product_id: string | null; name: string; rate?: number | null; fixed?: number | null }
export interface CommissionRules { rate?: number; mode?: 'marginal' | 'flat'; tiers?: Tier[]; products?: ProductRule[] }
export interface CommissionPlan { id: string; name: string; kind: CommissionKind; rules: CommissionRules; member_ids: string[]; is_active: boolean }

/** Nothing entered is not zero. */
const num = (v: unknown) => (typeof v === 'number' || (typeof v === 'string' && v.trim()) ? Number(v) : NaN)
const pct = (v: unknown): number | null => { const n = num(v); return Number.isFinite(n) && n >= 0 && n <= 100 ? Math.round(n * 1000) / 1000 : null }
const money = (v: unknown): number | null => { const n = num(v); return Number.isFinite(n) && n >= 0 && n <= 1e12 ? round2(n) : null }

/** Clean rules for a kind; returns an error code when unusable. */
export function sanitizeRules(kind: unknown, raw: unknown): { ok: true; kind: CommissionKind; rules: CommissionRules } | { ok: false; error: string } {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  if (kind === 'percent') {
    const rate = pct(r.rate)
    return rate === null ? { ok: false, error: 'invalid_rate' } : { ok: true, kind, rules: { rate } }
  }
  if (kind === 'tiered') {
    const tiers: Tier[] = []
    for (const t of Array.isArray(r.tiers) ? r.tiers.slice(0, 20) : []) {
      const from = money((t as Tier)?.from), rate = pct((t as Tier)?.rate)
      if (from === null || rate === null) return { ok: false, error: 'invalid_tier' }
      tiers.push({ from, rate })
    }
    tiers.sort((a, b) => a.from - b.from)
    if (!tiers.length) return { ok: false, error: 'invalid_tier' }
    if (tiers[0].from !== 0) tiers.unshift({ from: 0, rate: 0 })
    for (let i = 1; i < tiers.length; i++) if (tiers[i].from === tiers[i - 1].from) return { ok: false, error: 'duplicate_tier' }
    return { ok: true, kind, rules: { mode: r.mode === 'flat' ? 'flat' : 'marginal', tiers } }
  }
  if (kind === 'product') {
    const rate = r.rate === undefined || r.rate === null || r.rate === '' ? 0 : pct(r.rate)
    if (rate === null) return { ok: false, error: 'invalid_rate' }
    const products: ProductRule[] = []
    for (const p of Array.isArray(r.products) ? r.products.slice(0, 200) : []) {
      const o = (p || {}) as Record<string, unknown>
      const name = String(o.name || '').trim().slice(0, 200)
      if (!name) return { ok: false, error: 'invalid_product' }
      const hasFixed = o.fixed !== undefined && o.fixed !== null && o.fixed !== ''
      const pr = hasFixed ? null : pct(o.rate)
      const fx = hasFixed ? money(o.fixed) : null
      if (pr === null && fx === null) return { ok: false, error: 'invalid_product' }
      products.push({ product_id: typeof o.product_id === 'string' && o.product_id ? o.product_id.slice(0, 64) : null, name, ...(fx !== null ? { fixed: fx } : { rate: pr }) })
    }
    if (!products.length) return { ok: false, error: 'invalid_product' }
    return { ok: true, kind, rules: { rate, products } }
  }
  return { ok: false, error: 'invalid_kind' }
}

/** The plan for a member: one that names them wins over one for everybody. */
export function planFor(memberId: string, plans: CommissionPlan[]): CommissionPlan | null {
  const active = plans.filter(p => p.is_active)
  return active.find(p => p.member_ids.includes(memberId)) || active.find(p => !p.member_ids.length) || null
}

export interface CommissionLine { id: string; title: string; closed_at: string | null; value: number; items?: { name: string; qty: number; net: number }[] }
export interface StatementLine { id: string; title: string; closed_at: string | null; value: number; commission: number; detail: string; paid_at?: string }
export interface Statement {
  plan_id: string | null; plan_name: string | null; kind: CommissionKind | null; total_value: number; total_commission: number; effective_rate: number | null
  lines: StatementLine[]
  /** The deals that are in no payout yet. */
  open: { count: number; value: number; commission: number }
}

function tierCommission(total: number, tiers: Tier[], mode: 'marginal' | 'flat'): number {
  if (total <= 0 || !tiers.length) return 0
  if (mode === 'flat') {
    let rate = 0
    for (const t of tiers) if (total >= t.from) rate = t.rate
    return total * rate / 100
  }
  let c = 0
  for (let i = 0; i < tiers.length; i++) {
    const lo = tiers[i].from, hi = i + 1 < tiers.length ? tiers[i + 1].from : Infinity
    if (total <= lo) break
    c += (Math.min(total, hi) - lo) * tiers[i].rate / 100
  }
  return c
}

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ')

/**
 * `lines`: deals that are not paid yet. `paid`: deals of the same period that are in
 * a payout; they keep the numbers they were paid with. With tiers the open deals earn
 * what the total of the period earns on top of the part already paid.
 */
export function computeStatement(plan: CommissionPlan | null, lines: CommissionLine[], paid: StatementLine[] = []): Statement {
  const value = round2(lines.reduce((s, l) => s + l.value, 0))
  const paidValue = round2(paid.reduce((s, l) => s + l.value, 0))
  const r = plan?.rules || {}
  let out: StatementLine[]
  if (!plan) {
    out = lines.map(l => ({ id: l.id, title: l.title, closed_at: l.closed_at, value: round2(l.value), commission: 0, detail: '' }))
  } else if (plan.kind === 'percent') {
    const rate = r.rate || 0
    out = lines.map(l => ({ id: l.id, title: l.title, closed_at: l.closed_at, value: round2(l.value), commission: round2(l.value * rate / 100), detail: `${rate}%` }))
  } else if (plan.kind === 'tiered') {
    const earned = (total: number) => tierCommission(total, r.tiers || [], r.mode || 'marginal')
    const c = Math.max(0, earned(paidValue + value) - earned(paidValue))
    // Spread over the deals in proportion to their value; the last line takes the rounding rest.
    let given = 0
    out = lines.map((l, i) => {
      const share = i === lines.length - 1 ? round2(c - given) : round2(value > 0 ? c * l.value / value : 0)
      given += share
      return { id: l.id, title: l.title, closed_at: l.closed_at, value: round2(l.value), commission: share, detail: value > 0 ? `${Math.round((c / value) * 10000) / 100}%` : '0%' }
    })
  } else {
    const rules = new Map((r.products || []).map(p => [norm(p.name), p]))
    const base = r.rate || 0
    out = lines.map(l => {
      let c = 0, matched = 0
      const parts: string[] = []
      for (const it of l.items || []) {
        const p = rules.get(norm(it.name))
        if (!p) continue
        matched += it.net
        if (p.fixed !== undefined && p.fixed !== null) { c += p.fixed * it.qty; parts.push(`${p.name} ${it.qty}×${p.fixed}`) }
        else { c += it.net * (p.rate || 0) / 100; parts.push(`${p.name} ${p.rate}%`) }
      }
      const rest = Math.max(0, l.value - matched)
      c += rest * base / 100
      if (rest > 0 && base) parts.push(`${base}%`)
      return { id: l.id, title: l.title, closed_at: l.closed_at, value: round2(l.value), commission: round2(c), detail: parts.join(' · ') || `${base}%` }
    })
  }
  const commission = round2(out.reduce((s, l) => s + l.commission, 0))
  const total = round2(paidValue + value)
  const tc = round2(commission + paid.reduce((s, l) => s + l.commission, 0))
  return {
    plan_id: plan?.id ?? null, plan_name: plan?.name ?? null, kind: plan?.kind ?? null, total_value: total, total_commission: tc,
    effective_rate: (plan || paid.length) && total > 0 ? Math.round((tc / total) * 10000) / 100 : null,
    lines: paid.length ? [...paid, ...out].sort((a, b) => Date.parse(a.closed_at || '') - Date.parse(b.closed_at || '')) : out,
    open: { count: lines.length, value, commission },
  }
}
