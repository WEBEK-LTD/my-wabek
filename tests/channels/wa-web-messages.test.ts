// The QR (WhatsApp Web) server: which messages reach WABEK, from whom and with
// what text (wabek-baileys/messages.js). server.js only adds Baileys and HTTP.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createInboundHandler, createNotifier, createSentMessages, readMessage, senderOf } from '../../wabek-baileys/messages'

const NOW = Date.parse('2026-06-01T10:00:00Z')
const PHONE = '201000000001'
type Sent = { event: string; data: any }

const msg = (message: any, over: any = {}) => ({
  key: { remoteJid: `${PHONE}@s.whatsapp.net`, fromMe: false, id: 'm1', ...over.key },
  messageTimestamp: over.at ?? NOW / 1000, pushName: 'Sara', message, ...over.rest,
})

async function received(messages: any[], type = 'notify'): Promise<Sent[]> {
  const out: Sent[] = []
  await createInboundHandler({
    instanceId: 'i1', now: () => NOW, settle: async () => {}, sentByUs: (id: string) => id.startsWith('ours'),
    notify: async (event: string, data: any) => { out.push({ event, data }) },
    loadMedia: async (_m: any, t: string) => ({ mediaUrl: `https://files.example/${t}`, mimeType: 'x/y', filename: null }),
  })({ messages, type } as any)
  await new Promise(r => setImmediate(r))
  return out
}
const textOf = (message: any) => { const r: any = readMessage(msg(message)); return r && [r.type, r.text] }

test('reactions, deletions, votes, calls and empty notices are not messages', async () => {
  const silent = [
    { reactionMessage: { key: { id: 'x' }, text: '👍' } },
    { protocolMessage: { key: { id: 'x' }, type: 0 } },
    { protocolMessage: { type: 3, ephemeralExpiration: 86400 } },
    { pollUpdateMessage: { pollCreationMessageKey: { id: 'x' } } },
    { call: { callKey: new Uint8Array([1]) } },
    { senderKeyDistributionMessage: { groupId: 'g' }, messageContextInfo: {} },
    { ephemeralMessage: { message: { reactionMessage: { text: '❤️' } } } },
    { associatedChildMessage: { message: { imageMessage: { mimetype: 'image/jpeg' }, messageContextInfo: { messageAssociation: { associationType: 10 } } } } },
    {}, null,
  ]
  assert.deepEqual(await received(silent.map((m, i) => msg(m, { key: { id: `s${i}` } }))), [])
  // A missed call is a stub without content.
  assert.deepEqual(await received([msg(null, { rest: { messageStubType: 40 } })]), [])
})

test('text and media inside disappearing, view-once and captioned-document wrappers', async () => {
  assert.deepEqual(textOf({ conversation: 'hello' }), ['text', 'hello'])
  assert.deepEqual(textOf({ ephemeralMessage: { message: { extendedTextMessage: { text: 'secret' } } } }), ['text', 'secret'])
  assert.deepEqual(textOf({ viewOnceMessageV2: { message: { imageMessage: { caption: 'look' } } } }), ['image', 'look'])
  assert.deepEqual(textOf({ documentWithCaptionMessage: { message: { documentMessage: { caption: 'invoice', fileName: 'a.pdf' } } } }), ['document', 'invoice'])
  assert.deepEqual(textOf({ audioMessage: { ptt: true } }), ['ptt', ''])
  assert.deepEqual(textOf({ buttonsResponseMessage: { selectedDisplayText: 'Yes' } }), ['text', 'Yes'])
  const [photo] = await received([msg({ ephemeralMessage: { message: { ephemeralMessage: { message: { imageMessage: { mimetype: 'image/png' } } } } } })])
  assert.equal(photo.data.type, 'image')
  assert.equal(photo.data.mediaUrl, 'https://files.example/image')
})

