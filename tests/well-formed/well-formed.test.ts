// Requests that carry a text cut in the middle of an emoji must still be accepted.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import axios from 'axios'
import { wellFormedBody, wellFormedFetch, wellFormedJson } from '@/lib/well-formed'

const clean = (v: unknown) => JSON.parse(wellFormedJson(JSON.stringify(v)))

test('half an emoji at the end of a cut text is dropped, the rest stays', () => {
  const text = `${'x'.repeat(99)}🙂 more`
  assert.deepEqual(clean({ body: text.slice(0, 100) }), { body: 'x'.repeat(99) })
  assert.deepEqual(clean({ body: text }), { body: text })
  assert.deepEqual(clean([`a${'🙂'.slice(1)}b`]), ['ab'])
  assert.deepEqual(clean('👨‍👩‍👧 عائلة'), '👨‍👩‍👧 عائلة')
})

test('NUL characters are dropped, other escapes stay', () => {
  assert.equal(clean('a\u0000b'), 'ab')
  assert.equal(clean('a\n\t"b"\u0001\u2028'), 'a\n\t"b"\u0001\u2028')
})

test('a person who types \\ud83d keeps what they typed', () => {
  for (const s of ['\\ud83d', 'C:\\u0000\\new', '\\\\ud83d', `\\${'🙂'.slice(0, 1)}`.slice(0, 1)]) assert.equal(clean(s), s)
  assert.equal(clean(`\\${'🙂'.slice(0, 1)}`), '\\')
})

test('wellFormedFetch repairs JSON bodies and leaves files alone', async () => {
  const seen: Buffer[] = []
  const server = createServer((req, res) => { const parts: Buffer[] = []; req.on('data', c => parts.push(c)); req.on('end', () => { seen.push(Buffer.concat(parts)); res.end('{}') }) })
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  await wellFormedFetch(url, { method: 'POST', body: JSON.stringify({ t: '🙂'.slice(0, 1) }) })
  await wellFormedFetch(url, { method: 'POST', body: new Uint8Array([92, 117, 48, 48, 48, 48]) })
  await wellFormedFetch(url)
  server.close()
  assert.equal(seen[0].toString(), '{"t":""}')
  assert.equal(seen[1].toString(), '\\u0000')
  assert.equal(seen[2].length, 0)
})

test('the same for axios, still sent as JSON', async () => {
  let seen = '', type = ''
  const server = createServer((req, res) => { type = String(req.headers['content-type']); req.on('data', c => { seen += c }); req.on('end', () => { res.setHeader('content-type', 'application/json'); res.end('{"ok":true}') }) })
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const { data } = await axios.post(url, { t: `a${'🙂'.slice(0, 1)}` }, { transformRequest: wellFormedBody, proxy: false })
  server.close()
  assert.deepEqual([seen, data], ['{"t":"a"}', { ok: true }])
  assert.match(type, /^application\/json/)
})
