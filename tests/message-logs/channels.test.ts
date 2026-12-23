// Email and Groups & Channels tabs: reason codes, status mapping, filters and
// copy (web en / ar / fr / tr with a "how to fix" hint, app en / ar).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  EMAIL_REASONS, GROUP_REASONS, emailErrorCode, emailFailureReason, groupErrorCode, groupFailureReason,
} from '../../lib/message-logs/reasons'
import {
  EMAIL_BUCKETS, EMAIL_STATUSES, GROUP_STATUSES, channelStatuses, emailBucket, emailCampaignFilter, emailViewToRow,
  groupBucket, groupViewToRow, searchText, type EmailViewRow, type GroupViewRow,
} from '../../lib/message-logs/channels'
import { parseFilters } from '../../lib/message-logs/query'

// ── Email reasons ────────────────────────────────────────────────────────────
test('emailErrorCode: provider answers and SMTP messages → short codes', () => {
  const cases: Array<[unknown, string]> = [
    ['sendgrid_401', 'provider_auth'], ['mailgun_403', 'provider_auth'], ['ses_429', 'provider_rate_limit'],
    ['sendgrid_503', 'provider_unavailable'], ['mailgun_400', 'provider_rejected'], ['ses_422', 'provider_rejected'],
    ['invalid_recipient', 'invalid_address'], ['not_configured', 'not_configured'], ['provider', 'not_configured'],
    ['smtp_host_not_allowed', 'not_configured'], ['suppressed', 'suppressed'], ['limit', 'limit'],
    ['Invalid login: 535 5.7.8 Username and Password not accepted', 'smtp_auth'],
    ['Email address is not verified. The following identities failed the check', 'domain_not_verified'],
    ['550 5.1.1 <x@y.z>: Recipient address rejected: User unknown', 'mailbox_unavailable'],
    ['452 4.2.2 Mailbox full', 'soft_bounce'],
    ['connect ECONNREFUSED 10.0.0.1:587', 'provider_unreachable'],
    ['Daily sending quota exceeded', 'provider_quota'],
    ['', 'send_failed'], [null, 'send_failed'], ['something odd happened!', 'send_failed'],
  ]
  for (const [input, want] of cases) assert.equal(emailErrorCode(input), want, String(input))
})

test('emailFailureReason: codes first, then the raw message', () => {
  const cases: Array<[unknown, unknown, string]> = [
    ['hard_bounce', null, 'email_hard_bounce'], ['soft_bounce', null, 'email_soft_bounce'], ['mailbox_unavailable', null, 'email_hard_bounce'],
    ['invalid_email', null, 'email_invalid_address'], ['no_email', null, 'email_no_address'], ['contact_not_found', null, 'email_no_address'],
    ['suppressed', null, 'email_suppressed'], ['complained', null, 'email_complained'], ['opted_out', null, 'email_opted_out'],
    ['plan_feature', null, 'email_plan'], ['account_suspended', null, 'email_account_suspended'], ['limit', null, 'email_quota'], ['not_configured', null, 'email_not_configured'],
    ['smtp_auth', null, 'email_smtp_auth'], ['provider_auth', null, 'email_smtp_auth'], ['domain_not_verified', null, 'email_domain_not_verified'],
    ['provider_quota', null, 'email_provider_quota'], ['provider_rate_limit', null, 'email_provider_rate_limit'],
    ['provider_unreachable', null, 'email_provider_unreachable'], ['empty', null, 'email_invalid_request'],
    ['campaign_cancelled', null, 'email_campaign_cancelled'], ['start_failed', null, 'email_campaign_failed'],
    ['SENDGRID_401', null, 'email_smtp_auth'],
    // Older rows: only the error text was stored.
    [null, 'sendgrid_403', 'email_smtp_auth'], [null, '550 user unknown', 'email_hard_bounce'],
    [null, 'Bounced address', 'email_hard_bounce'], [null, 'marked as spam', 'email_complained'],
    [null, null, 'email_unknown'], ['send_failed', 'weird', 'email_unknown'],
  ]
  for (const [code, msg, want] of cases) assert.equal(emailFailureReason(code, msg), want, `${code} / ${msg}`)
})

test('every email reason the brief asks for exists', () => {
  for (const r of ['email_hard_bounce', 'email_soft_bounce', 'email_invalid_address', 'email_suppressed', 'email_unsubscribed', 'email_provider_rejected', 'email_domain_not_verified', 'email_quota', 'email_smtp_auth']) {
    assert.ok((EMAIL_REASONS as readonly string[]).includes(r), r)
  }
})

