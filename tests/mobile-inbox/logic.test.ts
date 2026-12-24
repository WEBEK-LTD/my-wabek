// Pure rules of the mobile inbox (mobile/src/lib/inbox/logic.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  channelOf, composerState, metaWindow, smsSegments, threadSubject, matchesAiFilter, insightBadges, aiFeatureOn,
  mentionToken, splitMentions, mentionsOf, mentionQuery, insertMention, inboxPushRoute, chatHref, reviewRuns, extraFiles, CHANNEL_LIMITS,
} from '../../mobile/src/lib/inbox/logic'
import { CHANNEL_LIMITS as SERVER_LIMITS } from '../../lib/channels/types'
import { isCloud } from '../../mobile/src/lib/types'
import { metaWindow as serverWindow, smsSegments as serverSegments } from '../../lib/channels/rules'

const H = 3600 * 1000
const NOW = Date.parse('2026-12-11T12:00:00Z')
const U1 = '11111111-1111-4111-8111-111111111111'
const U2 = '22222222-2222-4222-8222-222222222222'

test('limits match the server', () => {
  for (const [ch, lim] of Object.entries(CHANNEL_LIMITS)) {
    const s = SERVER_LIMITS[ch as keyof typeof SERVER_LIMITS]
    assert.equal(lim.maxText, s.maxText, ch)
    assert.equal(lim.attachments, s.attachments, ch)
    assert.equal(lim.window, s.window, ch)
  }
})

test('meta window and SMS parts agree with the server', () => {
  for (const ago of [null, 1 * H, 23.9 * H, 25 * H, 6 * 24 * H, 8 * 24 * H]) {
    const at = ago === null ? null : new Date(NOW - ago).toISOString()
    assert.deepEqual(metaWindow(at, NOW), serverWindow(at, NOW))
  }
  for (const t of ['', 'hi', 'x'.repeat(160), 'x'.repeat(161), 'مرحبا', 'م'.repeat(71), '{}[]'.repeat(50)]) {
    assert.equal(smsSegments(t), serverSegments(t).segments, t.slice(0, 10))
  }
})

test('channel of an inbox row', () => {
  assert.equal(channelOf({ channel: 'whatsapp' }), 'whatsapp')
  assert.equal(channelOf({ channel: 'instagram', channel_account_id: 'a' }), 'instagram')
  assert.equal(channelOf({ channel: 'instagram', channel_account_id: null, channel_account: null }), 'instagram') // the account was removed
  assert.equal(channelOf({ channel: null }), 'whatsapp')
  assert.equal(channelOf({ channel_account_id: 'a', channel_account: { channel: 'email' } }), 'email')
  assert.equal(channelOf({ channel: 'fax', channel_account_id: 'a' }), 'whatsapp')
})

test('composer state per channel', () => {
  const recent = new Date(NOW - 2 * H).toISOString()
  const ig = composerState('instagram', 'x'.repeat(1001), recent, NOW)
  assert.equal(ig.over, 1)
  assert.equal(ig.blocked, true)
  assert.equal(ig.window?.mode, 'standard')
  const old = composerState('messenger', 'hello', new Date(NOW - 3 * 24 * H).toISOString(), NOW)
  assert.equal(old.window?.mode, 'human_agent')
  assert.equal(old.blocked, false)
  assert.equal(composerState('messenger', 'hello', null, NOW).blocked, true)
  const sms = composerState('sms', 'x'.repeat(200), null, NOW)
  assert.equal(sms.window, null)
  assert.equal(sms.attachments, false)
  assert.equal(sms.smsParts, 2)
  assert.equal(composerState('telegram', 'x'.repeat(3990), null, NOW).nearLimit, true)
  assert.equal(composerState('telegram', 'short', null, NOW).nearLimit, false)
})

test('email subject comes from the latest message meta', () => {
  assert.equal(threadSubject([]), null)
  assert.equal(threadSubject([{ created_at: '1', meta: { subject: 'Order 12' } }, { created_at: '2', meta: { subject: 'Re: Order 12' } }, { created_at: '3', meta: null }]), 'Re: Order 12')
})

test('a message with several files shows them all, the first one once', () => {
  const file = (n: number, mime = 'image/jpeg') => ({ url: `https://files.example/${n}`, mime, filename: null, size: 1 })
  const m = { media_url: file(1).url, meta: { attachments: [file(1), file(2), file(3, 'application/pdf'), { url: 'javascript:x' }, null] } }
  assert.deepEqual(extraFiles(m).map(f => [f.url, f.mime]), [[file(2).url, 'image/jpeg'], [file(3).url, 'application/pdf']])
  assert.deepEqual([extraFiles({ media_url: 'x', meta: null }), extraFiles({ meta: { subject: 'Hi' } })], [[], []])
})

test('AI filters and badges', () => {
  assert.equal(matchesAiFilter({ sentiment: 'angry' }, 'unhappy'), true)
  assert.equal(matchesAiFilter({ sentiment: 'negative' }, 'unhappy'), true)
  assert.equal(matchesAiFilter({ sentiment: 'neutral' }, 'unhappy'), false)
  assert.equal(matchesAiFilter({ intent: 'high' }, 'hot'), true)
  assert.equal(matchesAiFilter({ intent: 'medium' }, 'hot'), false)
  assert.equal(matchesAiFilter(undefined, 'hot'), false)
  assert.equal(matchesAiFilter(undefined, null), true)
  assert.deepEqual(insightBadges({ sentiment: 'positive', intent: 'low' }), { sentiment: null, intent: null })
  assert.deepEqual(insightBadges({ sentiment: 'angry', intent: 'high' }), { sentiment: 'angry', intent: 'high' })
})

