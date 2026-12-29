// WABEK on its own database server: which server is used, and requests with an
// address too long for the web server in front of it (lib/db-server.ts and
// db-server/long-requests.js, both ends together).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { createClient } from '@supabase/supabase-js'
import { dbServer, ownDbFetch } from '../../lib/db-server'
import { createLongRequests } from '../../db-server/long-requests'

const SUPABASE = { NEXT_PUBLIC_SUPABASE_DATABASE_URL: 'https://old.example', SUPABASE_SERVICE_ROLE_KEY: 'old' }

test('our own server only with both settings, else the Supabase project', () => {
  assert.deepEqual(dbServer(SUPABASE), { url: 'https://old.example', key: 'old', own: false })
  assert.deepEqual(dbServer({ ...SUPABASE, WABEK_DB_URL: 'https://db.example/' }), { url: 'https://old.example', key: 'old', own: false })
  assert.deepEqual(dbServer({ ...SUPABASE, WABEK_DB_URL: ' https://db.example/ ', WABEK_DB_KEY: 'new ' }), { url: 'https://db.example', key: 'new', own: true })
})

type Seen = { method: string; url: string; body: string; headers: http.IncomingHttpHeaders }
const listen = (s: http.Server) => new Promise<number>(r => s.listen(0, '127.0.0.1', () => r((s.address() as AddressInfo).port)))

/** PostgREST, the part that puts long requests back, and a front that refuses addresses over 8 KB. */
async function servers(run: (url: string, seen: Seen[], longest: () => number) => Promise<void>) {
  const seen: Seen[] = []; let longest = 0
  // PostgREST itself takes addresses up to about 50 KB.
  const rest = http.createServer({ maxHeaderSize: 50_000 }, (req, res) => {
    let body = ''; req.on('data', d => { body += d }).on('end', () => {
      seen.push({ method: req.method!, url: req.url!, body, headers: req.headers })
      res.writeHead(req.method === 'POST' ? 201 : 200, { 'content-type': 'application/json', 'content-range': '0-0/7', 'content-location': req.url! })
      res.end(req.method === 'HEAD' ? '' : '[{"id":"مرحبا"}]')
    })
  })
  const restPort = await listen(rest), long = createLongRequests({ port: restPort }), longPort = await listen(long)
  const front = http.createServer((req, res) => {
    longest = Math.max(longest, req.url!.length)
    if (req.url!.length > 8192) { res.writeHead(414); return void res.end() }
    const to = http.request({ host: '127.0.0.1', port: req.headers['x-wabek-long'] ? longPort : restPort, method: req.method, path: req.url!.replace('/rest/v1', ''), headers: req.headers }, from => {
      if (JSON.stringify(from.headers).length > 8192) { res.writeHead(500); return void res.end() }
      res.writeHead(from.statusCode!, from.headers); from.pipe(res) })
    req.pipe(to)
  })
  const url = `http://127.0.0.1:${await listen(front)}`
  try { await run(url, seen, () => longest) } finally { for (const s of [front, long, rest]) { s.closeAllConnections(); s.close() } }
}

const ids = Array.from({ length: 600 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`)
const client = (url: string, f: typeof fetch) => createClient(url, 'key', { auth: { persistSession: false }, global: { fetch: f } })

test('a long list reaches the database exactly as without our server in between', async () => {
  await servers(async (url, seen, longest) => {
    const db = client(url, ownDbFetch)
    const read = () => db.from('contacts').select('id, name', { count: 'exact' }).in('id', ids).ilike('name', '%عمر & "co"%').order('id').range(0, 9)
    const r = await read()
    assert.equal(r.error, null); assert.deepEqual(r.data, [{ id: 'مرحبا' }]); assert.equal(r.count, 7)
    assert.ok(longest() < 8192)

    // What supabase-js would have sent by itself.
    let plain: { url: string; init: RequestInit } | undefined
    await client(url, (async (u: string, init: RequestInit) => { plain = { url: String(u), init }; return new Response('[]') }) as any)
      .from('contacts').select('id, name', { count: 'exact' }).in('id', ids).ilike('name', '%عمر & "co"%').order('id').range(0, 9)
    assert.equal(seen[0].url, plain!.url.slice(url.length).replace('/rest/v1', ''))
    assert.equal(seen[0].method, 'GET'); assert.equal(seen[0].body, '')
    assert.equal(seen[0].headers.apikey, 'key'); assert.match(String(seen[0].headers.prefer), /count=exact/)
    assert.equal(seen[0].headers['x-wabek-long'], undefined)
  })
})

test('long updates, deletes and counts keep their method and body', async () => {
  await servers(async (url, seen) => {
    const db = client(url, ownDbFetch)
    assert.equal((await db.from('contacts').update({ name: 'سارة 😀' }).in('id', ids).select('id')).error, null)
    assert.equal((await db.from('contacts').delete().in('id', ids)).error, null)
    assert.equal((await db.from('contacts').select('id', { count: 'exact', head: true }).in('id', ids)).count, 7)
    assert.deepEqual(seen.map(s => s.method), ['PATCH', 'DELETE', 'HEAD'])
    assert.deepEqual(JSON.parse(seen[0].body), { name: 'سارة 😀' }); assert.equal(seen[1].body, '')
  })
})

test('short requests and files go as they are', async () => {
  await servers(async (url, seen) => {
    await client(url, ownDbFetch).from('contacts').select('id').eq('id', '1')
    assert.equal(seen[0].method, 'GET'); assert.equal(seen[0].headers['x-wabek-long'], undefined)
  })
})

test('the server part takes nothing but long requests', async () => {
  const s = createLongRequests({ port: 1 }), port = await listen(s), at = `http://127.0.0.1:${port}/contacts`
  const post = (method: string, body: string) => fetch(at, { method: 'POST', headers: { 'x-wabek-long': method }, body }).then(r => r.status)
  try {
    assert.equal((await fetch(at)).status, 400)
    assert.equal(await post('CONNECT', '{"query":"a=1","body":null}'), 400)
    assert.equal(await post('GET', 'no json'), 400)
    assert.equal(await post('GET', '{"query":"a=1 HTTP/1.1\\r\\nx: y","body":null}'), 400)
    assert.equal(await post('GET', '{"query":"a=1","body":null}'), 502)
  } finally { s.closeAllConnections(); s.close() }
})
