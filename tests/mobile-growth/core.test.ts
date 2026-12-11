import test from 'node:test'
import assert from 'node:assert/strict'
import {
  adjustPoints, emailActions, emailRates, fillReplyTemplate, migrationCanCancel, migrationFormErrors, migrationPrice, migrationStep,
  parseAmount, payoutCandidate, pickLang, plainLesson, quizComplete, quoteDecided, quoteLines, savingsShown, scheduleIso, sectionMap,
  stars, submissionsCsv, toggleAnswer, topMoney, waLinkUrl, conversionPct,
} from '../../mobile/src/lib/growth/core'

test('amounts: western and Arabic digits, separators, junk', () => {
  assert.equal(parseAmount('1,250.5'), 1250.5)
  assert.equal(parseAmount('١٢٥'), 125)
  assert.equal(parseAmount('١٢٫٥'), 12.5)
  assert.ok(Number.isNaN(parseAmount('12abc')))
  assert.ok(Number.isNaN(parseAmount('')))
})

test('quote lines: blank rows skipped, bad rows counted, qty defaults to 1', () => {
  const r = quoteLines([
    { name: 'Website', qty: '', price: '100' },
    { name: 'Hosting', qty: '12', price: '9.99' },
    { name: '', qty: '', price: '' },
    { name: 'Bad', qty: '0', price: '5' },
    { name: '', qty: '1', price: '5' },
  ])
  assert.deepEqual(r.items, [{ name: 'Website', qty: 1, unit_price: 100 }, { name: 'Hosting', qty: 12, unit_price: 9.99 }])
  assert.equal(r.total, 219.88)
  assert.equal(r.invalid, 2)
  assert.equal(quoteDecided('accepted'), true)
  assert.equal(quoteDecided('viewed'), false)
})

test('loyalty adjustments keep the sign of the chosen mode', () => {
  assert.equal(adjustPoints('50', 'add'), 50)
  assert.equal(adjustPoints('50', 'remove'), -50)
  assert.equal(adjustPoints('0', 'add'), 0)
  assert.equal(adjustPoints('-5', 'add'), 0)
  assert.equal(adjustPoints('2000000', 'add'), 0)
})

test('email rates are of delivered mail; actions follow the status', () => {
  const s = { total: 100, queued: 0, sent: 100, failed: 0, bounced: 20, complained: 0, unsubscribed: 0, opened: 40, clicked: 8 }
  assert.deepEqual(emailRates(s), { delivered: 80, openPct: 50, clickPct: 10 })
  assert.deepEqual(emailRates(null), { delivered: 0, openPct: null, clickPct: null })
  assert.deepEqual(emailActions('draft'), { send: true, schedule: true, cancel: false, test: true })
  assert.equal(emailActions('sending').cancel, true)
  assert.equal(emailActions('sent').send, false)
})

test('schedule time: future only, real dates only, within a year', () => {
  const now = new Date(2026, 11, 11, 10, 0).getTime()
  assert.equal(scheduleIso('2026-12-11', '11:30', now), new Date(2026, 11, 11, 11, 30).toISOString())
  assert.equal(scheduleIso('2026-12-11', '09:00', now), null)
  assert.equal(scheduleIso('2026-02-30', '09:00', now), null)
  assert.equal(scheduleIso('2028-01-01', '09:00', now), null)
  assert.equal(scheduleIso('tomorrow', '9', now), null)
})

test('reviews: stars and saved-reply placeholders', () => {
  assert.equal(stars(4), '★★★★☆')
  assert.equal(stars(null), '☆☆☆☆☆')
  assert.equal(fillReplyTemplate('Thanks {name}, see you at {business}!', 'Sara Ali', 'Cafe One'), 'Thanks Sara, see you at Cafe One!')
  assert.equal(fillReplyTemplate('Thanks {name}!', null, null), 'Thanks!')
})

test('links, portal sections, conversion', () => {
  assert.equal(waLinkUrl('https://waabek.com/', 'abc123'), 'https://waabek.com/w/abc123')
  assert.equal(conversionPct(0, 0), null)
  assert.equal(conversionPct(8, 2), 25)
  const m = sectionMap({ orders: false, files: true })
  assert.equal(m.orders, false)
  assert.equal(m.files, true)
  assert.equal(m.loyalty, true)
})

