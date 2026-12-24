import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import {
  parseMetaWebhook, metaWindow, metaSendBody, parseTelegramUpdate, twilioSignature, verifyTwilioSignature,
  parseTwilioInbound, parseInfobipInbound, smsSegments, parseAddress, headerFrom, stripQuotedReply,
  contentOf, verifyMailgunSignature, parseInboundEmail, htmlToText, replySubject, storedMessageId, TELEGRAM_TOKEN_RE,
} from '../../lib/channels/core'
import { fitText, textApart, textSize } from '../../lib/channels/rules'
import { tgMethod } from '../../lib/channels/providers/telegram'
import { placeholderPhone, isPlaceholderPhone, displayPhone, CHANNEL_LIMITS, isExtraChannel } from '../../lib/channels/types'

test('meta webhook: messenger text, attachment, echo and receipts', () => {
  const r = parseMetaWebhook({
    object: 'page',
    entry: [{
      id: 'PAGE1', time: 1, messaging: [
        { sender: { id: 'PSID1' }, recipient: { id: 'PAGE1' }, timestamp: 1700000000000, message: { mid: 'm1', text: 'Hello' } },
        { sender: { id: 'PSID1' }, recipient: { id: 'PAGE1' }, timestamp: 1700000000001, message: { mid: 'm2', attachments: [{ type: 'image', payload: { url: 'https://cdn.example/x.jpg' } }] } },
        { sender: { id: 'PAGE1' }, recipient: { id: 'PSID1' }, timestamp: 1700000000002, message: { mid: 'm3', text: 'from page', is_echo: true } },
        { sender: { id: 'PSID1' }, recipient: { id: 'PAGE1' }, read: { watermark: 1700000000003 } },
        { sender: { id: 'PSID1' }, recipient: { id: 'PAGE1' }, message: { mid: 'm4', is_deleted: true } },
      ],
    }],
  })
  assert.equal(r.channel, 'messenger')
  assert.equal(r.messages.length, 3)
  assert.deepEqual([r.messages[0].senderId, r.messages[0].text, r.messages[0].type], ['PSID1', 'Hello', 'text'])
  assert.equal(r.messages[1].type, 'image')
  assert.equal(r.messages[1].attachments[0].url, 'https://cdn.example/x.jpg')
  assert.equal(r.messages[2].echo, true)
  assert.equal(r.messages[2].senderId, 'PSID1', 'an echo belongs to the customer thread')
  assert.equal(r.statuses[0].kind, 'read')
  assert.equal(parseMetaWebhook({ object: 'instagram', entry: [] }).channel, 'instagram')
  assert.equal(parseMetaWebhook({ object: 'whatsapp_business_account' }).channel, null)
})

test('meta window: 24h standard, 7 days human agent, then closed', () => {
  const now = Date.parse('2026-12-10T12:00:00Z')
  assert.equal(metaWindow('2026-12-10T00:00:00Z', now).mode, 'standard')
  assert.equal(metaWindow('2026-12-08T00:00:00Z', now).mode, 'human_agent')
  assert.equal(metaWindow('2026-12-01T00:00:00Z', now).mode, 'closed')
  assert.equal(metaWindow(null, now).mode, 'closed')
  const tagged = metaSendBody('PSID', { text: 'hi' }, 'human_agent')
  assert.equal(tagged.messaging_type, 'MESSAGE_TAG')
  assert.equal((tagged as { tag?: string }).tag, 'HUMAN_AGENT')
  assert.equal(metaSendBody('PSID', { text: 'hi' }, 'standard').messaging_type, 'RESPONSE')
  assert.deepEqual(metaSendBody('P', { attachment: { type: 'image', url: 'https://x/y.png' } }, 'standard').message, { attachment: { type: 'image', payload: { url: 'https://x/y.png', is_reusable: false } } })
})