test('contact cards, polls, live locations and carts get a readable text', () => {
  const vcard = 'BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Omar Ali\r\nitem1.TEL;waid=201000000002:+20 100 000 0002\r\nTEL;type=CELL:+20 100 000 0003\r\nEND:VCARD'
  assert.deepEqual(textOf({ contactMessage: { displayName: 'Omar', vcard } }), ['contacts', 'Omar: +20 100 000 0002, +20 100 000 0003'])
  assert.deepEqual(textOf({ contactsArrayMessage: { contacts: [{ vcard }, { displayName: 'Ali' }] } }), ['contacts', 'Omar Ali: +20 100 000 0002, +20 100 000 0003\nAli'])
  assert.deepEqual(textOf({ pollCreationMessageV3: { name: 'Which day?', options: [{ optionName: 'Monday' }, { optionName: 'Tuesday' }] } }), ['poll', 'Which day?\n- Monday\n- Tuesday'])
  assert.deepEqual(textOf({ liveLocationMessage: { degreesLatitude: 30.1, degreesLongitude: 31.2, caption: 'on my way' } }), ['live_location', 'on my way\nhttps://maps.google.com/?q=30.1,31.2'])
  assert.deepEqual(textOf({ orderMessage: { itemCount: 3, totalAmount1000: 150500, totalCurrencyCode: 'SAR', message: 'please' } }), ['cart', 'please\nx3 · 150.5 SAR'])
  assert.deepEqual(textOf({ listMessage: { title: 'Menu', description: 'Pick one' } }), ['text', 'Menu\nPick one'])
  // Something that cannot be read here is reported as such, never as an empty text.
  assert.deepEqual(textOf({ stickerPackMessage: { name: 'Cats' } }), ['unsupported', ''])
  const viewOnce: any = readMessage(msg(null, { key: { isViewOnce: true } }))
  assert.equal(viewOnce.type, 'unsupported')
})

test('a message that could not be decrypted at first arrives once, with its text and the known number', async () => {
  const stub = msg(undefined, { key: { id: 'late1', remoteJid: '123@lid', remoteJidAlt: `${PHONE}@s.whatsapp.net` }, rest: { messageStubType: 2, messageStubParameters: ['Bad MAC'] } })
  const events = await received([stub, msg({ conversation: 'Do you have size 42?' }, { key: { id: 'late1', remoteJid: '123@lid' } })])
  assert.equal(events.length, 1)
  assert.equal(events[0].data.messageId, 'late1')
  assert.equal(events[0].data.text, 'Do you have size 42?')
  assert.equal(events[0].data.from, PHONE)
})

test('messages that waited while the server was away are delivered with their time', async () => {
  const [one] = await received([msg({ conversation: 'hi' }, { at: NOW / 1000 - 60 })], 'append')
  assert.equal(one.event, 'message_received')
  assert.equal(one.data.timestamp, NOW / 1000 - 60)
  assert.equal((await received([msg({ conversation: 'old' }, { at: NOW / 1000 - 72 * 3600 })], 'append')).length, 0)
  assert.equal((await received([msg({ conversation: 'mine' }, { key: { fromMe: true, id: 'ours1' } })], 'append')).length, 0)
})

test('what the team writes on the phone itself is told apart from what this server sent', async () => {
  const mine = (message: any, key: any = {}) => msg(message, { key: { fromMe: true, id: 'phone1', ...key } })
  const [one, ...more] = await received([mine({ conversation: 'I will call you' }), mine({ conversation: 'from WABEK' }, { id: 'ours2' })])
  assert.deepEqual([one.event, one.data.from, one.data.text, one.data.messageId, more.length], ['message_from_phone', PHONE, 'I will call you', 'phone1', 0])
  assert.equal('pushName' in one.data, false) // that would be our own name
  // Most chats on a phone are private: no file leaves it.
  const [photo] = await received([mine({ imageMessage: { caption: 'this one' } })])
  assert.deepEqual([photo.data.type, photo.data.text, 'mediaUrl' in photo.data], ['image', 'this one', false])
  // Groups, stories, reactions and edits are nobody's answer.
  assert.deepEqual(await received([
    mine({ conversation: 'hi all' }, { remoteJid: '1203@g.us' }), mine({ conversation: 'story' }, { remoteJid: 'status@broadcast' }), mine({ reactionMessage: { text: '👍' } }),
  ]), [])
})

