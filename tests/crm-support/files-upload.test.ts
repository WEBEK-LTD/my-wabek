// Customer files sent straight to storage: start → PUT → finish, against an in-memory storage and PostgREST.
import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { NextApiHandler, NextApiRequest, NextApiResponse } from 'next'
import { createClient } from '@supabase/supabase-js'
import { fileMime } from '@/lib/crm-support/file-types'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'

const OWNER = randomUUID()
const CONTACT = randomUUID()
const FOREIGN = randomUUID()
const MB = 1024 * 1024
const tables: Record<string, Row[]> = {
  contacts: [{ id: CONTACT, user_id: OWNER }, { id: FOREIGN, user_id: randomUUID() }],
  contact_files: [],
}
const objects = new Map<string, { type: string; body: Buffer; at: string }>()
let db: FakeDb
let storage: Server
let upload: NextApiHandler
let limitMb = 100

async function call(body: Row): Promise<{ status: number; json: Record<string, any> }> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const out = { status: 200, json: {} }
  const res = { status(n: number) { out.status = n; return this }, json(d: Row) { out.json = d; return this }, setHeader() { return this }, end() { return this } }
  await upload({ method: 'POST', body, query: {}, headers: {} } as unknown as NextApiRequest, res as unknown as NextApiResponse)
  return out
}
/** What the browser does with the URL it got. */
const put = (url: string, type: string, body: Buffer) => { objects.set(new URL(url).pathname.split('/upload/sign/crm-files/')[1], { type, body, at: new Date().toISOString() }) }
const pdf = (size: number) => Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(size - 9, 32)])

before(async () => {
  db = await startFakeDb(tables, { rpc: { contact_files_usage: () => tables.contact_files.reduce((n, f) => n + Number(f.size_bytes), 0) } })
  storage = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(c as Buffer)
    const text = Buffer.concat(chunks).toString()
    const send = (status: number, data: unknown) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)) }
    if (req.url!.startsWith('/rest/')) {
      const r = await fetch(db.url + req.url, { method: req.method, headers: { 'content-type': 'application/json', accept: String(req.headers.accept), prefer: String(req.headers.prefer || '') }, body: text || undefined })
      return send(r.status, await r.json())
    }
    const path = new URL(req.url!, 'http://x').pathname.replace('/storage/v1/', '')
    const key = path.split('crm-files/')[1]
    if (path === 'bucket') return send(200, [{ name: 'crm-files' }])
    if (path.startsWith('object/upload/sign/')) return send(200, { url: `/${path}?token=t` })
    if (path.startsWith('object/list/')) {
      const dir = `${JSON.parse(text).prefix}/`
      return send(200, Array.from(objects).filter(([k]) => k.startsWith(dir)).map(([k, o]) => ({ name: k.slice(dir.length), created_at: o.at, metadata: { size: o.body.length } })))
    }
    if (path === 'object/move') {
      const { sourceKey, destinationKey } = JSON.parse(text)
      const o = objects.get(sourceKey)
      if (!o) return send(404, { message: 'Object not found' })
      objects.delete(sourceKey); objects.set(destinationKey, o)
      return send(200, { message: 'Successfully moved' })
    }
    if (req.method === 'DELETE') { for (const p of JSON.parse(text).prefixes) objects.delete(p); return send(200, []) }
    const o = objects.get(key)
    if (!o) return send(404, { message: 'Object not found' })
    if (req.method === 'POST') return send(200, { signedURL: `/${path}?token=t` })
    const [, end] = String(req.headers.range).match(/bytes=0-(\d+)/)!
    const part = o.body.subarray(0, Number(end) + 1)
    res.writeHead(206, { 'content-type': o.type, 'content-range': `bytes 0-${part.length - 1}/${o.body.length}` })
    res.end(part)
  })
  await new Promise<void>(r => storage.listen(0, '127.0.0.1', r))
  // Other test files of this folder load lib/supabase before there is a URL to read.
  const client = createClient(`http://127.0.0.1:${(storage.address() as AddressInfo).port}`, 'service-role-test', { auth: { persistSession: false } })
  Object.defineProperty(await import('../../lib/supabase'), 'supabaseAdmin', { value: () => client })
  Object.defineProperty(await import('../../lib/crm-support/server'), 'requireCrm', {
    value: async () => ({ user: {}, ownerId: OWNER, actorId: OWNER, plan: { max_file_storage_mb: limitMb } }),
  })
  upload = (await import('../../pages/api/crm/files/upload')).default
})
beforeEach(() => { tables.contact_files.length = 0; objects.clear(); limitMb = 100 })
after(async () => { storage.close(); storage.closeAllConnections(); await db.close() })

