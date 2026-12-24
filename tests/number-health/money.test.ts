import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SEED_RATES, rateBook, priceFor, costFromStatus, estimateCost, countMarkets, budgetCheck, normCategory } from '../../lib/number-health/pricing'
import { lintTemplate, numberVariables, approvalScore, toMetaComponents, templateVariables, findPromoWords } from '../../lib/number-health/template-lint'
import { bestHour, nextBestTime, abTestSize, abVariantFor, abWinner } from '../../lib/number-health/optimize'

const book = rateBook(SEED_RATES)

test('pricing', () => {
  assert.equal(priceFor(book, 'SA', 'marketing'), 0.0455)
  assert.equal(priceFor(book, 'TR', 'authentication_international'), priceFor(book, 'TR', 'authentication'))
  assert.equal(priceFor(book, 'SA', 'service'), 0)
  assert.equal(normCategory('marketing_lite'), 'marketing')
  const c = costFromStatus(book, '966501234567', { billable: true, pricing_model: 'PMP', category: 'utility', type: 'regular' })
  assert.deepEqual(c, { amount: 0.0107, market: 'SA', category: 'utility', billable: true })
  assert.equal(costFromStatus(book, '966501234567', { billable: true, category: 'utility', type: 'free_customer_service' }).amount, 0)
  assert.equal(costFromStatus(book, '966501234567', { billable: false, category: 'marketing' }).amount, 0)
  const m = countMarkets(['966501234567', '966551234567', '14155550123', 'junk'])
  assert.deepEqual(m, { SA: 2, NORTH_AMERICA: 1, OTHER: 1 })
  const est = estimateCost(book, m, 'marketing')
  assert.equal(est.total, Math.round((0.0455 * 2 + 0.025 + 0.0604) * 1e6) / 1e6)
  assert.equal(est.lines[0].market, 'SA')
})

test('budget', () => {
  assert.deepEqual(budgetCheck(null, 50), { capped: false, remaining: null, pct: null })
  assert.equal(budgetCheck(100, 99.99, 0.02).capped, true)
  assert.equal(budgetCheck(100, 50, 1).capped, false)
  assert.equal(budgetCheck(100, 50).pct, 50)
})

test('template lint', () => {
  const ok = lintTemplate({ name: 'order_update', category: 'UTILITY', language: 'en', body: 'Hi {{1}}, your order {{2}} has shipped and will arrive soon.', samples: { '1': 'Sara', '2': 'A-1043' } })
  assert.deepEqual(ok, [])
  assert.equal(approvalScore(ok), 100)
  const bad = lintTemplate({ name: 'Bad Name', category: 'UTILITY', language: 'english', header: 'Big 🎉 sale', body: '{{1}} get 50% off with our discount {{3}}', footer: 'Hi {{1}}', samples: { '1': 'Sara' } })
  const codes = bad.map(i => i.code)
  for (const c of ['name_format', 'language', 'var_at_start', 'var_at_end', 'var_sequence', 'missing_sample', 'header_emoji', 'footer_vars', 'promo_in_utility']) assert.ok(codes.includes(c as never), c)
  assert.ok(approvalScore(bad) === 0)
  assert.ok(lintTemplate({ name: 'x', category: 'MARKETING', language: 'ar', body: 'مرحبا {{name}}{{code}} شكرا لك', samples: { name: 'a', code: 'b' } }).some(i => i.code === 'var_adjacent'))
  assert.ok(lintTemplate({ name: 'x', category: 'MARKETING', language: 'en', body: 'Visit https://bit.ly/abc now please', samples: {} }).some(i => i.code === 'url_shortener'))
  assert.deepEqual(templateVariables('a {{1}} b {{ name }}'), ['1', 'name'])
  assert.ok(findPromoWords('خصم خاص').includes('خصم'))
})

test('meta components', () => {
  const comps = toMetaComponents({ name: 'a', category: 'MARKETING', language: 'en', header: 'Hello {{1}}', body: 'Hi {{1}}, code {{2}} works today.', footer: 'Reply STOP', samples: { '1': 'Sara', '2': 'X1' }, buttons: [{ type: 'URL', text: 'Open', url: 'https://x.com/{{1}}' }, { type: 'QUICK_REPLY', text: 'Stop' }] }) as any[]
  assert.equal(comps[0].type, 'HEADER')
  assert.deepEqual(comps[1].example.body_text, [['Sara', 'X1']])
  assert.equal(comps[2].type, 'FOOTER')
  assert.equal(comps[3].buttons[0].example[0], 'https://x.com/example')
})

