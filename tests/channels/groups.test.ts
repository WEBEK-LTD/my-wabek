import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  isGroupJid, isNewsletterJid, phoneFromJid, senderPhone, memberPhone, planExport, groupTag, consentRecord, preview,
  parseGroupInbound, cleanServerGroups, canPost, parseChannelRef, cleanChannelMeta, canPostToChannel, cleanSendInput,
  dailyCap, remainingToday, paceDelayMs, PACE_MIN_MS, PACE_MAX_MS, utcDayStart, DEFAULT_DAILY_CAP,
} from '../../lib/wa-groups/core'

test('jid validation', () => {
  assert.equal(isGroupJid('120363042345678901@g.us'), true)
  assert.equal(isGroupJid('966501234567-1612345678@g.us'), true)
  assert.equal(isGroupJid('966501234567@s.whatsapp.net'), false)
  assert.equal(isGroupJid('abc@g.us'), false)
  assert.equal(isGroupJid(null), false)
  assert.equal(isNewsletterJid('120363144038483540@newsletter'), true)
  assert.equal(isNewsletterJid('1203-63@newsletter'), false)
})

test('participant → phone', () => {
  assert.equal(phoneFromJid('966501234567@s.whatsapp.net'), '966501234567')
  assert.equal(phoneFromJid('966501234567:12@s.whatsapp.net'), '966501234567')
  assert.equal(phoneFromJid('123456789012345@lid'), null)
  assert.equal(phoneFromJid('12@s.whatsapp.net'), null)
  assert.equal(senderPhone({ participant: '99999999999@lid', participantPn: '905321234567@s.whatsapp.net' }), '905321234567')
  assert.equal(senderPhone({ participant: '201001234567@s.whatsapp.net' }), '201001234567')
  assert.equal(senderPhone({ participant: '99999999999@lid' }), null)
  assert.equal(memberPhone({ id: '1@lid', phoneJid: '212612345678@s.whatsapp.net' }), '212612345678')
  assert.equal(memberPhone({ id: '1@lid', phoneJid: null }), null)
})

test('consented export plan: create / tag / skip', () => {
  const members = [
    { id: '966500000001@s.whatsapp.net', phoneJid: '966500000001@s.whatsapp.net' },
    { id: '966500000002@s.whatsapp.net', phoneJid: '966500000002@s.whatsapp.net' },
    { id: '966500000002@s.whatsapp.net', phoneJid: '966500000002@s.whatsapp.net' }, // duplicate
    { id: '1234@lid', phoneJid: null },                                              // hidden number
    { id: '966500000009@s.whatsapp.net', phoneJid: '966500000009@s.whatsapp.net' }, // the number itself
    { id: '966500000003@s.whatsapp.net', phoneJid: '966500000003@s.whatsapp.net' },
  ]
  const existing = new Set(['966500000002'])
  assert.deepEqual(planExport(members, existing, { tagExisting: false, ownPhone: '+966 500000009' }),
    { create: ['966500000001', '966500000003'], tag: [], skipped: 4 })
  assert.deepEqual(planExport(members, existing, { tagExisting: true, ownPhone: '966500000009' }),
    { create: ['966500000001', '966500000003'], tag: ['966500000002'], skipped: 3 })
  assert.deepEqual(planExport(members, existing, { tagExisting: true, only: ['+966500000003'] }),
    { create: ['966500000003'], tag: [], skipped: 5 })
})

test('group tag and consent record', () => {
  assert.equal(groupTag('Riyadh {VIP} customers'), 'group: Riyadh VIP customers')
  assert.equal(groupTag(''), 'group: WhatsApp')
  assert.ok(groupTag('x'.repeat(80)).length <= 40)
  const c = consentRecord({ groupSubject: 'VIP', groupJid: '120363042345678901@g.us', by: 'u1', at: '2026-01-01T00:00:00.000Z', note: 'asked in group' })
  assert.equal(c.wa_group_consent.source, 'whatsapp_group')
  assert.equal(c.wa_group_consent.group, 'VIP')
  assert.equal(c.wa_group_consent.note, 'asked in group')
})

test('preview', () => {
  assert.equal(preview('hello   world', 'text', 'Ali'), 'Ali: hello world')
  assert.equal(preview('', 'image'), '[image]')
  assert.equal(preview('a'.repeat(200)).length, 120)
})