// ── Group reasons ────────────────────────────────────────────────────────────
test('groupErrorCode: refines send_failed from the bridge message', () => {
  assert.equal(groupErrorCode('admins_only'), 'admins_only')
  assert.equal(groupErrorCode('not_connected', 'whatever'), 'not_connected')
  assert.equal(groupErrorCode('send_failed', '[wa-web] (413) Payload Too Large'), 'media_too_large')
  assert.equal(groupErrorCode('send_failed', 'rate-overlimit'), 'rate_limited')
  assert.equal(groupErrorCode('send_failed', 'not-authorized'), 'admins_only')
  assert.equal(groupErrorCode('send_failed', 'item-not-found'), 'group_not_found')
  assert.equal(groupErrorCode('send_failed', 'Unsafe media URL: private address'), 'media_error')
  assert.equal(groupErrorCode('send_failed', 'fetch failed'), 'wa_server_unreachable')
  assert.equal(groupErrorCode('send_failed', 'boom'), 'send_failed')
  assert.equal(groupErrorCode(null, null), 'send_failed')
})

test('groupFailureReason: codes and messages → reason keys', () => {
  const cases: Array<[unknown, unknown, string]> = [
    ['admins_only', null, 'group_not_admin'], ['not_in_group', null, 'group_left'], ['group_not_found', null, 'group_not_found'],
    ['not_connected', null, 'group_disconnected'], ['session_missing', null, 'group_disconnected'], ['media_too_large', null, 'group_media_too_large'],
    ['invalid_media', null, 'group_media_error'], ['rate_limited', null, 'group_rate_limited'], ['daily_cap', null, 'group_daily_cap'],
    ['not_channel_admin', null, 'group_channel_not_owned'], ['plan_feature', null, 'group_plan'], ['account_suspended', null, 'group_account_suspended'], ['text_required', null, 'group_invalid_content'],
    ['wa_server_unreachable', null, 'group_server_unreachable'],
    ['send_failed', 'file too large', 'group_media_too_large'], [null, 'not connected', 'group_disconnected'],
    ['send_failed', null, 'group_unknown'], [null, null, 'group_unknown'],
  ]
  for (const [code, msg, want] of cases) assert.equal(groupFailureReason(code, msg), want, `${code} / ${msg}`)
  for (const r of ['group_not_admin', 'group_not_found', 'group_left', 'group_disconnected', 'group_media_too_large', 'group_rate_limited', 'group_channel_not_owned']) {
    assert.ok((GROUP_REASONS as readonly string[]).includes(r), r)
  }
})

// ── Status mapping ──────────────────────────────────────────────────────────
const emailView = (o: Partial<EmailViewRow>): EmailViewRow => ({
  id: 'e1', created_at: '2026-12-01T10:00:00Z', kind: 'email_recipient', origin: 'campaign', campaign_id: 'c1', campaign_name: 'Promo',
  subject: 'Hi', email: 'a@b.co', name: null, contact_id: null, api_key_id: null, status: 'sent', error_code: null, error: null,
  sent_at: null, delivered_at: null, opened_at: null, clicked_at: null, bounced_at: null, complained_at: null, unsubscribed_at: null,
  open_count: 0, click_count: 0, ...o,
})

test('email buckets: every status in exactly one bucket; bounces fail, complaints reached the inbox', () => {
  const all = [...EMAIL_BUCKETS.success, ...EMAIL_BUCKETS.pending, ...EMAIL_BUCKETS.failed]
  assert.deepEqual([...all].sort(), [...EMAIL_STATUSES].sort())
  assert.equal(emailBucket('bounced'), 'failed')
  assert.equal(emailBucket('failed'), 'failed')
  assert.equal(emailBucket('queued'), 'pending')
  assert.equal(emailBucket('opened'), 'success')
  assert.equal(emailBucket('complained'), 'success')
  assert.equal(groupBucket('failed'), 'failed')
  assert.equal(groupBucket('sent'), 'success')
  assert.equal(groupBucket('pending'), 'pending')
})

