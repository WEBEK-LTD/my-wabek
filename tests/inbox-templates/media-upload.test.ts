// Chat files sent straight to storage: start → PUT → finish, against an in-memory storage.
import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { NextApiHandler, NextApiRequest, NextApiResponse } from 'next'
import { createClient } from '@supabase/supabase-js'

const OWNER = randomUUID()
const MB = 1024 * 1024
/** "bucket/path" → object */
const objects = new Map<string, { type: string; body: Buffer; at: string }>()
let storage: Server
let upload: NextApiHandler
let permissions: Record<string, string> | null = null // null = the owner
let canMove = true

async function call(body: Record<string, unknown>): Promise<{ status: number; json: Record<string, any> }> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const out = { status: 200, json: {} }
  const res = { status(n: number) { out.status = n; return this }, json(d: object) { out.json = d; return this }, setHeader() { return this }, end() { return this } }
  await upload({ method: 'POST', body, query: {}, headers: {} } as unknown as NextApiRequest, res as unknown as NextApiResponse)
  return out
}
/** What the browser does with the URL it got. */
const put = (url: string, type: string, body: Buffer, at = new Date()) => { objects.set(new URL(url).pathname.split('/upload/sign/')[1], { type, body, at: at.toISOString() }) }
const pdf = (size: number) => Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(size - 9, 32)])
const buckets = () => Array.from(objects.keys()).map(k => k.split('/')[0])