test('template with names instead of numbers: refused, and turned into numbers with the examples', () => {
  const t = { name: 'a', category: 'UTILITY' as const, language: 'en', header: 'For {{customer_name}}', body: 'Hi {{customer_name}}, order {{Order no}} of {{ customer_name }} is ready now.', samples: { customer_name: 'Ali' } }
  assert.deepEqual(lintTemplate(t).filter(i => i.code === 'named_vars').map(i => [i.severity, i.detail]), [['error', '{{customer_name}}']])
  const n = numberVariables(t)
  assert.deepEqual([n.header, n.body, n.samples], ['For {{1}}', 'Hi {{1}}, order {{2}} of {{1}} is ready now.', { '1': 'Ali' }])
  assert.deepEqual(lintTemplate(n).map(i => [i.code, i.detail]), [['missing_sample', '2']])
  assert.deepEqual(lintTemplate({ ...t, header: 'Hi {{2}}', body: 'Your order is ready now.' }).map(i => [i.code, i.field]), [['var_sequence', 'header']])
  assert.deepEqual(lintTemplate({ ...t, header: 'Hi {{1}}', body: 'Your order is ready now.' }).map(i => i.code), ['missing_sample'])
})

test('authentication template: the fixed format of Meta, whatever was typed before', () => {
  const t = { name: 'code', category: 'AUTHENTICATION' as const, language: 'ar', header: 'x', body: '{{1}} free', buttons: [{ type: 'URL' as const, text: '', url: '' }] }
  assert.deepEqual(lintTemplate(t), [])
  assert.deepEqual(toMetaComponents({ ...t, auth: { security: false, expires: 5 } }), [
    { type: 'BODY', add_security_recommendation: false }, { type: 'FOOTER', code_expiration_minutes: 5 },
    { type: 'BUTTONS', buttons: [{ type: 'OTP', otp_type: 'COPY_CODE' }] },
  ])
  assert.equal(toMetaComponents({ ...t, auth: { security: true, expires: null } }).length, 2)
  assert.deepEqual(lintTemplate({ ...t, auth: { security: true, expires: 0 } }).map(i => i.code), ['auth_expiry'])
})

test('best send time', () => {
  const h = Array(24).fill(0); h[18] = 4; h[19] = 3; h[3] = 1
  assert.equal(bestHour(h), 18)
  assert.equal(bestHour([1, 1]), null)
  assert.equal(nextBestTime(18, new Date('2026-06-10T18:20:00Z')), null)
  assert.equal(nextBestTime(18, new Date('2026-06-10T17:40:00Z')), null)
  assert.equal(nextBestTime(18, new Date('2026-06-10T10:00:00Z'))?.toISOString(), '2026-06-10T18:00:00.000Z')
  assert.equal(nextBestTime(9, new Date('2026-06-10T20:00:00Z'))?.toISOString(), '2026-06-11T09:00:00.000Z')
  assert.equal(nextBestTime(null), null)
})

test('a/b', () => {
  assert.equal(abTestSize(1000, 20), 200)
  assert.equal(abTestSize(3, 20), 3)
  assert.equal(abTestSize(10, 1), 2)
  assert.equal(abVariantFor(0), 'A'); assert.equal(abVariantFor(1), 'B')
  const w = abWinner({ sent: 100, replies: 10, clicks: 0 }, { sent: 100, replies: 25, clicks: 0 }, 'reply')
  assert.equal(w.winner, 'B')
  assert.ok(w.confidence > 0.95)
  assert.equal(abWinner({ sent: 10, replies: 1, clicks: 0 }, { sent: 10, replies: 1, clicks: 0 }, 'reply').winner, 'A')
})

test('a/b by clicks: the clicks decide, without any click the replies do', () => {
  const a = { sent: 100, replies: 20, clicks: 1 }, b = { sent: 100, replies: 5, clicks: 9 }
  assert.deepEqual([abWinner(a, b, 'click').winner, abWinner(a, b, 'click').metric], ['B', 'click'])
  const none = abWinner({ ...a, clicks: 0 }, { ...b, clicks: 0 }, 'click')
  assert.deepEqual([none.winner, none.metric, none.rateA], ['A', 'reply', 0.2])
})