test('telegram update: private text, photo, own contact card; groups ignored', () => {
  const base = { update_id: 1, message: { message_id: 7, date: 1700000000, chat: { id: 555, type: 'private' }, from: { id: 555, is_bot: false, first_name: 'Sara', last_name: 'A', username: 'sara' } } }
  const t = parseTelegramUpdate({ ...base, message: { ...base.message, text: 'مرحبا' } }, 'BOT')!
  assert.deepEqual([t.senderId, t.text, t.name, t.username, t.timestamp], ['555', 'مرحبا', 'Sara A', 'sara', 1700000000000])
  const p = parseTelegramUpdate({ ...base, message: { ...base.message, photo: [{ file_id: 'small', file_size: 10 }, { file_id: 'big', file_size: 99 }], caption: 'look' } }, 'BOT')!
  assert.equal(p.type, 'image'); assert.equal(p.attachments[0].fileId, 'big'); assert.equal(p.text, 'look')
  const c = parseTelegramUpdate({ ...base, message: { ...base.message, contact: { phone_number: '+90 555 111 2233', user_id: 555 } } }, 'BOT')!
  assert.equal(c.sharedPhone, '905551112233')
  const tg = (extra: Record<string, unknown>) => parseTelegramUpdate({ ...base, message: { ...base.message, ...extra } }, 'BOT')
  const other = tg({ contact: { phone_number: '+1 555', first_name: 'Omar', user_id: 1 } })!
  assert.deepEqual([other.sharedPhone, /Omar.*555/.test(other.text)], [null, true], "someone else's card is not the sender's phone")
  // What Telegram tells about without giving it is stored as such; its own notices are not messages.
  const poll = tg({ poll: { id: 'p' } })!
  assert.deepEqual([poll.text, poll.unsupported, contentOf(poll)], ['', true, '[unsupported]'])
  assert.equal(tg({ pinned_message: {} }), null)
  assert.deepEqual([tg({ video_note: { file_id: 'v' } })!.type, tg({ animation: { file_id: 'a' }, document: { file_id: 'a' } })!.attachments.length], ['video', 1])
  assert.match(tg({ location: { latitude: 30.1, longitude: 31.2 }, venue: { title: 'Shop', address: 'Tahrir 1', location: { latitude: 30.1, longitude: 31.2 } } })!.text, /Shop[\s\S]*Tahrir 1[\s\S]*30\.1/)
  assert.equal(parseTelegramUpdate({ ...base, message: { ...base.message, chat: { id: -1, type: 'group' }, text: 'x' } }, 'BOT'), null)
  assert.equal(parseTelegramUpdate({ edited_message: {} }, 'BOT'), null)
  assert.ok(TELEGRAM_TOKEN_RE.test('123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw0'))
  assert.ok(!TELEGRAM_TOKEN_RE.test('not-a-token'))
})

test('meta: a kind without content is kept as unsupported', () => {
  const [m] = parseMetaWebhook({ object: 'instagram', entry: [{ id: 'IG1', messaging: [{ sender: { id: 'P' }, recipient: { id: 'IG1' }, message: { mid: 'u1', is_unsupported: true } }] }] }).messages
  assert.deepEqual([m.text, m.unsupported, contentOf(m)], ['', true, '[unsupported]'])
})

test('text limits: Instagram counts bytes; a file and its text', () => {
  assert.deepEqual([textSize('instagram', 'مرحبا'), textSize('messenger', 'مرحبا'), textSize('instagram', '😀')], [10, 5, 4])
  assert.equal(fitText('instagram', 'م'.repeat(600), 1000).length, 500)
  assert.equal(fitText('instagram', 'a😀', 4), 'a', 'no half characters')
  assert.deepEqual([textApart('instagram', 'hi'), textApart('telegram', 'hi'), textApart('telegram', 'x'.repeat(1025)), textApart('email', 'x'.repeat(5000)), textApart('messenger', ' ')], [true, false, true, false, false])
})

test('telegram: the way each kind of file is sent', () => {
  const by = (contentType: string, mb = 1) => tgMethod({ contentType, content: { length: mb * 1024 * 1024 } })[0]
  assert.deepEqual(['image/jpeg', 'image/gif', 'image/heic', 'video/mp4', 'video/quicktime', 'audio/ogg', 'audio/mpeg', 'audio/wav', 'application/msword'].map(m => by(m)),
    ['sendPhoto', 'sendAnimation', 'sendDocument', 'sendVideo', 'sendDocument', 'sendVoice', 'sendAudio', 'sendDocument', 'sendDocument'])
  assert.equal(by('image/png', 12), 'sendDocument')
})

test('twilio signature and inbound parsing', () => {
  const url = 'https://waabek.com/api/channels/webhooks/sms/abc'
  const params = { To: '+15005550006', From: '+201001234567', Body: 'Hi', MessageSid: 'SM1', NumMedia: '0' }
  const expected = createHmac('sha1', 'tok').update(url + 'BodyHiFrom+201001234567MessageSidSM1NumMedia0To+15005550006').digest('base64')
  assert.equal(twilioSignature('tok', url, params), expected)
  assert.ok(verifyTwilioSignature('tok', url, params, expected))
  assert.ok(!verifyTwilioSignature('tok', url, { ...params, Body: 'Changed' }, expected))
  assert.ok(!verifyTwilioSignature('', url, params, expected))
  const m = parseTwilioInbound({ ...params, NumMedia: '1', MediaUrl0: 'https://api.twilio.com/m.jpg', MediaContentType0: 'image/jpeg' })!
  assert.deepEqual([m.senderId, m.accountExternalId, m.messageId, m.type], ['201001234567', '15005550006', 'SM1', 'image'])
  const ib = parseInfobipInbound({ results: [{ messageId: 'ib1', from: '905321112233', to: '447860099299', text: 'Selam', receivedAt: '2026-12-01T10:00:00.000+0000' }, { from: '' }] })
  assert.equal(ib.length, 1); assert.equal(ib[0].text, 'Selam')
})

