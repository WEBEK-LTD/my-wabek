// Rules for campaign texts and audiences: node scripts/run-ts-tests.mjs tests/number-health
import test from 'node:test'
import assert from 'node:assert/strict'
import { emptyTemplateValues, freeTextParams, openPlaceholders } from '../../lib/campaign-text'
import { hasCampaignAudience } from '../../lib/segments'

test('a placeholder is open unless it is the name, the phone or a variable that contacts have', () => {
  const text = 'Hi {{name}}, {{ Phone }}: {{amount}} until {{date}} in {{City}}. {{date}} {single} {{}}'
  assert.deepEqual(openPlaceholders([text], ['city']), ['amount', 'date'])
  assert.deepEqual(openPlaceholders([null, 'Hello {{name}}']), [])
})

test('template values left empty are named by their parameter or their position', () => {
  assert.deepEqual(emptyTemplateValues(['{name}', ' ', '']), ['2', '3'])
  assert.deepEqual(emptyTemplateValues(['x', ''], ['customer_name', 'code']), ['code'])
})

test('only a template made for free text can carry one', () => {
  assert.deepEqual(freeTextParams('Hi {{customer_name}}\n{{offer_details}}'), ['customer_name', 'offer_details'])
  assert.deepEqual(freeTextParams('{{offer_details}}'), ['offer_details'])
  assert.equal(freeTextParams('Hi {{1}}'), null)
  assert.equal(freeTextParams('{{offer_details}} until {{date}}'), null)
})

test('an audience is named, never everybody by default', () => {
  const rule = { field: 'tags', operator: 'contains', value: 'vip' }
  for (const f of [{ all: true }, { tags: ['vip'] }, { segment_id: 's', conditions: [rule] }]) assert.equal(hasCampaignAudience(f as never), true, JSON.stringify(f))
  for (const f of [null, {}, { all: false }, { tags: [' '] }, { segment_id: 's' }, { segment_id: 's', conditions: [] }, { segment_id: 's', conditions: [{ ...rule, value: '' }] }]) {
    assert.equal(hasCampaignAudience(f as never), false, JSON.stringify(f))
  }
})
