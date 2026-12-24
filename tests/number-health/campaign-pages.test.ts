// Rules behind the campaign pages: segments, automatic campaign settings, start messages.
import test from 'node:test'
import assert from 'node:assert/strict'
import { applySegmentConditions, cleanSegmentConditions } from '../../lib/segments'
import { likeText, orValue, textArray } from '../../lib/pg-filter'
import { couponValueOk, parseDaysBefore, sanitizeConfig } from '../../lib/growth/auto-config'
import { customerWord, withCustomerWord } from '../../lib/campaign-text'
import { metaErrorCode } from '../../lib/message-logs/reasons'
import { isComplete } from '../../components/contacts/segmentRules'
import { startResultMessage } from '../../components/campaigns/shared'

/** Records the filters a query gets. */
const recorder = () => {
  const calls: unknown[][] = []
  const q: unknown = new Proxy({}, { get: (_t, name) => (...a: unknown[]) => { calls.push([name, ...a]); return q } })
  return { q, calls }
}
const filters = (conditions: Array<[string, string, string]>, operator = 'AND') => {
  const r = recorder()
  applySegmentConditions(r.q, conditions.map(([field, op, value]) => ({ field, operator: op, value })) as never, operator)
  return r.calls
}

test('text of a person inside filters', () => {
  assert.equal(likeText('50%_a*\\'), '50\\%\\_a_\\\\')
  assert.equal(orValue('a,b."c"\\'), '"a,b.\\"c\\"\\\\"')
  assert.equal(textArray(['a, b', '{x}', '"q"']), '{"a, b","{x}","\\"q\\""}')
})

test('segment rules: a rule that says nothing matches nobody, no rules match everybody', () => {
  assert.deepEqual(filters([]), [])
  assert.deepEqual(filters([['phone', 'starts_with', '+']]), [['is', 'id', null]])
  assert.deepEqual(filters([['name', 'contains', 'Ali'], ['phone', 'starts_with', 'abc']]), [['is', 'id', null]])
  assert.deepEqual(filters([['phone', 'starts_with', '-'], ['tags', 'contains', ' ']], 'OR'), [['is', 'id', null]])
  assert.deepEqual(filters([['phone', 'starts_with', '-'], ['opted_out', 'equals', 'true']], 'OR'), [['or', 'opted_out.eq.true']])
  assert.deepEqual(filters([['tags', 'contains', 'a, b']]), [['contains', 'tags', '{"a, b"}']])
  assert.ok(cleanSegmentConditions([]))
})

test('phone rule: every way the number is written', () => {
  const [[, , , re]] = filters([['phone', 'starts_with', '+٢٠ 10']]) as string[][]
  const hit = (p: string) => new RegExp(re).test(p)
  assert.deepEqual(['201012345678', '+201012345678', '+20 10-1234', '(20) 1 0'].map(hit), [true, true, true, true])
  assert.deepEqual(['96620101234', '2110', 'x-ig-2010', 'anon-2010'].map(hit), [false, false, false, false])
  assert.deepEqual(['٢٠', '+', ''].map(value => isComplete({ field: 'phone', operator: 'starts_with', value })), [true, false, false])
})

test('automatic campaigns: days before and the discount', () => {
  assert.deepEqual(['7, 1', '٧، ١', '7,', ' 30 7 1 ', '7,7'].map(parseDaysBefore), [[7, 1], [7, 1], [7], [30, 7, 1], [7]])
  assert.deepEqual(['', ',', '91', '1,2,3,4', '7,x', '-1', '1.5'].map(parseDaysBefore), [null, null, null, null, null, null, null])
  assert.deepEqual(sanitizeConfig('renewal', { days_before: ['', 7, null] }).days_before, [7])
  assert.deepEqual(sanitizeConfig('winback', { inactive_days: '' }).inactive_days, 60)
  assert.deepEqual([[10, 'percent'], [0, 'percent'], [101, 'percent'], [500, 'fixed'], [0, 'fixed']]
    .map(([v, t]) => couponValueOk({ discount_value: v as number, discount_type: t as 'fixed' })), [true, false, false, true, false])
})

test('a contact without a name in the language of the template', () => {
  assert.deepEqual(['ar', 'ar_EG', 'fr', 'tr', 'en_US', 'es', null].map(customerWord), ['عميلنا العزيز', 'عميلنا العزيز', 'cher client', 'değerli müşterimiz', 'Customer', 'Customer', 'Customer'])
})

test('an error page of Meta is an outage, a slow answer may have been sent', () => {
  const code = (status: number, data?: unknown) => metaErrorCode({ response: { status, data } })
  assert.deepEqual([code(502, '<html>'), code(504), code(400), code(500, { error: { code: 131026 } }), metaErrorCode(new Error('x'))], ['2', 'not_confirmed', null, '131026', null])
})

test('what the start button answers when the campaign waits', () => {
  const at = '2026-12-24T09:00:00Z'
  const say = (code: string, status = 'scheduled') => startResultMessage({ success: true, done: false, offset: 0, total: 9, status, code, resume_at: status === 'paused' ? null : at })
  assert.match(say('deferred').text, /2026/)
  assert.deepEqual([say('deferred').ok, say('ab_wait').ok, say('warmup_cap').ok, say('budget_cap', 'paused').ok], [true, true, true, false])
  assert.equal(new Set(['deferred', 'ab_wait', 'warmup_cap', 'budget_cap'].map(c => say(c).text)).size, 4)
})

test('a template addresses a nameless customer in its own language', () => {
  const parts = (name: string) => [{ type: 'body', parameters: [{ type: 'text', parameter_name: 'customer_name', text: name }, { type: 'text', parameter_name: 'offer_details', text: 'Customer' }] }]
  assert.deepEqual(withCustomerWord(parts('Customer'), 'ar')[0].parameters.map(p => p.text), [customerWord('ar'), 'Customer'])
  assert.deepEqual(withCustomerWord(parts('Sara'), 'ar'), parts('Sara'))
  assert.deepEqual(withCustomerWord(parts('Customer'), 'en_US'), parts('Customer'))
  assert.deepEqual(withCustomerWord([{ type: 'header' }], 'fr'), [{ type: 'header' }])
})
