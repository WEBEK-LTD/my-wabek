// A tiny in-memory stand-in for PostgREST, enough for the auth-path tests:
// GET with eq / neq / in / is / like / gt / lt / gte / lte filters (also on a JSON
// path such as meta->>rev), order, limit, offset and exact counts, POST (insert, upsert), PATCH (update), DELETE, rpc. Unknown
// tables answer like a database without the migration (PGRST205), so "table
// missing" fallbacks are exercised too.
import { createServer, type Server } from 'node:http'
import { randomUUID } from 'node:crypto'

export type Row = Record<string, unknown>
export interface FakeDb { tables: Record<string, Row[]>; url: string; close: () => Promise<void>; calls: string[] }

/** Supabase answers at most this many rows, also when no limit was asked for. */
const MAX_ROWS = 1000
const RESERVED = new Set(['select', 'order', 'limit', 'offset', 'on_conflict', 'columns', 'or'])

const field = (row: Row, key: string): unknown => {
  return key.split(/->>?/).reduce<unknown>((o, k) => (o as Row | null | undefined)?.[k], row)
}

function match(row: Row, key: string, raw: string): boolean {
  const i = raw.indexOf('.')
  const op = raw.slice(0, i)
  const val = raw.slice(i + 1)
  const v = field(row, key)
  switch (op) {
    case 'eq': return (Array.isArray(v) ? `{${v.join(',')}}` : String(v)) === val
    case 'neq': return String(v) !== val
    case 'in': return val.replace(/^\(|\)$/g, '').split(',').includes(String(v))
    case 'is': return val === 'null' ? v === null || v === undefined : String(v) === val
    case 'like': case 'ilike': return v !== null && v !== undefined && new RegExp(`^${val.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*').replace(/_/g, '.')}$`, op === 'ilike' ? 'is' : 's').test(String(v))
    case 'match': return v !== null && v !== undefined && new RegExp(val).test(String(v))
    case 'gt': return v !== null && v !== undefined && String(v) > val
    case 'lt': return v !== null && v !== undefined && String(v) < val
    case 'gte': return v !== null && v !== undefined && String(v) >= val
    case 'lte': return v !== null && v !== undefined && String(v) <= val
    case 'not': return !match(row, key, val)
    default: return true
  }
}

/** `a.gt.1,and(b.eq.2,c.lt."3")`: true when one of the conditions holds. */
function anyOf(row: Row, list: string): boolean {
  const parts: string[] = []
  let depth = 0, quoted = false, part = ''
  for (const ch of list.replace(/^\(|\)$/g, '')) {
    if (ch === '"') { quoted = !quoted; continue }
    if (!quoted && ch === '(') depth++
    if (!quoted && ch === ')') depth--
    if (ch === ',' && !depth && !quoted) { parts.push(part); part = '' } else part += ch
  }
  parts.push(part)
  return parts.some(p => (p.startsWith('and(') ? p.slice(4, -1).split(',').every(x => anyOf(row, x)) : match(row, p.slice(0, p.indexOf('.')), p.slice(p.indexOf('.') + 1))))
}

export interface FakeDbOptions {
  /** Apply `or=(…)` filters too (they are ignored otherwise). */
  or?: boolean
  /** Database functions by name. */
  rpc?: Record<string, (args: Row) => unknown>
  /** Unique columns per table: a second row answers 409 / 23505. */
  unique?: Record<string, string[]>
  /** Tables that cannot be read or written right now (500). */
  down?: Set<string>
}

