// A tiny in-memory stand-in for PostgREST, enough for the auth-path tests:
// GET with eq / neq / in / is / gt / lt / gte / lte filters, POST (insert),
// PATCH (update), DELETE. Unknown tables answer like a database without the
// migration (PGRST205), so "table missing" fallbacks are exercised too.
import { createServer, type Server } from 'node:http'
import { randomUUID } from 'node:crypto'

export type Row = Record<string, unknown>
export interface FakeDb { tables: Record<string, Row[]>; url: string; close: () => Promise<void>; calls: string[] }

const RESERVED = new Set(['select', 'order', 'limit', 'offset', 'on_conflict', 'columns', 'or'])

function match(row: Row, key: string, raw: string): boolean {
  const i = raw.indexOf('.')
  const op = raw.slice(0, i)
  const val = raw.slice(i + 1)
  const v = row[key]
  switch (op) {
    case 'eq': return String(v) === val
    case 'neq': return String(v) !== val
    case 'in': return val.replace(/^\(|\)$/g, '').split(',').includes(String(v))
    case 'is': return val === 'null' ? v === null || v === undefined : String(v) === val
    case 'gt': return v !== null && v !== undefined && String(v) > val
    case 'lt': return v !== null && v !== undefined && String(v) < val
    case 'gte': return v !== null && v !== undefined && String(v) >= val
    case 'lte': return v !== null && v !== undefined && String(v) <= val
    case 'not': return !match(row, key, val)
    default: return true
  }
}

export async function startFakeDb(tables: Record<string, Row[]>): Promise<FakeDb> {
  const calls: string[] = []
  const server: Server = createServer(async (req, res) => {
    const u = new URL(req.url || '/', 'http://x')
    const m = u.pathname.match(/^\/rest\/v1\/([a-z_]+)$/)
    let body = ''
    for await (const chunk of req) body += chunk
    calls.push(`${req.method} ${m?.[1] || u.pathname}`)
    const send = (status: number, data: unknown) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)) }
    if (!m) return send(404, { message: 'not found' })
    const name = m[1]
    if (!(name in tables)) return send(404, { code: 'PGRST205', message: `Could not find the table 'public.${name}' in the schema cache` })
    const filters = [...u.searchParams.entries()].filter(([k]) => !RESERVED.has(k))
    const rows = tables[name]
    const hit = (r: Row) => filters.every(([k, v]) => match(r, k, v))
    const single = String(req.headers.accept || '').includes('vnd.pgrst.object')
    const out = (list: Row[]) => send(200, single ? (list[0] ?? null) : list)
    if (req.method === 'GET' || req.method === 'HEAD') return out(rows.filter(hit))
    if (req.method === 'POST') {
      const input = JSON.parse(body || '{}')
      const list = (Array.isArray(input) ? input : [input]).map((r: Row) => ({ id: randomUUID(), created_at: new Date().toISOString(), ...r }))
      rows.push(...list)
      return out(list)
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
