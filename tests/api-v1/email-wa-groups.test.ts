// Public API v1 — email marketing and WhatsApp groups: request parsing and
// response shaping (lib/email-marketing/api-v1-core.ts, lib/wa-groups/api-v1-core.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  audienceFromQuery, campaignStatus, memberRef, pageParams, pagination, parseSingleSend, publicStats, SINGLE_SEND_STATUS, stringList,
} from '../../lib/email-marketing/api-v1-core'
import { cleanAudience, audienceComplete } from '../../lib/email-marketing/core'
import { parseGroupListQuery, publicGroup } from '../../lib/wa-groups/api-v1-core'

const ID = '2f7d1c1f-2a11-4c55-9b8d-0b8f6a4e3f0c'

test('page params: defaults, clamps, arrays from repeated query keys', () => {
  assert.deepEqual(pageParams({}), { page: 1, limit: 50 })
  assert.deepEqual(pageParams({ page: '3', limit: '500' }), { page: 3, limit: 100 })
  assert.deepEqual(pageParams({ page: '-2', limit: '0' }), { page: 1, limit: 50 })
  assert.deepEqual(pageParams({ page: ['2', '9'], limit: 'x' }), { page: 2, limit: 50 })
  assert.deepEqual(pagination(2, 50, 101), { page: 2, limit: 50, total: 101, has_more: true })
  assert.deepEqual(pagination(3, 50, 101), { page: 3, limit: 50, total: 101, has_more: false })
})

test('campaign status filter accepts only known statuses', () => {
  assert.equal(campaignStatus('sent'), 'sent')
  assert.equal(campaignStatus('paused_limit'), 'paused_limit')
  assert.equal(campaignStatus('nope'), null)
  assert.equal(campaignStatus(undefined), null)
})

test('string lists: array or comma string, trimmed, de-duplicated, capped', () => {
  assert.deepEqual(stringList(' vip, new ,vip,,', 20), ['vip', 'new'])
  assert.deepEqual(stringList(['a', 1, ' b ', 'a'], 20), ['a', 'b'])
  assert.deepEqual(stringList(['a', 'b', 'c'], 2), ['a', 'b'])
  assert.deepEqual(stringList(null, 5), [])
  assert.equal(stringList('x'.repeat(300), 1)[0].length, 100)
})

test('audience from the query string goes through cleanAudience', () => {
  const tags = cleanAudience(audienceFromQuery({ type: 'tags', tags: 'vip,new', tag_operator: 'all' }), ['lead'], ['champions'])
  assert.deepEqual(tags, { type: 'tags', tags: ['vip', 'new'], tag_operator: 'all' })
  assert.equal(audienceComplete(tags), true)
  const stages = cleanAudience(audienceFromQuery({ type: 'lifecycle', stages: 'lead,bogus' }), ['lead'], [])
  assert.deepEqual(stages, { type: 'lifecycle', stages: ['lead'] })
  const seg = cleanAudience(audienceFromQuery({ type: 'segment' }), [], [])
  assert.equal(audienceComplete(seg), false)
  assert.deepEqual(cleanAudience(audienceFromQuery({}), [], []), { type: 'all' })
})

test('member reference: contact_id, then email, then phone digits', () => {
  assert.deepEqual(memberRef({ contact_id: ID, email: 'a@b.co' }), { contact_id: ID })
  assert.deepEqual(memberRef({ contact_id: 'bad', email: ' A@B.co ' }), { email: 'a@b.co' })
  assert.deepEqual(memberRef({ phone: '+966 50 123 4567' }), { phone: '966501234567' })
  assert.equal(memberRef({ phone: '123' }), null)
  assert.equal(memberRef({}), null)
})

test('single send body: target, subject/body, limits, language', () => {
  const ok = parseSingleSend({ to: ' Sara@Example.com ', subject: 'Hello\r\nthere', body: ' Hi ', language: 'ar', name: 'Sara' })
  assert.deepEqual(ok, { ok: true, value: { to: 'sara@example.com', contact_id: null, name: 'Sara', subject: 'Hello there', body: 'Hi', language: 'ar' } })
  const byContact = parseSingleSend({ contact_id: ID, subject: 's', text: 'b', language: 'de' })
  assert.ok(byContact.ok && byContact.value.contact_id === ID && byContact.value.language === null && byContact.value.body === 'b')
  assert.deepEqual(parseSingleSend({ subject: 's', body: 'b' }), { ok: false, code: 'invalid_target' })
  assert.deepEqual(parseSingleSend({ to: 'a@b.co', subject: ' ', body: 'b' }), { ok: false, code: 'empty' })
  assert.deepEqual(parseSingleSend({ to: 'a@b.co', subject: 's', body: 'x'.repeat(5001) }), { ok: false, code: 'too_long' })
  assert.deepEqual(parseSingleSend({ to: 'a@b.co', subject: 's'.repeat(301), body: 'b' }), { ok: false, code: 'too_long' })
})

test('single send refusals map to stable HTTP statuses', () => {
  for (const code of ['plan_feature', 'not_configured', 'invalid_email', 'empty', 'suppressed', 'limit', 'provider_error']) {
    assert.ok(SINGLE_SEND_STATUS[code], code) // every sendMarketingEmail outcome is mapped
  }
  assert.equal(SINGLE_SEND_STATUS.suppressed, 403)
  assert.equal(SINGLE_SEND_STATUS.limit, 429)
  assert.equal(SINGLE_SEND_STATUS.provider_error, 502)
})

test('public stats add delivered = sent - bounced, never negative', () => {
  const base = { total: 10, queued: 1, sent: 8, failed: 1, bounced: 2, complained: 0, unsubscribed: 1, opened: 4, clicked: 2 }
  assert.equal(publicStats(base).delivered, 6)
  assert.equal(publicStats({ ...base, sent: 0, bounced: 3 }).delivered, 0)
})

test('wa groups list query', () => {
  assert.deepEqual(parseGroupListQuery({}), { instanceId: null, includeLeft: false, q: '', page: 1, limit: 50 })
  const f = parseGroupListQuery({ instance_id: ID, include_left: 'true', q: ' 50%_off,(x) ', page: '2', limit: '20' })
  assert.equal(f.instanceId, ID)
  assert.equal(f.includeLeft, true)
  assert.equal(f.q, '50  off  x') // PostgREST pattern / filter characters removed
  assert.equal(f.page, 2)
  assert.equal(f.limit, 20)
  assert.equal(parseGroupListQuery({ instance_id: 'nope' }).instanceId, null)
})

test('wa groups public row: can_post, left, no user_id', () => {
  const g = publicGroup({ id: ID, user_id: 'secret', instance_id: ID, jid: '1203630@g.us', subject: 'Team', announce: true, is_admin: false, left_at: null })
  assert.equal(g.can_post, false)
  assert.equal(g.left, false)
  assert.equal('user_id' in g, false)
  assert.equal(publicGroup({ announce: true, is_admin: true }).can_post, true)
  assert.equal(publicGroup({ announce: false, left_at: '2026-01-01' }).left, true)
})