test('an AI feature needs plan, account switch and its own switch', () => {
  const s = { access: { features: { sentiment: true, summary: true, translation: false } }, settings: { enabled: true, sentiment_enabled: true } }
  assert.equal(aiFeatureOn(s, 'sentiment'), true)
  assert.equal(aiFeatureOn(s, 'summary'), true)
  assert.equal(aiFeatureOn(s, 'translation'), false)
  assert.equal(aiFeatureOn({ ...s, settings: { enabled: false, sentiment_enabled: true } }, 'sentiment'), false)
  assert.equal(aiFeatureOn({ ...s, settings: { enabled: true, sentiment_enabled: false } }, 'sentiment'), false)
  assert.equal(aiFeatureOn(null, 'summary'), false)
})

test('mentions: token, split, typing, insert', () => {
  assert.equal(mentionToken('Sara (ops) [x]', U1), `@[Sara ops x](${U1}) `)
  const body = `Hi @[Sara](${U1}) and @[Omar](${U2}), see @[Sara](${U1})`
  const parts = splitMentions(body)
  assert.deepEqual(parts[0], { text: 'Hi ' })
  assert.deepEqual(parts[1], { mention: 'Sara', id: U1 })
  assert.deepEqual(mentionsOf(body), [U1, U2])
  assert.equal(mentionQuery('hello @sa'), 'sa')
  assert.equal(mentionQuery('@'), '')
  assert.equal(mentionQuery('mail a@b'), null)
  assert.equal(insertMention('hello @sa', 'Sara', U1), `hello @[Sara](${U1}) `)
})

test('push routes', () => {
  assert.equal(inboxPushRoute({ kind: 'ai_handoff', route: 'inbox', contact_id: U1, conversation_id: U2 }), `/chat/${U2}?contact=${U1}`)
  assert.equal(inboxPushRoute({ kind: 'no_reply', route: 'inbox', contact_id: U1 }), `/chat/latest?contact=${U1}`)
  assert.equal(inboxPushRoute({ kind: 'message', route: 'inbox', instance_id: U1 }), '/inbox')
  assert.equal(inboxPushRoute({ kind: 'ai_review_pending', route: 'ai_review' }), '/ai-review')
  assert.equal(inboxPushRoute({ kind: 'team_chat', route: 'inbox', channel_id: U1 }), `/team-chat/${U1}`)
  assert.equal(inboxPushRoute({ kind: 'team_chat', route: 'inbox' }), '/team-chat')
  assert.equal(inboxPushRoute({ kind: 'portal_ticket_reply', route: 'crm_ticket', ticket_id: U1 }), `/tickets/${U1}`)
  assert.equal(inboxPushRoute({ kind: 'google_review_negative', route: 'google_reviews' }), '/reviews')
  assert.equal(inboxPushRoute({ kind: 'automation_notify', route: 'tasks', deal_id: U1 }), `/deals/${U1}`)
  assert.equal(inboxPushRoute({ kind: 'crm_mention', route: 'contact', contact_id: U1 }), `/contact/${U1}`)
  assert.equal(inboxPushRoute({ route: 'reports' }), '/reports')
  assert.equal(inboxPushRoute({ kind: 'morning_brief', route: 'tasks' }), '/reports/brief')
  assert.equal(inboxPushRoute({ kind: 'task_reminder', route: 'tasks' }), null)
  // Ids are validated: nothing injected into the path.
  assert.equal(inboxPushRoute({ kind: 'ai_handoff', contact_id: '../admin' }), '/inbox')
  assert.equal(chatHref('', U1), `/chat/latest?contact=${U1}`)
})

test('review queue groups a turn and its planned actions', () => {
  const t0 = new Date(NOW - 2 * H).toISOString()
  const old = new Date(NOW - 30 * H).toISOString()
  const runs = reviewRuns([
    { id: '1', run_id: 'r1', kind: 'reply', status: 'pending_review', contact_id: U1, reply_text: 'Hello!', created_at: t0 },
    { id: '2', run_id: 'r1', kind: 'book', status: 'pending_review', contact_id: U1, created_at: t0 },
    { id: '3', run_id: 'r1', kind: 'book', status: 'pending_review', contact_id: U1, created_at: t0 },
    { id: '4', run_id: 'r2', kind: 'reply', status: 'pending_review', contact_id: U2, reply_text: 'Old', created_at: old },
    { id: '5', run_id: 'r3', kind: 'reply', status: 'done', contact_id: U2, reply_text: 'sent', created_at: t0 },
    { id: '6', run_id: 'r4', kind: 'book', status: 'pending_review', contact_id: U2, created_at: t0 },
  ], NOW)
  assert.equal(runs.length, 2)
  assert.equal(runs[0].runId, 'r2')
  assert.equal(runs[0].expired, true)
  assert.deepEqual(runs[1].actions, ['book'])
  assert.equal(runs[1].reply, 'Hello!')
  assert.equal(runs[1].expired, false)
})

test('the kind of a number comes from instance_type, the old type column can be wrong', () => {
  assert.equal(isCloud({ instance_type: 'cloud_api', type: 'wa_web' }), true)
  assert.equal(isCloud({ instance_type: 'wa_web', type: 'cloud_api' }), false)
  assert.equal(isCloud({ instance_type: null, type: 'cloud_api' }), true)
  assert.equal(isCloud(null), false)
})