test('emailViewToRow: reasons only on failed / bounced / complained / unsubscribed rows', () => {
  const ok = emailViewToRow(emailView({ status: 'opened', error_code: 'soft_bounce', error: 'x' }))
  assert.equal(ok.reason, null)
  assert.equal(ok.error_code, null)
  assert.equal(ok.bucket, 'success')
  const bounced = emailViewToRow(emailView({ status: 'bounced', error_code: 'hard_bounce', error: '550 user unknown' }))
  assert.equal(bounced.reason, 'email_hard_bounce')
  assert.equal(bounced.error_message, '550 user unknown')
  assert.equal(emailViewToRow(emailView({ status: 'unsubscribed' })).reason, 'email_unsubscribed')
  assert.equal(emailViewToRow(emailView({ status: 'complained' })).reason, 'email_complained')
  assert.equal(emailViewToRow(emailView({ status: 'failed', error_code: 'suppressed' })).reason, 'email_suppressed')
  assert.equal(emailViewToRow(emailView({ status: 'failed', error_code: null, error: 'sendgrid_401' })).reason, 'email_smtp_auth')
  const single = emailViewToRow(emailView({ kind: 'email_single', origin: 'api', status: 'weird' as string, email: '' }))
  assert.equal(single.kind, 'email_single')
  assert.equal(single.origin, 'api')
  assert.equal(single.status, 'sent')
  assert.equal(single.to, null)
})

test('groupViewToRow: content preview, media placeholder, reason on failures', () => {
  const base: GroupViewRow = {
    id: 'g1', created_at: '2026-12-01T10:00:00Z', kind: 'group_message', target_type: 'group', target_id: 't', target_name: 'Team',
    target_jid: '1203@g.us', instance_id: 'i', content: '  hello\n\nworld  ', media_type: null, media_filename: null,
    status: 'sent', error_code: null, error: null, send_id: null, sent_by: null,
  }
  const ok = groupViewToRow(base)
  assert.equal(ok.content, 'hello world')
  assert.equal(ok.reason, null)
  const media = groupViewToRow({ ...base, content: '', media_type: 'image' })
  assert.equal(media.content, '[image]')
  const failed = groupViewToRow({ ...base, kind: 'channel_post', target_type: 'channel', status: 'failed', error_code: 'not_channel_admin' })
  assert.equal(failed.kind, 'channel_post')
  assert.equal(failed.target_type, 'channel')
  assert.equal(failed.reason, 'group_channel_not_owned')
  assert.equal(groupViewToRow({ ...base, content: 'x'.repeat(300) }).content.length, 140)
})

// ── Filters ─────────────────────────────────────────────────────────────────
test('channelStatuses: buckets or one exact status per tab', () => {
  assert.deepEqual(channelStatuses('email', 'failed'), ['failed', 'bounced'])
  assert.deepEqual(channelStatuses('email', 'opened'), ['opened'])
  assert.equal(channelStatuses('email', 'read'), null)
  assert.deepEqual(channelStatuses('groups', 'success'), ['sent', 'delivered', 'read'])
  assert.deepEqual(channelStatuses('groups', 'failed'), ['failed'])
  assert.equal(channelStatuses('groups', 'opened'), null)
  assert.equal(channelStatuses('groups', ''), null)
  for (const st of GROUP_STATUSES) assert.deepEqual(channelStatuses('groups', st), [st])
})

test('searchText strips PostgREST syntax', () => {
  assert.equal(searchText('ali@example.com'), 'ali@example.com')
  assert.equal(searchText('a,b).or(x'), 'a b .or x') // dots stay (addresses); the value is quoted in or()
  assert.equal(searchText('"*%\\'), null)
  assert.equal(searchText('عرض الشتاء'), 'عرض الشتاء')
  assert.equal(searchText('x'), null)
  assert.equal(searchText('y'.repeat(200))!.length, 80)
})

test('emailCampaignFilter: id or single-send origin', () => {
  assert.deepEqual(emailCampaignFilter('API'), null)
  assert.deepEqual(emailCampaignFilter('api'), { origin: 'api' })
  assert.deepEqual(emailCampaignFilter('11111111-2222-3333-4444-555555555555'), { campaignId: '11111111-2222-3333-4444-555555555555' })
  assert.equal(emailCampaignFilter('drop table'), null)
})

