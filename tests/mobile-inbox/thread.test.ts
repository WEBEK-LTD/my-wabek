// The open chats of the app: mobile/src/lib/inbox/thread.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyLatest, applyOlder, olderCursor, type Thread, type ThreadRow } from '../../mobile/src/lib/inbox/thread'

interface M extends ThreadRow { text: string; who: string }
const same = (a: M, b: M) => a.who === b.who && a.text === b.text
const time = (n: number) => new Date(Date.UTC(2026, 11, 23, 9, 0, n)).toISOString().replace('Z', '+00:00')
const msg = (n: number, who = 'them', text = `m${n}`): M => ({ id: `id${n}`, created_at: time(n), text, who })
/** A server with these rows and pages of 50. */
const server = (rows: M[]) => (before?: string | null) => {
  const all = rows.filter(r => !before || Date.parse(r.created_at) < Date.parse(before)).sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))
  return { messages: all.slice(-50), has_more: all.length > 50 }
}
const ids = (t: Thread<M> | null) => t!.rows.map(r => r.id)

test('300 messages: every page is loaded once, in order, and stays while the newest page is polled', () => {
  const rows = Array.from({ length: 300 }, (_, i) => msg(i))
  const get = server(rows)
  let t = applyLatest(null, get(), 0, same)
  for (let i = 0; t.hasMore; i++) {
    assert.ok(i < 10, 'comes to an end')
    t = applyOlder(t, get(olderCursor(t.rows)))
    t = applyLatest(t, get(), 0, same)
  }
  assert.deepEqual(ids(t), rows.map(r => r.id))
  rows.push(msg(300))
  t = applyLatest(t, get(), 0, same)
  assert.equal(t.rows.length, 301)
  assert.equal(t.hasMore, false, 'all of it is here, although the server has older pages')
})

test('rows of one moment are not skipped between two pages', () => {
  const rows = [...Array.from({ length: 30 }, (_, i) => msg(i)), ...Array.from({ length: 40 }, (_, i) => ({ ...msg(30), id: `same${i}` })), ...Array.from({ length: 30 }, (_, i) => msg(31 + i))]
  const get = server(rows)
  let t = applyLatest(null, get(), 0, same)
  while (t.hasMore) t = applyOlder(t, get(olderCursor(t.rows)))
  assert.equal(new Set(ids(t)).size, 100)
  assert.equal(t.rows.length, 100)
})

test('a colleague writes while my own message is on its way: both stay', () => {
  const rows = [msg(1)]
  const get = server(rows)
  let t = applyLatest(null, get(), 0, same)
  t = { ...t, rows: [...t.rows, { id: 'local-1', created_at: time(3), text: 'mine', who: 'me', local: 'sending' }] }
  rows.push(msg(2))
  t = applyLatest(t, get(), 100, same)
  assert.deepEqual(ids(t), ['id1', 'id2', 'local-1'])
  // Taken by the server; an answer that was already on its way does not have it yet.
  const late = get()
  rows.push({ ...msg(3, 'me', 'mine') })
  t = { ...t, rows: t.rows.map(m => (m.local ? { ...m, local: 'sent' as const, sent_at: 500 } : m)) }
  t = applyLatest(t, late, 400, same)
  assert.deepEqual(ids(t), ['id1', 'id2', 'local-1'])
  t = applyLatest(t, get(), 600, same)
  assert.deepEqual(ids(t), ['id1', 'id2', 'id3'])
})

test('the same words twice: one new server row replaces one of them; a failed one waits for its retry', () => {
  const rows = [msg(1, 'me', 'ok')]
  let t = applyLatest(null, server(rows)(), 0, same)
  const mine = (id: string, local: 'sending' | 'failed'): M => ({ id, created_at: time(5), text: 'ok', who: 'me', local })
  t = { ...t, rows: [...t.rows, mine('local-a', 'failed'), mine('local-b', 'sending'), mine('local-c', 'sending')] }
  t = applyLatest(t, server(rows)(), 1, same)
  assert.equal(t.rows.length, 4, 'an older "ok" is none of them')
  rows.push(msg(6, 'me', 'ok'))
  t = applyLatest(t, server(rows)(), 1, same)
  assert.deepEqual(ids(t), ['id1', 'id6', 'local-a', 'local-c'])
})

test('changed and removed messages follow the server; after a long gap the list starts again without a hole', () => {
  let rows = Array.from({ length: 80 }, (_, i) => msg(i))
  let t = applyLatest(null, server(rows)(), 0, same)
  t = applyOlder(t, server(rows)(olderCursor(t.rows)))
  assert.equal(t.rows.length, 80)
  rows = rows.filter(r => r.id !== 'id70').map(r => (r.id === 'id75' ? { ...r, text: 'edited' } : r))
  t = applyLatest(t, server(rows)(), 0, same)
  assert.equal(t.rows.length, 79)
  assert.equal(t.rows.find(r => r.id === 'id75')!.text, 'edited')
  rows.push(...Array.from({ length: 200 }, (_, i) => msg(100 + i)))
  t = applyLatest(t, server(rows)(), 0, same)
  assert.equal(t.rows.length, 50)
  assert.equal(t.hasMore, true)
  assert.deepEqual(ids(applyLatest(t, { messages: [], has_more: false }, 0, same)), [])
})
