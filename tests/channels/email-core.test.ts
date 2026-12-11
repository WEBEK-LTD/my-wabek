import { test } from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync, createSign, randomBytes, createHmac } from 'node:crypto'
import {
  signToken, verifyToken, clickTarget, listUnsubscribeHeaders, monthStart, remainingThisMonth, batchSize, nextRetry,
  parseSendgridEvents, parseMailgunEvent, mailgunSignatureOk, parseSesNotification, snsStringToSign, snsCertUrlOk,
  snsSubscribeUrlOk, snsSignatureOk, cleanAudience, audienceComplete, type SnsMessage,
} from '../../lib/email-marketing/core'

const key = randomBytes(32)
const R = '11111111-2222-3333-4444-555555555555'

test('tokens: sign / verify, tamper and wrong key rejected', () => {
  const t = signToken({ r: R, i: 2 }, key)
  assert.deepEqual(verifyToken(t, key), { r: R, i: 2 })
  assert.equal(verifyToken(t, randomBytes(32)), null)
  const [body, sig] = t.split('.')
  const forged = Buffer.from(JSON.stringify({ r: R, i: 3 })).toString('base64url')
  assert.equal(verifyToken(`${forged}.${sig}`, key), null)
  assert.equal(verifyToken(`${body}.`, key), null)
  assert.equal(verifyToken(123, key), null)
  // owner + email form (test sends)
  const t2 = signToken({ u: R, e: 'a@b.co' }, key)
  assert.deepEqual(verifyToken(t2, key), { u: R, e: 'a@b.co' })
  // a token with neither form is rejected
  assert.equal(verifyToken(signToken({ i: 1 }, key), key), null)
})

test('click target: only the campaign’s own links, by index', () => {
  const links = ['https://shop.example/sale', 'http://example.org/x']
  assert.equal(clickTarget(links, 0), 'https://shop.example/sale')
  assert.equal(clickTarget(links, 1), 'http://example.org/x')
  assert.equal(clickTarget(links, 2), null)
  assert.equal(clickTarget(links, undefined), null)
  assert.equal(clickTarget(['javascript:alert(1)'], 0), null)
  assert.equal(clickTarget(null, 0), null)
})