test('sender: phone number behind a hidden id, hidden id alone, group, and what is nobody', () => {
  assert.deepEqual(senderOf({ remoteJid: '123@lid', remoteJidAlt: `${PHONE}:4@s.whatsapp.net` }), { from: PHONE, lid: '123@lid' })
  assert.deepEqual(senderOf({ remoteJid: `${PHONE}@s.whatsapp.net`, remoteJidAlt: '123:7@lid' }), { from: PHONE, lid: '123@lid' })
  assert.deepEqual(senderOf({ remoteJid: `${PHONE}@s.whatsapp.net` }), { from: PHONE })
  assert.deepEqual(senderOf({ remoteJid: '123@lid' }), { from: '123@lid', lid: '123@lid' })
  assert.deepEqual(senderOf({ remoteJid: '1203@g.us', participant: '123@lid', participantAlt: `${PHONE}@s.whatsapp.net` }), { from: '1203@g.us', isGroup: true, participant: '123@lid', participantPn: `${PHONE}@s.whatsapp.net` })
  // A group that shows numbers: the other id is the hidden one, not a number.
  assert.deepEqual(senderOf({ remoteJid: '1203@g.us', participant: `${PHONE}@s.whatsapp.net`, participantAlt: '123@lid' }), { from: '1203@g.us', isGroup: true, participant: `${PHONE}@s.whatsapp.net`, participantPn: null })
  for (const jid of ['status@broadcast', '55@broadcast', '120@newsletter', '0@s.whatsapp.net', '']) assert.equal(senderOf({ remoteJid: jid }), null, jid)
})

test('an edited message names the message it changes', async () => {
  const edit = { editedMessage: { message: { protocolMessage: { key: { id: 'orig' }, type: 14, editedMessage: { conversation: 'size 43' } } } } }
  const events = await received([msg(edit, { key: { id: 'e1' } })])
  assert.deepEqual(events.map(e => [e.event, e.data.messageId, e.data.text, e.data.from]), [['message_edited', 'orig', 'size 43', PHONE]])
})

test('events WABEK could not take are sent again, refused ones are not', async () => {
  const run = async (statuses: (number | Error)[], opts?: { retry: boolean }) => {
    const calls: any[] = []
    let done: () => void = () => {}
    const finished = new Promise<void>(r => { done = r })
    const notify = createNotifier({
      url: 'https://app.example/events', secret: 's', delays: [1, 1, 1], wait: async () => {},
      fetch: (async (_url: string, init: any) => {
        calls.push(JSON.parse(init.body))
        const next = statuses.shift()
        if (!statuses.length) setImmediate(done)
        if (next instanceof Error) throw next
        return new Response('', { status: next })
      }) as any,
    })
    await notify('message_received', 'i1', { messageId: 'm1' }, opts)
    await finished
    return calls
  }
  const third = await run([500, new Error('ECONNREFUSED'), 200], { retry: true })
  assert.equal(third.length, 3)
  assert.deepEqual(third[2], { event: 'message_received', instanceId: 'i1', data: { messageId: 'm1' } })
  assert.equal((await run([403], { retry: true })).length, 1)
  assert.equal((await run([500])).length, 1)
})

test('a sent message can be sent again as it was; an unknown one is never an empty message', () => {
  const sent = createSentMessages(2)
  sent.add('i1', { key: { id: 'a' }, message: { conversation: 'your order is ready' } })
  assert.deepEqual(sent.get('i1', 'a'), { conversation: 'your order is ready' })
  assert.equal(sent.get('i2', 'a'), undefined)
  assert.equal(sent.get('i1', 'zzz'), undefined)
  sent.add('i1', { key: { id: 'b' }, message: { conversation: 'b' } })
  sent.add('i1', { key: { id: 'c' }, message: { conversation: 'c' } })
  assert.equal(sent.get('i1', 'a'), undefined)
  assert.deepEqual(sent.get('i1', 'c'), { conversation: 'c' })
})
