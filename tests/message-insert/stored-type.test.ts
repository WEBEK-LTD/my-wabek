import { test } from 'node:test'
import assert from 'node:assert/strict'
import { storedMessageType, STORED_MESSAGE_TYPES } from '../../lib/message-insert'

test('allowed types are kept', () => {
  for (const t of STORED_MESSAGE_TYPES) assert.deepEqual(storedMessageType(t), { type: t })
  assert.deepEqual(storedMessageType(undefined), { type: 'text' })
  assert.deepEqual(storedMessageType('IMAGE'), { type: 'image' })
})

test('aliases map to an allowed type and keep the original', () => {
  assert.deepEqual(storedMessageType('voice'), { type: 'ptt', original: 'voice' })
  assert.deepEqual(storedMessageType('file'), { type: 'document', original: 'file' })
  assert.deepEqual(storedMessageType('button'), { type: 'interactive', original: 'button' })
})

test('unknown provider kinds are stored as text, never rejected', () => {
  for (const t of ['location', 'contacts', 'contact', 'reaction', 'poll', 'order', 'unsupported', 'system', 'request_welcome']) {
    const r = storedMessageType(t)
    assert.equal(r.type, 'text'); assert.equal(r.original, t)
    assert.ok((STORED_MESSAGE_TYPES as readonly string[]).includes(r.type))
  }
})