test('parseFilters: email / groups tabs, API tab unchanged', () => {
  const now = Date.parse('2026-12-14T12:00:00Z')
  const e = parseFilters({ tab: 'email', status: 'bounced', campaign: 'journey', q: 'ali@x.co', channel: 'sms', instance_id: '11111111-2222-3333-4444-555555555555' }, now)
  assert.equal(e.tab, 'email')
  assert.deepEqual(e.statuses, ['bounced'])
  assert.equal(e.status, null)
  assert.equal(e.origin, 'journey')
  assert.equal(e.text, 'ali@x.co')
  assert.equal(e.q, null)
  assert.equal(e.channel, null)
  assert.equal(e.instanceId, null)
  const g = parseFilters({ tab: 'groups', status: 'failed', target_type: 'channel', target_id: '11111111-2222-3333-4444-555555555555', instance_id: '11111111-2222-3333-4444-555555555555' }, now)
  assert.equal(g.tab, 'groups')
  assert.equal(g.status, 'failed')
  assert.deepEqual(g.statuses, ['failed'])
  assert.equal(g.targetType, 'channel')
  assert.equal(g.targetId, '11111111-2222-3333-4444-555555555555')
  assert.equal(g.instanceId, '11111111-2222-3333-4444-555555555555')
  const a = parseFilters({ tab: 'api', q: '+966 50 123', status: 'failed' }, now)
  assert.equal(a.q, '96650123')
  assert.equal(a.statuses, null)
  assert.equal(a.text, null)
  assert.equal(parseFilters({ tab: 'nope' }, now).tab, 'api')
})

// ── Copy ────────────────────────────────────────────────────────────────────
const AR = /[؀-ۿ]/
const entries = (b: string) => new Map([...b.matchAll(/(?:^|[\s,{])([a-z][a-z0-9_]*): '((?:[^'\\]|\\.)*)'/g)].map(m => [m[1], m[2]]))
const web = fs.readFileSync(path.resolve('locales/dashboard/message-logs/channels.ts'), 'utf8')
const webBlock = (lang: string) => { const s = web.indexOf(`  ${lang}: {`); return entries(web.slice(s, web.indexOf('\n  },', s))) }

test('web: every email / group reason has text and a fix hint in en, ar, fr, tr', () => {
  const en = webBlock('en')
  for (const lang of ['ar', 'fr', 'tr']) assert.deepEqual([...webBlock(lang).keys()].sort(), [...en.keys()].sort(), lang)
  for (const r of [...EMAIL_REASONS, ...GROUP_REASONS]) {
    assert.ok(en.has(`r_${r}`), `r_${r}`)
    assert.ok(en.has(`fx_${r}`), `fx_${r}`)
  }
  for (const st of EMAIL_STATUSES) assert.ok(en.has(`es_${st}`), `es_${st}`)
  for (const st of GROUP_STATUSES) assert.ok(en.has(`gs_${st}`), `gs_${st}`)
  for (const [k, v] of webBlock('ar')) if (!/^[—%A-Za-z0-9 .:/-]*$/.test(v)) assert.ok(AR.test(v), `ar.${k}`)
  for (const lang of ['en', 'ar', 'fr', 'tr']) {
    const b = webBlock(lang)
    for (const [k, v] of en) assert.deepEqual((b.get(k)!.match(/\{\w+\}/g) || []).sort(), (v.match(/\{\w+\}/g) || []).sort(), `${lang}.${k}`)
  }
})

test('web: the component only asks for keys that exist', () => {
  const en = webBlock('en')
  const code = fs.readFileSync(path.resolve('components/message-logs/ChannelLogs.tsx'), 'utf8')
  for (const m of code.matchAll(/\bt\('([a-z0-9_]+)'/g)) assert.ok(en.has(m[1]), m[1])
})

test('mobile: Email / Groups keys in en and ar, every reason', () => {
  const mobile = fs.readFileSync(path.resolve('mobile/src/i18n/logs-channels.ts'), 'utf8')
  const block = (start: string, end: string) => { const s = mobile.indexOf(start); return entries(mobile.slice(s, mobile.indexOf(end, s))) }
  const en = block('const en = {', '} as const')
  const ar = block('const ar: {', '\n}\n')
  assert.deepEqual([...ar.keys()].sort(), [...en.keys()].sort())
  for (const r of [...EMAIL_REASONS, ...GROUP_REASONS]) assert.ok(en.has(`lc_r_${r}`), `lc_r_${r}`)
  for (const [k, v] of en) assert.ok(!AR.test(v), `en.${k}`)
  for (const [k, v] of ar) assert.ok(AR.test(v) || /^[A-Za-z ]+$/.test(v), `ar.${k}`)
  const code = fs.readFileSync(path.resolve('mobile/src/app/logs.tsx'), 'utf8')
  for (const m of code.matchAll(/\bc\('([a-z0-9_]+)'/g)) assert.ok(en.has(m[1]), m[1])
})
