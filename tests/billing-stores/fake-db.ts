// In-memory stand-in for the parts of the supabase-js query builder used by the
// billing code (select / insert / update / upsert / delete with eq, neq, in, is,
// not, gt, gte, lt, lte, like, ilike, order, limit, range, single, maybeSingle).
// Embedded selects (`plans(name)`) are ignored: rows come back as stored.
// Unknown tables answer like a database without the migration.
import { randomUUID } from 'node:crypto'

export type Row = Record<string, any>
type Filter = (r: Row) => boolean

const likeRe = (pat: string, flags = '') => new RegExp('^' + pat.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*').replace(/_/g, '.') + '$', flags)
const cmp = (a: unknown, b: unknown): number => (a === null || a === undefined ? NaN : String(a) > String(b) ? 1 : String(a) < String(b) ? -1 : 0)

class Query implements PromiseLike<{ data: any; error: any; count?: number }> {
  private filters: Filter[] = []
  private op: 'select' | 'insert' | 'update' | 'upsert' | 'delete' = 'select'
  private payload: Row | Row[] | null = null
  private conflict: string | null = null
  private orderBy: { col: string; asc: boolean } | null = null
  private lim: number | null = null
  private from0 = 0
  private mode: 'many' | 'single' | 'maybe' = 'many'
  private returning = false
  constructor(private db: FakeDb, private table: string) {}

  select(_cols?: string) { if (this.op !== 'select') this.returning = true; return this }
  insert(v: Row | Row[]) { this.op = 'insert'; this.payload = v; return this }
  update(v: Row) { this.op = 'update'; this.payload = v; return this }
  upsert(v: Row | Row[], o?: { onConflict?: string }) { this.op = 'upsert'; this.payload = v; this.conflict = o?.onConflict || 'id'; return this }
  delete() { this.op = 'delete'; return this }
  eq(c: string, v: unknown) { this.filters.push(r => {
    if (Array.isArray(r[c]) && typeof v === 'string' && /^\{.*\}$/.test(v)) return `{${r[c].join(',')}}` === v
    return String(r[c]) === String(v) && r[c] !== undefined && r[c] !== null
  }); return this }
  neq(c: string, v: unknown) { this.filters.push(r => String(r[c]) !== String(v)); return this }
  in(c: string, vs: unknown[]) { this.filters.push(r => vs.map(String).includes(String(r[c]))); return this }
  is(c: string, v: null) { this.filters.push(r => (v === null ? r[c] === null || r[c] === undefined : r[c] === v)); return this }
  not(c: string, op: string, v: unknown) {
    if (op === 'is') this.filters.push(r => !(r[c] === null || r[c] === undefined))
    else if (op === 'like') this.filters.push(r => r[c] !== null && r[c] !== undefined && !likeRe(String(v)).test(String(r[c])))
    else if (op === 'eq') this.filters.push(r => String(r[c]) !== String(v))
    return this
  }
  gt(c: string, v: unknown) { this.filters.push(r => cmp(r[c], v) === 1); return this }
  gte(c: string, v: unknown) { this.filters.push(r => cmp(r[c], v) >= 0 && r[c] != null); return this }
  lt(c: string, v: unknown) { this.filters.push(r => cmp(r[c], v) === -1); return this }
  lte(c: string, v: unknown) { this.filters.push(r => r[c] != null && cmp(r[c], v) <= 0); return this }
  like(c: string, v: string) { this.filters.push(r => r[c] != null && likeRe(v).test(String(r[c]))); return this }
  ilike(c: string, v: string) { this.filters.push(r => r[c] != null && likeRe(v, 'i').test(String(r[c]))); return this }
  order(col: string, o?: { ascending?: boolean }) { this.orderBy = { col, asc: o?.ascending !== false }; return this }
  limit(n: number) { this.lim = n; return this }
  range(a: number, b: number) { this.from0 = a; this.lim = b - a + 1; return this }
  single() { this.mode = 'single'; return this }
  maybeSingle() { this.mode = 'maybe'; return this }

  private run(): { data: any; error: any } {
    const rows = this.db.tables[this.table]
    if (!rows) return { data: null, error: { code: 'PGRST205', message: `Could not find the table 'public.${this.table}' in the schema cache` } }
    if (this.db.failOn?.(this.table, this.op, this.payload)) return { data: null, error: { code: '42703', message: `forced failure on ${this.table}` } }
    const hit = (r: Row) => this.filters.every(f => f(r))
    let out: Row[] = []
    if (this.op === 'select') {
      out = rows.filter(hit)
      if (this.orderBy) { const { col, asc } = this.orderBy; out = [...out].sort((a, b) => (cmp(a[col], b[col]) || 0) * (asc ? 1 : -1)) }
      out = out.slice(this.from0, this.lim === null ? undefined : this.from0 + this.lim)
    } else if (this.op === 'insert') {
      for (const r of [this.payload].flat() as Row[]) {
        const unique = this.db.unique[this.table]
        if (unique && rows.some(x => x[unique] === r[unique])) return { data: null, error: { code: '23505', message: 'duplicate key value' } }
        const row = { id: randomUUID(), created_at: new Date().toISOString(), ...r }
        rows.push(row); out.push(row)
      }
    } else if (this.op === 'update') {
      out = rows.filter(hit)
      for (const r of out) Object.assign(r, this.payload)
    } else if (this.op === 'upsert') {
      for (const r of [this.payload].flat() as Row[]) {
        const key = this.conflict!
        const ex = rows.find(x => x[key] === r[key])
        if (ex) { Object.assign(ex, r); out.push(ex) } else { const row = { id: randomUUID(), created_at: new Date().toISOString(), ...r }; rows.push(row); out.push(row) }
      }
    } else if (this.op === 'delete') {
      out = rows.filter(hit)
      this.db.tables[this.table] = rows.filter(r => !out.includes(r))
    }
    this.db.calls.push(`${this.op} ${this.table}`)
    const copy = out.map(r => ({ ...r }))
    if (this.mode === 'single') return copy.length === 1 ? { data: copy[0], error: null } : { data: null, error: { code: 'PGRST116', message: 'not one row' } }
    if (this.mode === 'maybe') return { data: copy[0] ?? null, error: null }
    return { data: this.op === 'select' || this.returning ? copy : null, error: null }
  }

  then<A = { data: any; error: any }, B = never>(ok?: ((v: { data: any; error: any }) => A | PromiseLike<A>) | null, bad?: ((e: unknown) => B | PromiseLike<B>) | null): PromiseLike<A | B> {
    return Promise.resolve(this.run()).then(ok, bad)
  }
}

export class FakeDb {
  calls: string[] = []
  unique: Record<string, string> = {}
  failOn?: (table: string, op: string, payload: unknown) => boolean
  constructor(public tables: Record<string, Row[]>) {}
  from(table: string) { return new Query(this, table) }
}

export const asDb = (f: FakeDb) => f as unknown as import('@supabase/supabase-js').SupabaseClient
