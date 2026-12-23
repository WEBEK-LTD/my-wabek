import { test } from 'node:test'
import assert from 'node:assert/strict'
import { makePaymentReference, normalizeReference, findReferences, rankPaymentMatches, parseChatCommand } from '../reference'
import { messageText } from '../status'
import { matchOptKeyword } from '../../opt-out-keywords'

test('payment reference format', () => {
  const ref = makePaymentReference(1042, () => 0)
  assert.equal(ref, 'WB1042AA')
  assert.match(makePaymentReference(7), /^WB7[A-Z2-9]{2}$/)
})

test('references are found in OCR text with spaces, dashes and Arabic digits', () => {
  assert.deepEqual(findReferences('Transfer note: wb-1042 k7 thanks'), ['WB1042K7'])
  assert.deepEqual(findReferences('مرجع WB١٠٤٢K7'), ['WB1042K7'])
  assert.deepEqual(findReferences('no reference here'), [])
  assert.equal(normalizeReference(' wb-10 42k7 '), 'WB1042K7')
})

test('ranking: reference beats amount beats phone', () => {
  const orders = [
    { id: 'a', total: 500, amount_paid: 0, currency: 'EGP', payment_reference: 'WB1AB', customer_phone: '201001234567', created_at: '2026-12-01' },
    { id: 'b', total: 350, amount_paid: 0, currency: 'EGP', payment_reference: 'WB2CD', customer_phone: '201009999999', created_at: '2026-12-02' },
    { id: 'c', total: 1000, amount_paid: 650, currency: 'EGP', payment_reference: 'WB3EF', customer_phone: '201001234567', created_at: '2026-12-03' },
  ]
  const byRef = rankPaymentMatches(orders, { text: 'InstaPay ... WB2CD', amount: 999 })
  assert.equal(byRef[0].order.id, 'b')
  const byAmount = rankPaymentMatches(orders, { amount: 350, currency: 'EGP', phone: '+20 100 123 4567' })
  // c: 350 is what is still due on c (1000 − 650) + same phone
  assert.equal(byAmount[0].order.id, 'c')
  assert.deepEqual(byAmount[0].reasons.sort(), ['amount_due', 'currency', 'phone'])
  assert.equal(rankPaymentMatches(orders, { currency: 'EGP' }).length, 0)
})

test('chat commands', () => {
  assert.deepEqual(parseChatCommand('NOTIFY sku-12'), { kind: 'notify_stock', code: 'sku-12' })
  assert.deepEqual(parseChatCommand('نبهني 55'), { kind: 'notify_stock', code: '55' })
  assert.deepEqual(parseChatCommand('price #A1'), { kind: 'notify_price', code: 'A1' })
  assert.deepEqual(parseChatCommand('cm:price:3f2a'), { kind: 'notify_price', code: '3f2a' })
  for (const word of ['تأجيل', 'إيقاف', 'PAUSE', 'durdur']) assert.deepEqual(parseChatCommand(word), { kind: 'pause_subscription' })
  assert.deepEqual(parseChatCommand('Resume'), { kind: 'resume_subscription' })
  assert.equal(parseChatCommand('I want to pause my order please'), null)
  assert.equal(parseChatCommand('hello'), null)
})

test('the words a reminder asks for pause and resume the order and unsubscribe nobody', () => {
  for (const [lang, pause, resume] of [['en', 'PAUSE', 'RESUME'], ['ar', 'تأجيل', 'استئناف'], ['fr', 'PAUSE', 'REPRENDRE'], ['tr', 'DURDUR', 'DEVAM']]) {
    const text = messageText('subscription_reminder', lang)
    assert.ok(text.includes(pause) && text.includes(resume), lang)
    assert.equal(parseChatCommand(pause)?.kind, 'pause_subscription', lang)
    assert.equal(parseChatCommand(resume)?.kind, 'resume_subscription', lang)
    assert.deepEqual([matchOptKeyword(pause), matchOptKeyword(resume)], [null, null], lang)
  }
})