before(async () => {
  storage = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(c as Buffer)
    const data = Buffer.concat(chunks), text = () => data.toString()
    const send = (status: number, d: unknown) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(d)) }
    const path = new URL(req.url!, 'http://x').pathname.replace('/storage/v1/', '')
    if (path.startsWith('bucket')) return send(200, { id: 'x', name: 'x', public: true, file_size_limit: 50 * MB })
    if (path.startsWith('object/upload/sign/')) return send(200, { url: `/${path}?token=t` })
    if (path.startsWith('object/list/')) {
      const dir = `${path.slice(12)}/${JSON.parse(text()).prefix}/`
      return send(200, Array.from(objects).filter(([k]) => k.startsWith(dir)).map(([k, o]) => ({ name: k.slice(dir.length), created_at: o.at, metadata: { size: o.body.length } })))
    }
    if (path === 'object/move') {
      const { bucketId, sourceKey, destinationKey, destinationBucket } = JSON.parse(text())
      const o = objects.get(`${bucketId}/${sourceKey}`)
      if (!o || !canMove) return send(400, { message: 'cannot move' })
      objects.delete(`${bucketId}/${sourceKey}`); objects.set(`${destinationBucket || bucketId}/${destinationKey}`, o)
      return send(200, { message: 'Successfully moved' })
    }
    const name = path.replace(/^object\/(sign\/|public\/)?/, '')
    if (req.method === 'DELETE') { for (const p of JSON.parse(text()).prefixes) objects.delete(`${name}/${p}`); return send(200, []) }
    if (req.method === 'POST' && path.startsWith('object/sign/')) return objects.has(name) ? send(200, { signedURL: `/${path}?token=t` }) : send(400, { message: 'Object not found' })
    if (req.method === 'POST') { objects.set(name, { type: String(req.headers['content-type']), body: data, at: new Date().toISOString() }); return send(200, { Key: name }) }
    const o = objects.get(name)
    if (!o) return send(404, { message: 'Object not found' })
    const range = String(req.headers.range).match(/bytes=0-(\d+)/)
    const part = range ? o.body.subarray(0, Number(range[1]) + 1) : o.body
    res.writeHead(range ? 206 : 200, { 'content-type': o.type, ...(range ? { 'content-range': `bytes 0-${part.length - 1}/${o.body.length}` } : {}) })
    res.end(part)
  })
  await new Promise<void>(r => storage.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${(storage.address() as AddressInfo).port}`
  const client = createClient(url, 'service-role-test', { auth: { persistSession: false } })
  Object.defineProperty(await import('../../lib/supabase'), 'supabaseAdmin', { value: () => client })
  Object.defineProperty(await import('../../lib/auth'), 'requireAuth', {
    value: async () => (permissions ? { userId: OWNER, actualUserId: randomUUID(), memberRole: 'agent', memberPermissions: permissions } : { userId: OWNER }),
  })
  upload = (await import('../../pages/api/whatsapp/media-upload')).default
})
beforeEach(() => { objects.clear(); permissions = null; canMove = true })
after(() => { storage.close(); storage.closeAllConnections() })

const start = (size: number, mime = 'application/pdf') => call({ action: 'start', mime_type: mime, size })
const send = async (mime: string, body: Buffer, stored = mime) => {
  const s = await start(body.length, mime)
  put(s.json.upload_url, stored, body)
  return call({ action: 'finish', upload_id: s.json.upload_id, filename: 'C:\\offer.pdf' })
}

test('a 30 MB document is checked in the private bucket and then public', async () => {
  const s = await start(30 * MB)
  put(s.json.upload_url, 'application/pdf', pdf(30 * MB))
  assert.deepEqual(buckets(), ['wa-incoming'])
  const f = await call({ action: 'finish', upload_id: s.json.upload_id, filename: 'offer.pdf' })
  assert.deepEqual([f.status, f.json.mimeType, f.json.filename, f.json.sizeBytes], [200, 'application/pdf', 'offer.pdf', 30 * MB])
  assert.deepEqual(Array.from(objects.keys()), [`wa-media/${OWNER}/${s.json.upload_id}`])
  assert.ok(f.json.url.endsWith(`/object/public/wa-media/${OWNER}/${s.json.upload_id}`))
  assert.equal((await call({ action: 'finish', upload_id: s.json.upload_id })).json.code, 'upload_missing')
})

test('a storage that cannot move between buckets gets a copy', async () => {
  canMove = false
  const f = await send('application/pdf', pdf(MB))
  assert.equal(f.status, 200)
  assert.deepEqual(buckets(), ['wa-media'])
})

test('refused before the upload, or deleted after it', async () => {
  assert.equal((await start(1, 'text/html')).json.code, 'file_type')
  assert.deepEqual([(await start(16 * MB + 1, 'video/mp4')).json.code, (await start(16 * MB + 1, 'video/mp4')).json.max_mb], ['file_too_large', 16])
  assert.equal((await start(50 * MB + 1)).json.max_mb, 50)
  assert.equal((await start(0)).json.code, 'file_empty')
  assert.equal((await send('application/pdf', Buffer.from('<html><script>1</script></html>'))).json.code, 'file_mismatch')
  assert.equal((await send('application/pdf', pdf(1000), 'text/html')).json.code, 'file_mismatch')
  assert.equal((await send('image/png', Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(100)]), 'application/pdf')).json.code, 'file_mismatch')
  // The browser said 1 KB and sent 17 MB.
  const s = await start(1000, 'image/png')
  put(s.json.upload_url, 'image/png', Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(17 * MB)]))
  assert.equal((await call({ action: 'finish', upload_id: s.json.upload_id })).json.code, 'file_too_large')
  assert.equal(objects.size, 0)
  for (const upload_id of ['../x/y.pdf', 'x.pdf/..', undefined]) assert.equal((await call({ action: 'finish', upload_id })).status, 400)
})

test('files nobody finished are deleted later, and cannot pile up', async () => {
  const s = await start(MB)
  put(s.json.upload_url, 'application/pdf', pdf(MB), new Date(Date.now() - 4 * 3600_000))
  assert.equal((await start(MB)).status, 200)
  assert.equal(objects.size, 0)
  for (let i = 0; i < 5; i++) put((await start(45 * MB)).json.upload_url, 'application/pdf', pdf(45 * MB))
  assert.deepEqual([(await start(MB)).status, (await start(MB)).json.code], [429, 'uploads_busy'])
})

test('members need edit rights on the inbox, channels or campaigns', async () => {
  for (const [p, status] of [[{ inbox: 'view' }, 403], [{ inbox: 'edit' }, 200], [{ inbox: 'none', channels: 'edit' }, 200], [{ campaigns: 'edit' }, 200], [{ contacts: 'edit' }, 403]] as const) {
    permissions = p
    assert.equal((await start(MB)).status, status, JSON.stringify(p))
  }
})