test('List-Unsubscribe headers (RFC 8058 one-click)', () => {
  const h = listUnsubscribeHeaders('https://waabek.com/api/public/email/u?t=abc')
  assert.equal(h['List-Unsubscribe'], '<https://waabek.com/api/public/email/u?t=abc>')
  assert.equal(h['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click')
  assert.match(listUnsubscribeHeaders('https://x/u', 'unsub@shop.example')['List-Unsubscribe'], /, <mailto:unsub@shop\.example\?subject=unsubscribe>$/)
})

test('monthly cap math', () => {
  assert.equal(monthStart(new Date('2026-12-11T15:00:00Z')).toISOString(), '2026-12-01T00:00:00.000Z')
  assert.equal(remainingThisMonth(-1, 999999), Infinity)
  assert.equal(remainingThisMonth(0, 0), 0)
  assert.equal(remainingThisMonth(10000, 9950), 50)
  assert.equal(remainingThisMonth(100, 150), 0)
  assert.equal(batchSize(Infinity, 150), 150)
  assert.equal(batchSize(50, 150), 50)
  assert.equal(batchSize(0, 150), 0)
})

test('retry schedule', () => {
  const now = new Date('2026-01-01T00:00:00Z')
  assert.equal(nextRetry(1, now)?.toISOString(), '2026-01-01T00:05:00.000Z')
  assert.equal(nextRetry(2, now)?.toISOString(), '2026-01-01T00:15:00.000Z')
  assert.equal(nextRetry(3, now), null)
  assert.equal(nextRetry(0, now), null)
})

test('SendGrid events', () => {
  const ev = parseSendgridEvents([
    { email: 'A@x.co', event: 'bounce', type: 'bounce', sg_message_id: 'abc.filter0001', wabek_r: R, wabek_c: R, reason: '550 no such user' },
    { email: 'b@x.co', event: 'bounce', type: 'blocked' },
    { email: 'c@x.co', event: 'spamreport' },
    { email: 'd@x.co', event: 'dropped', reason: 'Bounced Address' },
    { email: 'e@x.co', event: 'open' },
    { email: 'f@x.co', event: 'group_unsubscribe' },
    'junk',
  ])
  assert.equal(ev.length, 5)
  assert.deepEqual([ev[0].kind, ev[0].permanent, ev[0].email, ev[0].providerMessageId, ev[0].recipientId], ['bounce', true, 'a@x.co', 'abc', R])
  assert.equal(ev[1].permanent, false)
  assert.equal(ev[2].kind, 'complaint')
  assert.deepEqual([ev[3].kind, ev[3].permanent], ['bounce', true])
  assert.equal(ev[4].kind, 'unsubscribe')
  assert.deepEqual(parseSendgridEvents({}), [])
})

test('Mailgun signature + events', () => {
  const signingKey = 'key-abc'
  const ts = String(Math.floor(Date.now() / 1000))
  const token = 'tok123'
  const signature = createHmac('sha256', signingKey).update(ts + token).digest('hex')
  assert.equal(mailgunSignatureOk({ timestamp: ts, token, signature }, signingKey), true)
  assert.equal(mailgunSignatureOk({ timestamp: ts, token, signature }, 'other'), false)
  assert.equal(mailgunSignatureOk({ timestamp: String(Number(ts) - 3600), token, signature: createHmac('sha256', signingKey).update(String(Number(ts) - 3600) + token).digest('hex') }, signingKey), false)
  const e = parseMailgunEvent({ 'event-data': { event: 'failed', severity: 'permanent', recipient: 'X@y.co', 'user-variables': { wabek_r: R }, message: { headers: { 'message-id': '<m1@mg>' } }, 'delivery-status': { description: 'mailbox full' } } })
  assert.deepEqual([e?.kind, e?.permanent, e?.email, e?.providerMessageId, e?.recipientId, e?.detail], ['bounce', true, 'x@y.co', 'm1@mg', R, 'mailbox full'])
  assert.equal(parseMailgunEvent({ 'event-data': { event: 'failed', severity: 'temporary', recipient: 'x@y.co' } })?.permanent, false)
  assert.equal(parseMailgunEvent({ 'event-data': { event: 'complained', recipient: 'x@y.co' } })?.kind, 'complaint')
  assert.equal(parseMailgunEvent({ 'event-data': { event: 'opened', recipient: 'x@y.co' } }), null)
})

test('SES notifications (identity + event publishing)', () => {
  const b = parseSesNotification({ notificationType: 'Bounce', mail: { messageId: 'ses-1', tags: { wabek_r: [R] } }, bounce: { bounceType: 'Permanent', bouncedRecipients: [{ emailAddress: 'Z@z.co', diagnosticCode: 'smtp; 550' }] } })
  assert.deepEqual([b[0].kind, b[0].permanent, b[0].email, b[0].providerMessageId, b[0].recipientId], ['bounce', true, 'z@z.co', 'ses-1', R])
  const t = parseSesNotification({ eventType: 'Bounce', mail: {}, bounce: { bounceType: 'Transient', bouncedRecipients: [{ emailAddress: 'q@z.co' }] } })
  assert.equal(t[0].permanent, false)
  const c = parseSesNotification({ notificationType: 'Complaint', mail: {}, complaint: { complainedRecipients: [{ emailAddress: 'c@z.co' }, { emailAddress: 'd@z.co' }] } })
  assert.equal(c.length, 2)
  assert.equal(c[1].kind, 'complaint')
})

test('SNS: string to sign, cert URL, signature', () => {
  const m: SnsMessage = {
    Type: 'Notification', MessageId: 'id-1', TopicArn: 'arn:aws:sns:eu-west-1:1:t', Message: '{"a":1}', Timestamp: '2026-01-01T00:00:00.000Z',
    Signature: '', SignatureVersion: '2', SigningCertURL: 'https://sns.eu-west-1.amazonaws.com/SimpleNotificationService-x.pem',
  }
  assert.equal(snsStringToSign(m), 'Message\n{"a":1}\nMessageId\nid-1\nTimestamp\n2026-01-01T00:00:00.000Z\nTopicArn\narn:aws:sns:eu-west-1:1:t\nType\nNotification\n')
  assert.match(snsStringToSign({ ...m, Subject: 'Hi' }) || '', /MessageId\nid-1\nSubject\nHi\nTimestamp/)
  const sub = { ...m, Type: 'SubscriptionConfirmation', Token: 'tk', SubscribeURL: 'https://sns.eu-west-1.amazonaws.com/?Action=ConfirmSubscription' }
  assert.match(snsStringToSign(sub) || '', /SubscribeURL\nhttps:.*\nTimestamp\n.*\nToken\ntk\nTopicArn/)
  assert.equal(snsStringToSign({ ...m, Type: 'Other' }), null)
  assert.equal(snsCertUrlOk(m.SigningCertURL), true)
  assert.equal(snsCertUrlOk('https://evil.example/sns.eu-west-1.amazonaws.com.pem'), false)
  assert.equal(snsCertUrlOk('http://sns.eu-west-1.amazonaws.com/x.pem'), false)
  assert.equal(snsSubscribeUrlOk('https://sns.us-east-1.amazonaws.com/?x'), true)
  assert.equal(snsSubscribeUrlOk('https://attacker.example/'), false)

  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const pem = publicKey.export({ type: 'spki', format: 'pem' }).toString()
  const sign = (msg: SnsMessage, algo: string) => { const s = createSign(algo); s.update(snsStringToSign(msg)!); return s.sign(privateKey, 'base64') }
  const signed = { ...m, Signature: sign(m, 'RSA-SHA256') }
  assert.equal(snsSignatureOk(signed, pem), true)
  assert.equal(snsSignatureOk({ ...signed, Message: '{"a":2}' }, pem), false)
  const v1 = { ...m, SignatureVersion: '1' }
  assert.equal(snsSignatureOk({ ...v1, Signature: sign(v1, 'RSA-SHA1') }, pem), true)
})

test('audience spec', () => {
  const stages = ['lead', 'customer']
  const rfm = ['champions', 'lost']
  assert.deepEqual(cleanAudience({ type: 'tags', tags: ['vip', 'vip', '', 3], tag_operator: 'all' }, stages, rfm), { type: 'tags', tags: ['vip'], tag_operator: 'all' })
  assert.deepEqual(cleanAudience({ type: 'lifecycle', stages: ['lead', 'hacker'] }, stages, rfm), { type: 'lifecycle', stages: ['lead'] })
  assert.deepEqual(cleanAudience({ type: 'rfm', rfm: ['lost', 'nope'] }, stages, rfm), { type: 'rfm', rfm: ['lost'] })
  assert.deepEqual(cleanAudience({ type: 'segment', segment_id: 'x' }, stages, rfm), { type: 'segment', segment_id: undefined })
  assert.deepEqual(cleanAudience({ type: 'weird' }, stages, rfm), { type: 'all' })
  assert.equal(audienceComplete({ type: 'all' }), true)
  assert.equal(audienceComplete({ type: 'tags', tags: [] }), false)
})