test('academy: language fallback, plain lessons, quiz answers', () => {
  assert.equal(pickLang({ en: 'Hello', ar: 'مرحبا' }, 'ar'), 'مرحبا')
  assert.equal(pickLang({ en: 'Hello' }, 'ar'), 'Hello')
  assert.equal(pickLang({ fr: 'Salut' }, 'ar'), 'Salut')
  assert.equal(pickLang(null, 'en'), '')
  assert.deepEqual(plainLesson('## Title\n\nSome **bold** and [a link](https://x.io).\n\n- one\n- two'), ['Title', 'Some bold and a link (https://x.io).', '• one\n• two'])
  assert.deepEqual(toggleAnswer(['a'], 'b', false), ['b'])
  assert.deepEqual(toggleAnswer(['a'], 'b', true), ['a', 'b'])
  assert.deepEqual(toggleAnswer(['a', 'b'], 'a', true), ['b'])
  assert.equal(quizComplete([{ id: 'q1' }, { id: 'q2' }], { q1: ['a'] }), false)
  assert.equal(quizComplete([{ id: 'q1' }], { q1: ['a'] }), true)
  assert.equal(quizComplete([], {}), false)
})

test('affiliate payout: largest available balance, over the minimum, one open request', () => {
  const b = [{ currency: 'USD', pending: 0, available: 80, paid: 0 }, { currency: 'EUR', pending: 0, available: 120.555, paid: 0 }]
  assert.deepEqual(payoutCandidate(b, 50, false), { currency: 'EUR', amount: 120.56 })
  assert.equal(payoutCandidate(b, 200, false), null)
  assert.equal(payoutCandidate(b, 50, true), null)
  assert.equal(payoutCandidate([], 0, false), null)
})

test('migration price by data size mirrors the server quote', () => {
  const prices = { lt_1k: 49, '1k_10k': 99, '10k_50k': 199 }
  assert.deepEqual(migrationPrice(prices, '1k_10k', false, true, 'USD'), { billing: 'paid', price: 99, currency: 'USD' })
  assert.deepEqual(migrationPrice(prices, '1k_10k', true, true, 'USD'), { billing: 'free_annual', price: 0, currency: 'USD' })
  assert.deepEqual(migrationPrice(prices, '1k_10k', true, false, 'USD'), { billing: 'paid', price: 99, currency: 'USD' })
  assert.deepEqual(migrationPrice(prices, '50k_plus', true, true, 'USD'), { billing: 'quote', price: 0, currency: 'USD' })
  assert.deepEqual(migrationPrice({ ...prices, lt_1k: 0 }, 'lt_1k', false, true, 'USD'), { billing: 'free_admin', price: 0, currency: 'USD' })
  assert.equal(migrationPrice(prices, null, false, false, 'USD').billing, 'quote')
  assert.equal(migrationCanCancel('scheduled'), true)
  assert.equal(migrationCanCancel('in_progress'), false)
  assert.equal(migrationStep('review'), 3)
  assert.equal(migrationStep('cancelled'), -1)
})

test('migration form errors match the API fields', () => {
  const ok = { source_crm: 'hubspot', source_other: '', data_size: 'lt_1k', record_types: ['contacts'], contact_name: 'Sam', contact_email: 'sam@example.com', contact_phone: '', preferred_date: '' }
  assert.deepEqual(migrationFormErrors(ok, '2026-12-11'), [])
  assert.deepEqual(migrationFormErrors({ ...ok, source_crm: 'other', contact_email: 'x', contact_phone: '12', preferred_date: '2026-12-01', record_types: [] }, '2026-12-11'),
    ['source_other', 'record_types', 'contact_email', 'contact_phone', 'preferred_date'])
})

test('savings widget: hidden and empty metrics are left out', () => {
  const metrics = [
    { key: 'auto_replies' as const, replies: 10, hours: 0.5 },
    { key: 'cod' as const, avoided: 0, money_saved: 0, currency: 'USD' },
    { key: 'carts' as const, recovered: 2, revenue: [{ currency: 'USD', amount: 10 }, { currency: 'SAR', amount: 90 }] },
  ]
  assert.deepEqual(savingsShown(metrics, ['carts']).map(m => m.key), ['auto_replies'])
  assert.deepEqual(topMoney(metrics[2].revenue), { currency: 'SAR', amount: 90 })
  assert.equal(topMoney([]), null)
})

test('submissions CSV: union of keys, quoting, formula guard', () => {
  const csv = submissionsCsv([
    { created_at: '2026-12-01', data: { name: 'Ali, Jr', phone: '+966' } },
    { created_at: '2026-12-02', data: { name: '=cmd', email: 'a@b.c' } },
  ])
  assert.equal(csv, "created_at,name,phone,email\n2026-12-01,\"Ali, Jr\",'+966,\n2026-12-02,'=cmd,,a@b.c")
})
