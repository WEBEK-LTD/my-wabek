import test from 'node:test'
import assert from 'node:assert/strict'
import { isGroupDataId, phoneFromDataId, phoneFromTitle, resolveChat } from '../../integrations/chrome-extension/src/wa-selectors'

test('phone from WhatsApp message ids', () => {
  assert.equal(phoneFromDataId('false_966501234567@c.us_3EB0C0FFEE'), '966501234567')
  assert.equal(phoneFromDataId('true_447700900123@c.us_ABCD'), '447700900123')
  assert.equal(phoneFromDataId('false_123456789012345@lid_3EB0'), null, 'private lid ids carry no number')
  assert.equal(phoneFromDataId('false_120363000000000000@g.us_3EB0_966501234567@c.us'), null)
  assert.equal(phoneFromDataId(null), null)
  assert.equal(isGroupDataId('false_120363000000000000@g.us_3EB0'), true)
})

test('phone from a header title', () => {
  assert.equal(phoneFromTitle('+966 50 123 4567'), '966501234567')
  assert.equal(phoneFromTitle('‪+90 532 000 11 22‬'), '905320001122')
  assert.equal(phoneFromTitle('Ahmed (Shop)'), null)
  assert.equal(phoneFromTitle('123'), null)
})

test('resolveChat: id wins, title is the fallback, groups have no phone', () => {
  assert.deepEqual(resolveChat('Ahmed', ['false_966501234567@c.us_X']), { name: 'Ahmed', phone: '966501234567', isGroup: false })
  assert.deepEqual(resolveChat('+966 50 123 4567', ['false_1@lid_X']), { name: '+966 50 123 4567', phone: '966501234567', isGroup: false })
  assert.deepEqual(resolveChat('Saved friend', ['false_99@lid_X']), { name: 'Saved friend', phone: null, isGroup: false })
  assert.equal(resolveChat('Team', ['false_120363@g.us_X_966501234567@c.us']).isGroup, true)
  assert.equal(resolveChat('Team', ['false_120363@g.us_X_966501234567@c.us']).phone, null)
})
