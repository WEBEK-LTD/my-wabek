// Rules for campaign texts and audiences: node scripts/run-ts-tests.mjs tests/number-health
import test from 'node:test'
import assert from 'node:assert/strict'
import { emptyTemplateValues, freeTextParams, openPlaceholders } from '../../lib/campaign-text'
import { hasCampaignAudience } from '../../lib/segments'
import { linkContactId, linksForContact, ownLinkCodes } from '../../lib/link-safety'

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

test('only the short links of the account name the recipient, on any domain', () => {
  const id = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d', r = id.replace(/-/g, '')
  const text = 'https://waabek.com/l/spring, app.brand.example/l/spring?utm=x. https://waabek.com/l/other https://example.com/l/spring-sale my-l/spring'
  assert.equal(linksForContact(text, id, new Set(['spring'])),
    `https://waabek.com/l/spring/${r}, app.brand.example/l/spring/${r}?utm=x. https://waabek.com/l/other https://example.com/l/spring-sale my-l/spring`)
  assert.equal(linksForContact(text, id, new Set()), text)
  // The id is never in the query: the host may copy a query to the site behind the link
  assert.ok(!linksForContact('waabek.com/l/spring', id, new Set(['spring'])).includes('?'))
  // A link copied from a message someone received: the new recipient takes the place of the old one
  assert.equal(linksForContact(`waabek.com/l/spring/${'a'.repeat(32)}.`, id, new Set(['spring'])), `waabek.com/l/spring/${r}.`)
  assert.equal(linkContactId(r), id)
  for (const v of [undefined, '', 'abc', ['a'], id, r.slice(1)]) assert.equal(linkContactId(v), null, String(v))
})

test('the codes of a text are checked against the links of the account', async () => {
  const asked: unknown[] = []
  const query = { select: () => query, eq: (...a: unknown[]) => { asked.push(a); return query }, in: async (...a: unknown[]) => { asked.push(a); return { data: [{ short_code: 'spring' }], error: null } } }
  const db = { from: () => query } as never
  assert.deepEqual([...await ownLinkCodes(db, 'u1', 'waabek.com/l/spring https://waabek.com/l/other https://waabek.com/l/spring')], ['spring'])
  assert.deepEqual(asked, [['user_id', 'u1'], ['short_code', ['spring', 'other']]])
  assert.equal((await ownLinkCodes(db, 'u1', 'no link')).size, 0)
})
