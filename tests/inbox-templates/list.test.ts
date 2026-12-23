// The loaded conversation list (components/inbox/list.ts) and the files a chat takes (lib/media-types.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { changeRow, fitsList, mergeFirstPage, reopenedBy } from '../../components/inbox/list'
import { acceptTypes, fileProblem, maxBytesForMime, mimeOfFile } from '../../lib/media-types'
import { apiErrorText, messageFailure } from '../../components/inbox/utils'

const at = (minute: number) => `2026-03-01T10:${String(minute).padStart(2, '0')}:00Z`
const row = (id: string, minute: number, more = {}) => ({ id, status: 'open', assigned_to: null, last_message_at: at(minute), ...more })
const ids = (l: { id: string }[]) => l.map(c => c.id).join('')
const open = { status: 'open', assign: 'all', me: 'me' }

test('a changed conversation stays only in the lists it belongs to', () => {
  const list = [row('a', 9), row('b', 8), row('c', 7, { assigned_to: 'me' })]
  assert.equal(ids(changeRow(list, 'b', { status: 'resolved' }, open)), 'ac')
  assert.equal(ids(changeRow(list, 'b', { status: 'resolved' }, { ...open, status: 'all' })), 'abc')
  assert.equal(ids(changeRow(list, 'c', { assigned_to: 'sara' }, { ...open, assign: 'mine' })), 'ab')
  assert.equal(ids(changeRow(list, 'a', { assigned_to: 'sara' }, { ...open, assign: 'unassigned' })), 'bc')
  assert.deepEqual(changeRow(list, 'a', { assigned_to: 'sara', assigned_user: { name: 'Sara' } }, open)[0].assigned_user, { name: 'Sara' })
  assert.equal(fitsList(row('x', 1, { assigned_to: 'me' }), { ...open, assign: 'mine' }), true)
})

test('something new does not throw away the older pages', () => {
  const list = [row('a', 9), row('b', 8), row('c', 5), row('d', 4)]
  const page = [row('n', 12), row('b', 8), row('x', 6)]
  // `a` is newer than the end of the page and not on it: it left the list. c and d are on older pages.
  assert.equal(ids(mergeFirstPage(list, page, true)), 'nbxcd')
  assert.equal(ids(mergeFirstPage(list, page, false)), 'nbx')
  assert.equal(ids(mergeFirstPage(list, [], false)), '')
})

test('a message of the customer opens the conversation again, except in Spam', () => {
  const inbound = { direction: 'inbound' }
  assert.deepEqual(reopenedBy(row('a', 1, { status: 'resolved' }), inbound), { status: 'open', resolved_at: null })
  assert.deepEqual(reopenedBy(row('a', 1, { status: 'pending' }), inbound), { status: 'open', resolved_at: null })
  for (const [status, direction] of [['open', 'inbound'], ['spam', 'inbound'], ['resolved', 'outbound']]) assert.deepEqual(reopenedBy(row('a', 1, { status }), { direction }), {})
})

test('files are checked before the upload', () => {
  const MB = 1024 * 1024
  const f = (name: string, type: string, size = MB) => fileProblem({ name, type, size })
  assert.equal(f('scan.pdf', 'application/pdf', 50 * MB), null)
  assert.equal(f('scan.pdf', 'application/pdf', 50 * MB + 1), 'file_too_large')
  assert.equal(f('a.mp4', 'video/mp4', 16 * MB + 1), 'file_too_large')
  assert.equal(f('IMG.MOV', 'video/quicktime'), 'file_mov')
  assert.equal(f('IMG.HEIC', ''), 'file_heic')
  assert.equal(f('all.zip', 'application/zip'), 'file_type')
  assert.equal(f('a.png', 'image/png', 0), 'file_empty')
  assert.equal(mimeOfFile('Price list.DOCX', ''), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
  assert.equal(mimeOfFile('voice.opus', 'audio/opus'), 'audio/ogg')
  assert.equal(mimeOfFile('photo.jpeg', ''), 'image/jpeg')
  assert.equal(maxBytesForMime('image/png'), 16 * MB)
  const accept = acceptTypes()
  assert.ok(accept.includes('.pdf') && accept.includes('image/jpeg') && !accept.includes('zip') && !accept.includes('*'))
  assert.ok(!acceptTypes(['image', 'video']).includes('pdf'))
})

test('a failed message says why', () => {
  const t = ((k: string) => k) as unknown as Parameters<typeof apiErrorText>[1]
  const failure = (msg: object) => messageFailure(msg, t, 'en', d => `channel: ${d}`)
  assert.equal(failure({ meta: { error_code: 131047 } }), 'err_131047')
  assert.match(failure({ meta: { error_code: 131026 } }), /WhatsApp/)
  assert.equal(failure({ channel: 'instagram', meta: { error: 'Token expired' } }), 'channel: Token expired')
  assert.equal(failure({ meta: {} }), '')
  assert.equal(failure({ _error: 'as shown', meta: { error_code: 1 } }), 'as shown')
  const api = (data: object, status = 502) => apiErrorText({ response: { status, data } }, t, 'ar', 'send_failed')
  assert.equal(api({ code: 'template_not_approved', error: 'x' }), 'err_template_not_approved')
  assert.match(api({ error: 'wa_web_not_connected' }), /[\u0600-\u06ff]/)
  assert.equal(apiErrorText({}, t, 'ar', 'send_failed'), 'send_failed')
})
