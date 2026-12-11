import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  matchSmsOptKeyword, keywordLang, smsOptConfirmation, shouldSendSmsOptConfirmation,
  withSmsOptOutLine, smsOptOutLine, pickSmsLang, smsLang,
} from '../../lib/channels/sms-compliance'
import { matchOptKeyword } from '../../lib/opt-out-keywords'

test('sms keywords: the WhatsApp list (en + Arabic) works on SMS', () => {
  for (const k of ['STOP', 'stop', ' Stop. ', 'UNSUBSCRIBE', 'إلغاء', 'الغاء', 'توقف', 'إيقاف', 'إلـغاء', 'توقف!']) {
    assert.equal(matchSmsOptKeyword(k), 'opt_out', k)
  }
  for (const k of ['START', 'start', 'Start!', 'اشتراك']) assert.equal(matchSmsOptKeyword(k), 'opt_in', k)
})

test('sms keywords: carrier-standard opt-out / opt-in words', () => {
  for (const k of ['STOPALL', 'stop all', 'CANCEL', 'End', 'QUIT', 'ARRÊT', 'arret', 'İPTAL', 'iptal']) {
    assert.equal(matchSmsOptKeyword(k), 'opt_out', k)
  }
  for (const k of ['UNSTOP', 'YES', 'yes']) assert.equal(matchSmsOptKeyword(k), 'opt_in', k)
})

test('sms keywords: whole message only; non-strings and long texts ignored', () => {
  for (const k of ['please stop', 'stop sending me this', 'I want to cancel my order', 'yes please', 'the end', '', '   ']) {
    assert.equal(matchSmsOptKeyword(k), null, k)
  }
  assert.equal(matchSmsOptKeyword(null), null)
  assert.equal(matchSmsOptKeyword(42), null)
  assert.equal(matchSmsOptKeyword('stop'.padEnd(60, ' ') + 'x'), null)
})

test('sms-only keywords do not change the WhatsApp matcher', () => {
  assert.equal(matchOptKeyword('CANCEL'), null)
  assert.equal(matchOptKeyword('yes'), null)
  assert.equal(matchOptKeyword('END'), null)
  assert.equal(matchOptKeyword('STOP'), 'opt_out')
  assert.equal(matchOptKeyword('اشتراك'), 'opt_in')
})

test('confirmation: language from the keyword, localized texts', () => {
  assert.equal(keywordLang('إلغاء'), 'ar')
  assert.equal(keywordLang('ARRÊT'), 'fr')
  assert.equal(keywordLang('İptal'), 'tr')
  assert.equal(keywordLang('STOP'), null)
  for (const lang of ['en', 'ar', 'fr', 'tr'] as const) {
    assert.match(smsOptConfirmation('opt_out', lang), /START/)
    assert.match(smsOptConfirmation('opt_in', lang), /STOP/)
  }
  assert.match(smsOptConfirmation('opt_out', 'ar'), /[؀-ۿ]/)
})

test('confirmation: skipped on Twilio +1 numbers (Advanced Opt-Out replies)', () => {
  assert.equal(shouldSendSmsOptConfirmation('twilio', '14155550100'), false)
  assert.equal(shouldSendSmsOptConfirmation('twilio', '+1 (415) 555-0100'), false)
  assert.equal(shouldSendSmsOptConfirmation('twilio', '966501234567'), true)
  assert.equal(shouldSendSmsOptConfirmation('infobip', '14155550100'), true)
  assert.equal(shouldSendSmsOptConfirmation('infobip', '905321234567'), true)
})

test('opt-out line: appended, localized, never twice', () => {
  assert.equal(withSmsOptOutLine('Sale ends today!', 'en'), 'Sale ends today!\nReply STOP to opt out')
  assert.equal(withSmsOptOutLine('تخفيضات اليوم', 'ar'), 'تخفيضات اليوم\nللإلغاء أرسل STOP')
  assert.equal(withSmsOptOutLine('Soldes', 'fr-FR'), 'Soldes\nRépondez STOP pour vous désabonner')
  assert.equal(withSmsOptOutLine('İndirim', 'TR'), 'İndirim\nAyrılmak için STOP yazın')
  assert.equal(withSmsOptOutLine('Hello  \n', undefined), 'Hello\nReply STOP to opt out')
  assert.equal(withSmsOptOutLine('Hi', 'de'), 'Hi\nReply STOP to opt out', 'unsupported language → en')
  // Already says how to stop.
  assert.equal(withSmsOptOutLine('Deals! Text STOP to unsubscribe', 'en'), 'Deals! Text STOP to unsubscribe')
  assert.equal(withSmsOptOutLine('عروض. للإلغاء أرسل stop', 'ar'), 'عروض. للإلغاء أرسل stop')
  const once = withSmsOptOutLine('Offer', 'en')
  assert.equal(withSmsOptOutLine(once, 'en'), once)
  // "stop" inside another word does not count.
  assert.equal(withSmsOptOutLine('Visit our stopover lounge', 'en'), 'Visit our stopover lounge\nReply STOP to opt out')
  assert.equal(withSmsOptOutLine('', 'en'), '')
  assert.equal(smsOptOutLine('xx'), 'Reply STOP to opt out')
})

test('language pick: contact → account default → en', () => {
  assert.equal(pickSmsLang(null, 'ar-SA', 'tr'), 'ar')
  assert.equal(pickSmsLang(undefined, 'de', 'tr_TR'), 'tr')
  assert.equal(pickSmsLang(undefined, 42, ''), 'en')
  assert.equal(smsLang('FR'), 'fr')
  assert.equal(smsLang('es'), null)
})