export async function startFakeDb(tables: Record<string, Row[]>, opts: FakeDbOptions = {}): Promise<FakeDb> {
  const calls: string[] = []
  const server: Server = createServer(async (req, res) => {
    const u = new URL(req.url || '/', 'http://x')
    const m = u.pathname.match(/^\/rest\/v1\/([a-z_]+)$/)
    const fn = opts.rpc?.[u.pathname.replace('/rest/v1/rpc/', '')]
    let body = ''
    for await (const chunk of req) body += chunk
    calls.push(`${req.method} ${m?.[1] || u.pathname}`)
    const send = (status: number, data: unknown, headers: Record<string, string> = {}) => { res.writeHead(status, { 'Content-Type': 'application/json', ...headers }); res.end(JSON.stringify(data)) }
    if (fn) {
      let r: unknown
      try { r = fn(JSON.parse(body || '{}')) } catch (e) { return send(500, { code: 'XX000', message: (e as Error).message }) }
      return send(200, Array.isArray(r) ? r.slice(0, MAX_ROWS) : r)
    }
    if (!m) return send(404, { message: 'not found' })
    const name = m[1]
    if (opts.down?.has(name)) return send(500, { code: 'XX000', message: 'database error' })
    if (!(name in tables)) return send(404, { code: 'PGRST205', message: `Could not find the table 'public.${name}' in the schema cache` })
    const filters = [...u.searchParams.entries()].filter(([k]) => !RESERVED.has(k))
    const rows = tables[name]
    const either = opts.or ? u.searchParams.getAll('or') : []
    const hit = (r: Row) => filters.every(([k, v]) => match(r, k, v)) && either.every(v => anyOf(r, v))
    const single = String(req.headers.accept || '').includes('vnd.pgrst.object')
    const out = (list: Row[]) => send(200, single ? (list[0] ?? null) : list)
    if (req.method === 'GET' || req.method === 'HEAD') {
      const found = rows.filter(hit)
      const order = (u.searchParams.get('order') || '').split(',').filter(Boolean).map(o => o.split('.'))
      found.sort((a, b) => {
        const [col, dir] = order.find(([c]) => String(field(a, c)) !== String(field(b, c))) || []
        return col ? (String(field(a, col)) < String(field(b, col)) ? -1 : 1) * (dir === 'desc' ? -1 : 1) : 0
      })
      const from = Number(u.searchParams.get('offset') ?? 0)
      const list = found.slice(from, from + Math.min(Number(u.searchParams.get('limit') ?? MAX_ROWS), MAX_ROWS))
      return send(200, single ? (list[0] ?? null) : list, { 'Content-Range': `${from}-${Math.max(from, from + list.length - 1)}/${found.length}` })
    }
    if (req.method === 'POST') {
      const input = JSON.parse(body || '{}')
      const list = (Array.isArray(input) ? input : [input]).map((r: Row) => ({ id: randomUUID(), created_at: new Date().toISOString(), ...r }))
      const prefer = String(req.headers.prefer || '')
      const conflict = prefer.includes('resolution=') ? u.searchParams.get('on_conflict')?.split(',') : null
      const keys = opts.unique?.[name]
      const same = (cols: string[], a: Row, b: Row) => cols.every(c => a[c] != null && a[c] === b[c])
      if (!conflict && keys && list.some((r: Row) => rows.some(x => same(keys, x, r)))) return send(409, { code: '23505', message: 'duplicate key value violates unique constraint' })
      const saved: Row[] = []
      for (const r of list) {
        const existing = conflict && rows.find(x => same(conflict, x, r))
        if (existing && prefer.includes('ignore-duplicates')) continue
        if (existing) Object.assign(existing, r)
        else rows.push(r)
        saved.push(r)
      }
      return out(saved)
    }
    if (req.method === 'PATCH') {
      const patch = JSON.parse(body || '{}')
      const list = rows.filter(hit)
      for (const r of list) Object.assign(r, patch)
      return out(list)
    }
    if (req.method === 'DELETE') {
      const list = rows.filter(hit)
      tables[name] = rows.filter(r => !list.includes(r))
      return out(list)
    }
    return send(405, {})
  })
  await new Promise<void>(r => server.listen(0, '127.0.0.1', () => r()))
  const port = (server.address() as { port: number }).port
  return { tables, url: `http://127.0.0.1:${port}`, calls, close: () => new Promise(r => server.close(() => r())) }
}