test('group inbound payload parsing', () => {
  const p = parseGroupInbound({
    from: '120363042345678901@g.us', messageId: 'ABC', pushName: 'Sara', type: 'text', text: 'Hi all',
    participant: '5555@lid', participantPn: '971501234567@s.whatsapp.net', timestamp: 1767225600,
  })
  assert.ok(p)
  assert.equal(p!.senderPhone, '971501234567')
  assert.equal(p!.senderJid, '971501234567@s.whatsapp.net')
  assert.equal(p!.at, '2026-01-01T00:00:00.000Z')
  assert.equal(parseGroupInbound({ from: '971501234567', text: 'x' }), null)
  assert.equal(parseGroupInbound({ from: '120363042345678901@g.us', type: 'text', text: '' }), null) // a reaction or a deleted message
  const unknownType = parseGroupInbound({ from: '120363042345678901@g.us', type: 'poll', caption: 'cap' })!
  assert.equal(unknownType.type, 'text')
  assert.equal(unknownType.text, 'cap')
})

test('server groups cleaning and posting rights', () => {
  const g = cleanServerGroups({ groups: [
    { jid: '120363042345678901@g.us', subject: 'Team', size: 12, isAdmin: true, announce: false },
    { jid: '120363000000000001@g.us', subject: 'Community', isCommunity: true },
    { jid: 'bad', subject: 'x' },
    null,
  ] })
  assert.equal(g.length, 1)
  assert.equal(g[0].size, 12)
  assert.deepEqual(cleanServerGroups({}), [])
  assert.equal(canPost({ announce: true, is_admin: false }), false)
  assert.equal(canPost({ announce: true, is_admin: true }), true)
  assert.equal(canPost({ announce: false, is_admin: false }), true)
})

test('channel references and metadata', () => {
  assert.deepEqual(parseChannelRef('https://whatsapp.com/channel/0029VaABCDEFGHIJKLMN12345'), { invite: '0029VaABCDEFGHIJKLMN12345' })
  assert.deepEqual(parseChannelRef('120363144038483540@newsletter'), { jid: '120363144038483540@newsletter' })
  assert.deepEqual(parseChannelRef('0029VaABCDEFGHIJKLMN12345'), { invite: '0029VaABCDEFGHIJKLMN12345' })
  assert.equal(parseChannelRef('https://example.com/channel/x'), null)
  assert.equal(parseChannelRef(''), null)
  const m = cleanChannelMeta({ newsletter: { id: '120363144038483540@newsletter', thread_metadata: { name: { text: 'Shop news' }, description: { text: 'Offers' }, invite: '0029Va', subscribers_count: '1520' }, viewer_metadata: { role: 'owner' } } })
  assert.deepEqual(m, { jid: '120363144038483540@newsletter', name: 'Shop news', description: 'Offers', invite: '0029Va', subscribers: 1520, role: 'OWNER' })
  assert.equal(cleanChannelMeta({ id: 'x' }), null)
  assert.equal(canPostToChannel('ADMIN'), true)
  assert.equal(canPostToChannel('SUBSCRIBER'), false)
})

test('send input validation', () => {
  assert.deepEqual(cleanSendInput({}), { error: 'text_required' })
  assert.deepEqual(cleanSendInput({ text: 'x'.repeat(5000) }), { error: 'text_too_long' })
  assert.deepEqual(cleanSendInput({ media_url: 'http://insecure/x.jpg' }), { error: 'invalid_media' })
  const ok = cleanSendInput({ text: ' Hello ', media_url: 'https://cdn.example.com/a.jpg', media_type: 'image' })
  assert.ok(!('error' in ok))
  assert.equal((ok as { text: string }).text, 'Hello')
  const doc = cleanSendInput({ media_url: 'https://cdn.example.com/a.pdf', media_type: 'exe' }) as { media_type: string }
  assert.equal(doc.media_type, 'document')
})

test('daily cap and pacing math', () => {
  assert.equal(dailyCap(undefined), DEFAULT_DAILY_CAP)
  assert.equal(dailyCap('50'), 50)
  assert.equal(dailyCap('-3'), DEFAULT_DAILY_CAP)
  assert.equal(dailyCap('999999'), 5000)
  assert.equal(remainingToday(200, 150), 50)
  assert.equal(remainingToday(200, 260), 0)
  assert.equal(paceDelayMs(0), PACE_MIN_MS)
  assert.equal(paceDelayMs(1), PACE_MAX_MS)
  assert.equal(paceDelayMs(2), PACE_MAX_MS)
  assert.equal(paceDelayMs(NaN), Math.round((PACE_MIN_MS + PACE_MAX_MS) / 2))
  assert.equal(utcDayStart(new Date('2026-03-05T23:59:00+03:00')), '2026-03-05T00:00:00.000Z')
})