test('sms segments: GSM-7 vs UCS-2', () => {
  assert.deepEqual(smsSegments('a'.repeat(160)), { encoding: 'gsm7', units: 160, segments: 1, perSegment: 160 })
  assert.equal(smsSegments('a'.repeat(161)).segments, 2)
  assert.equal(smsSegments('€'.repeat(80)).units, 160, 'extension characters count twice')
  assert.equal(smsSegments('مرحبا').encoding, 'ucs2')
  assert.equal(smsSegments('م'.repeat(71)).segments, 2)
  assert.equal(smsSegments('').segments, 0)
})

test('email parsing: addresses, headers, quoted replies, providers', () => {
  assert.deepEqual(parseAddress('"Ali K." <Ali@Example.com>'), { email: 'ali@example.com', name: 'Ali K.' })
  assert.deepEqual(parseAddress('a@b.co'), { email: 'a@b.co', name: null })
  assert.deepEqual(parseAddress('nope'), { email: null, name: null })
  assert.equal(headerFrom('Subject: x\r\nIn-Reply-To:\r\n <abc@x>\r\nTo: y', 'In-Reply-To'), '<abc@x>')
  assert.equal(stripQuotedReply('Thanks!\n\nOn Mon, 1 Dec 2026, Shop <s@x.com> wrote:\n> old'), 'Thanks!')
  assert.equal(stripQuotedReply('Merci\n-----Original Message-----\nold'), 'Merci')
  assert.equal(stripQuotedReply('ok\n> quoted'), 'ok')
  const mg = parseInboundEmail('mailgun', { from: 'Ali <ali@x.com>', recipient: 'support@shop.com', subject: 'Order', 'stripped-text': 'Where is it?', 'Message-Id': '<m1@x.com>', 'In-Reply-To': '<prev@shop.com>' })!
  assert.deepEqual([mg.senderId, mg.accountExternalId, mg.messageId, mg.text, mg.inReplyTo, mg.name], ['ali@x.com', 'support@shop.com', 'm1@x.com', 'Where is it?', '<prev@shop.com>', 'Ali'])
  const sg = parseInboundEmail('sendgrid', { from: 'b@y.com', to: 'Support <support@shop.com>', subject: 'Hi', text: 'Hello\n> q', headers: 'Message-ID: <s1@y.com>\nX: 1', envelope: '{"to":["support@shop.com"],"from":"b@y.com"}' })!
  assert.deepEqual([sg.accountExternalId, sg.text, sg.messageId], ['support@shop.com', 'Hello', 's1@y.com'])
  const pm = parseInboundEmail('postmark', { FromFull: { Email: 'C@Z.com', Name: 'Cem' }, To: 'support@shop.com', Subject: 'S', TextBody: 'body', StrippedTextReply: 'reply only', Headers: [{ Name: 'Message-ID', Value: '<p1@z.com>' }] })!
  assert.deepEqual([pm.senderId, pm.text, pm.messageId, pm.name], ['c@z.com', 'reply only', 'p1@z.com', 'Cem'])
  assert.equal(parseInboundEmail('postmark', { From: 'garbage' }), null)
  assert.equal(htmlToText('<p>Hi&nbsp;<b>there</b></p><br>x'), 'Hi there\n\nx')
  assert.equal(replySubject('Order 12'), 'Re: Order 12')
  assert.equal(replySubject('RE: Order 12'), 'RE: Order 12')
})

test('mailgun signature with freshness window', () => {
  const ts = String(Math.floor(Date.now() / 1000))
  const sig = createHmac('sha256', 'key').update(ts + 'tok').digest('hex')
  assert.ok(verifyMailgunSignature('key', ts, 'tok', sig))
  assert.ok(!verifyMailgunSignature('key', ts, 'tok2', sig))
  assert.ok(!verifyMailgunSignature('key', '1000', 'tok', createHmac('sha256', 'key').update('1000tok').digest('hex')), 'stale timestamp')
})

test('placeholder phones never contain digits and are recognised', () => {
  const p = placeholderPhone('instagram', 'acc-1', '17841400000000123')
  assert.match(p, /^x-ig-[a-j]+-[a-j]+$/)
  assert.equal(p.replace(/[^0-9]/g, ''), '', 'a WhatsApp send would strip it to nothing')
  assert.equal(placeholderPhone('instagram', 'acc-1', '17841400000000123'), p, 'stable')
  assert.notEqual(placeholderPhone('instagram', 'acc-2', '17841400000000123'), p, 'scoped to the account')
  assert.match(placeholderPhone('email', 'a', 'x@y.com'), /^x-em-z-/)
  assert.ok(isPlaceholderPhone(p)); assert.ok(!isPlaceholderPhone('966500000000'))
  assert.equal(displayPhone(p), null); assert.equal(displayPhone('966500000000'), '+966500000000')
  assert.equal(storedMessageId('acc', 'mid.1'), 'acc:mid.1')
  assert.equal(CHANNEL_LIMITS.instagram.maxText, 1000)
  assert.equal(CHANNEL_LIMITS.sms.attachments, false)
  assert.ok(isExtraChannel('telegram')); assert.ok(!isExtraChannel('whatsapp'))
})