const start = (size: number, more: Row = {}) => call({ action: 'start', contact_id: CONTACT, mime_type: 'application/pdf', size, ...more })

test('a 20 MB file is stored, checked and added to the customer', async () => {
  const s = await start(20 * MB)
  assert.equal(s.status, 200)
  put(s.json.upload_url, 'application/pdf', pdf(20 * MB))
  const f = await call({ action: 'finish', contact_id: CONTACT, upload_id: s.json.upload_id, name: 'C:\\scan.pdf' })
  assert.equal(f.status, 201)
  assert.deepEqual([f.json.file.name, f.json.file.size_bytes, f.json.file.mime_type, f.json.file.category], ['scan.pdf', 20 * MB, 'application/pdf', 'document'])
  assert.equal('storage_path' in f.json.file, false)
  assert.deepEqual(Array.from(objects.keys()), [`${OWNER}/${CONTACT}/${s.json.upload_id}`])
  assert.equal(tables.contact_files[0].storage_path, `${OWNER}/${CONTACT}/${s.json.upload_id}`)
  // Asking twice does not add it twice.
  assert.equal((await call({ action: 'finish', contact_id: CONTACT, upload_id: s.json.upload_id, name: 'scan.pdf' })).json.code, 'upload_missing')
  assert.equal(tables.contact_files.length, 1)
})

test('refused before the upload: type, size, another account, full storage', async () => {
  assert.equal((await start(1, { mime_type: 'text/html' })).json.code, 'file_type')
  assert.equal((await start(25 * MB + 1)).json.code, 'file_too_large')
  assert.equal((await start(1, { contact_id: FOREIGN })).status, 404)
  tables.contact_files.push({ size_bytes: 90 * MB })
  assert.equal((await start(11 * MB)).json.code, 'storage_full')
  // A file that is uploaded and not yet added takes room too.
  put((await start(9 * MB)).json.upload_url, 'application/pdf', pdf(9 * MB))
  assert.equal((await start(2 * MB)).json.code, 'storage_full')
})

test('refused and deleted after the upload: other content, other type, too large, no room', async () => {
  const finish = async (type: string, body: Buffer) => {
    const s = await start(1000)
    put(s.json.upload_url, type, body)
    const f = await call({ action: 'finish', contact_id: CONTACT, upload_id: s.json.upload_id, name: 'x.pdf' })
    assert.equal(objects.size, 0)
    return f.json.code
  }
  assert.equal(await finish('application/pdf', Buffer.from('<html><script>1</script></html>')), 'file_type')
  assert.equal(await finish('text/html', pdf(1000)), 'file_type')
  assert.equal(await finish('application/pdf', pdf(25 * MB + 1)), 'file_too_large')
  tables.contact_files.push({ size_bytes: 99 * MB })
  assert.equal(await finish('application/pdf', pdf(2 * MB)), 'storage_full')
  assert.equal(tables.contact_files.length, 1)
  assert.equal((await call({ action: 'finish', contact_id: CONTACT, upload_id: `../${CONTACT}/x.pdf`, name: 'x.pdf' })).status, 400)
})

test('uploads that were never finished are deleted by a later one', async () => {
  const old = `${OWNER}/incoming/${randomUUID()}.pdf`
  objects.set(old, { type: 'application/pdf', body: pdf(99 * MB), at: new Date(Date.now() - 4 * 3600_000).toISOString() })
  assert.equal((await start(5 * MB)).status, 200)
  assert.equal(objects.has(old), false)
})

test('the type of a chosen file comes from its name first', () => {
  assert.equal(fileMime('list.csv', 'application/vnd.ms-excel'), 'text/csv')
  assert.equal(fileMime('IMG_1.HEIC', ''), 'image/heic')
  assert.equal(fileMime('photo.jpeg', 'image/jpeg'), 'image/jpeg')
  assert.equal(fileMime('photo', 'image/png'), 'image/png')
  assert.equal(fileMime('page.html', 'text/html'), null)
})
