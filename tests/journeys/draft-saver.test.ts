import { test } from 'node:test'
import assert from 'node:assert/strict'
import { draftSaver } from '@/lib/journeys/draft-saver'
import { formatFields, parseFields, parseTags } from '@/lib/journeys/sandbox-types'

test('a change made while the draft is being saved is saved as well', async () => {
  const sent: string[] = []
  let answer: () => void = () => {}
  const s = draftSaver('a', d => { sent.push(d); return new Promise<void>(ok => { answer = ok }) })
  s.set('ab')
  const done = s.flush()
  s.set('abc')
  assert.equal(s.flush(), done, 'one request at a time')
  answer()
  await new Promise(ok => setTimeout(ok))
  assert.equal(s.dirty, true, 'not "saved" while the last change is on its way')
  assert.deepEqual(sent, ['ab', 'abc'])
  answer()
  assert.equal(await done, true)
  assert.equal(s.dirty, false)
  assert.equal(await s.flush(), true)
  assert.equal(sent.length, 2, 'nothing left to send')
})

test('a draft that could not be saved stays unsaved and is sent again', async () => {
  let fail = true, sent = 0
  const s = draftSaver(1, async () => { sent++; if (fail) throw new Error('offline') })
  s.set(2)
  assert.equal(await s.flush(), false)
  assert.equal(s.dirty, true)
  assert.equal(s.saving, false)
  fail = false
  assert.equal(await s.flush(), true)
  assert.equal(sent, 2)
  s.reset(3)
  assert.equal(s.dirty, false, 'what came from the server is not a change')
})

test('tags and fields of the test contact are read while they are typed', () => {
  assert.deepEqual(parseTags('vip, new ، عميل,'), ['vip', 'new', 'عميل'])
  assert.deepEqual(parseFields('city=Riyadh، url=https://x.co?a=b, plan'), { city: 'Riyadh', url: 'https://x.co?a=b', plan: '' })
  for (const text of ['c', 'city=', 'city=Ri', 'city=Riyadh, p']) assert.equal(formatFields(parseFields(text)), formatFields(parseFields(formatFields(parseFields(text)))))
})
