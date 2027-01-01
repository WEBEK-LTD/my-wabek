/**
 * Messages between WhatsApp and WABEK: what an incoming message says and who
 * wrote it, handing it to WABEK, and the sent messages a receiver may ask for
 * again. No Baileys and no network in here (server.js passes them in), so
 * tests/channels/wa-web-messages.test.ts can run it.
 */

const MAX_AGE_MS = 48 * 60 * 60 * 1000
const OWN_SETTLE_MS = 8000
// About 10 minutes in all: longer than a deploy or a short outage of WABEK.
const RETRY_DELAYS_MS = [2, 5, 15, 30, 60, 120, 180, 180].map(s => s * 1000)
// Waiting events are kept in memory (one can hold a whole photo).
const MAX_WAITING_CHARS = 100 * 1024 * 1024

const clean = (v) => String(v == null ? '' : v).trim()
const lines = (...parts) => parts.map(clean).filter(Boolean).join('\n')

// ─── Content ──────────────────────────────────────────────
// Disappearing, view-once, edited, document-with-caption … messages carry the
// real content one level deeper, always as `{ message: <content> }`.
function unwrap(message) {
  let content = message || {}
  let association = null
  for (let depth = 0; depth < 8; depth++) {
    association = content.messageContextInfo?.messageAssociation?.associationType || association
    const wrapper = Object.values(content).find(part => part && typeof part === 'object' && part.message && typeof part.message === 'object')
    if (!wrapper) break
    content = wrapper.message
  }
  return { content, association }
}

const MEDIA = {
  imageMessage: 'image', videoMessage: 'video', ptvMessage: 'video', audioMessage: 'audio',
  documentMessage: 'document', stickerMessage: 'sticker',
}

// Nothing the person wrote: reactions, poll votes, pins, calls, keys, settings.
const SILENT = new Set([
  'messageContextInfo', 'senderKeyDistributionMessage', 'fastRatchetKeySenderKeyDistributionMessage',
  'protocolMessage', 'reactionMessage', 'encReactionMessage', 'pollUpdateMessage', 'pollResultSnapshotMessage',
  'keepInChatMessage', 'pinInChatMessage', 'call', 'callLogMesssage', 'bcallMessage', 'chat',
  'scheduledCallCreationMessage', 'scheduledCallEditMessage', 'encEventResponseMessage', 'encCommentMessage',
  'secretEncryptedMessage', 'stickerSyncRmrMessage', 'albumMessage', 'requestPhoneNumberMessage',
  'messageHistoryBundle', 'messageHistoryNotice', 'statusNotificationMessage',
  'declinePaymentRequestMessage', 'cancelPaymentRequestMessage',
])

// The same photo or video once more in HD, or the clip of a motion photo.
const SECOND_COPY = new Set([5, 10, 12])

/** "Name: +20 100 …, +20 …" for one contact card. */
function contactText(card) {
  const vcard = clean(card?.vcard)
  const phones = [...vcard.matchAll(/^(?:item\d+\.)?TEL[^:\r\n]*:([^\r\n]+)/gim)].map(m => clean(m[1]))
  const name = clean(card?.displayName) || clean(vcard.match(/^FN[^:\r\n]*:([^\r\n]+)/im)?.[1])
  return [name, [...new Set(phones)].join(', ')].filter(Boolean).join(': ')
}

const mapLink = (lat, lng) => (lat == null || lng == null ? '' : `https://maps.google.com/?q=${lat},${lng}`)

/** The parts of a message with their own `type`; plain texts are read below. */
function readSpecial(m) {
  if (m.locationMessage) {
    const l = m.locationMessage
    return { type: 'location', text: '', location: { latitude: l.degreesLatitude, longitude: l.degreesLongitude, name: l.name || '', address: l.address || '' } }
  }
  if (m.liveLocationMessage) {
    const l = m.liveLocationMessage
    return { type: 'live_location', text: lines(l.caption, mapLink(l.degreesLatitude, l.degreesLongitude)) }
  }
  if (m.contactMessage) return { type: 'contacts', text: contactText(m.contactMessage) }
  if (m.contactsArrayMessage) return { type: 'contacts', text: lines(...(m.contactsArrayMessage.contacts || []).map(contactText)) }
  const poll = m.pollCreationMessage || m.pollCreationMessageV2 || m.pollCreationMessageV3
  if (poll) return { type: 'poll', text: lines(poll.name, ...(poll.options || []).map(o => `- ${clean(o?.optionName)}`)) }
  if (m.eventMessage) {
    const e = m.eventMessage
    const start = Number(String(e.startTime || 0)) * 1000
    return { type: 'event', text: lines(e.name, start ? new Date(start).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : '', e.location?.name, e.description, e.joinLink) }
  }
  if (m.groupInviteMessage) {
    const g = m.groupInviteMessage
    return { type: 'group_invite', text: lines(g.groupName, g.caption, g.inviteCode ? `https://chat.whatsapp.com/${g.inviteCode}` : '') }
  }
  if (m.productMessage) {
    const p = m.productMessage.product || {}
    return { type: 'product', text: lines(m.productMessage.body, p.title, p.description, p.url) }
  }
  if (m.orderMessage) {
    const o = m.orderMessage
    const total = Number(String(o.totalAmount1000 || 0)) / 1000
    return { type: 'cart', text: lines(o.orderTitle, o.message, [o.itemCount ? `x${o.itemCount}` : '', total ? clean(`${total} ${clean(o.totalCurrencyCode)}`) : ''].filter(Boolean).join(' · ')) }
  }
  return null
}

/** Typed text, a tapped button or list row, or the text of a business message. */
function readText(m) {
  const t = m.templateMessage
  return clean(m.conversation || m.extendedTextMessage?.text
    || m.buttonsResponseMessage?.selectedDisplayText || m.templateButtonReplyMessage?.selectedDisplayText
    || m.listResponseMessage?.title || m.interactiveResponseMessage?.body?.text
    || lines(m.listMessage?.title, m.listMessage?.description)
    || m.buttonsMessage?.contentText || m.interactiveMessage?.body?.text || t?.interactiveMessageTemplate?.body?.text
    || (t?.hydratedTemplate || t?.hydratedFourRowTemplate)?.hydratedContentText)
}

/**
 * What a message says:
 *   null                              nothing to show (see SILENT; also a message WhatsApp could not decrypt:
 *                                     the readable copy follows with the same id)
 *   { edit: { id, text } }            the sender changed an earlier message
 *   { type, text, location?, media? } a message; `media` is the content to download
 * Something a person did send but that cannot be read here is `unsupported`,
 * so the team knows to open WhatsApp on the phone.
 */
function readMessage(msg) {
  const { content: m, association } = unwrap(msg.message)
  const protocol = m.protocolMessage
  if (protocol) {
    const id = protocol.key?.id
    const text = protocol.type === 14 && protocol.editedMessage ? readMessage({ key: {}, message: protocol.editedMessage })?.text : ''
    return id && text ? { edit: { id, text } } : null
  }
  if (SECOND_COPY.has(association)) return null

  const mediaKey = Object.keys(MEDIA).find(k => m[k])
  if (mediaKey) {
    const part = m[mediaKey]
    return {
      type: mediaKey === 'audioMessage' && part.ptt ? 'ptt' : MEDIA[mediaKey],
      text: part.caption === part.fileName ? '' : clean(part.caption), // a document without a text can repeat its file name
      media: mediaKey === 'ptvMessage' ? { videoMessage: part } : m,
    }
  }
  const text = readText(m)
  if (text) return { type: 'text', text }
  const special = readSpecial(m)
  if (special && (special.text || special.location)) return special
  // View-once media is only sent to the phone; linked devices get an empty notice.
  if (msg.key?.isViewOnce || Object.keys(m).some(k => m[k] && !SILENT.has(k))) return { type: 'unsupported', text: '' }
  return null
}

// ─── Sender ───────────────────────────────────────────────
const userOf = (jid) => String(jid).split('@')[0].split(':')[0]
const phoneOf = (jid) => (String(jid || '').endsWith('@s.whatsapp.net') ? userOf(jid) : '')

/**
 * `from`: the phone number (digits), the group's jid, or "…@lid" when WhatsApp
 * hides the number. `lid`: the sender's hidden id, so WABEK can find the
 * conversation that started before the number was known. null: not a person
 * and not a group (status, broadcast list, channel, WhatsApp itself).
 */
function senderOf(key) {
  const jid = String(key.remoteJid || '')
  // …Alt: the same person's other id (phone number ↔ hidden id), when WhatsApp gives it.
  if (jid.endsWith('@g.us')) return { from: jid, isGroup: true, participant: key.participant || null, participantPn: phoneOf(key.participantAlt) ? key.participantAlt : null }
  const hidden = [jid, key.remoteJidAlt].find(j => String(j || '').endsWith('@lid'))
  const phone = phoneOf(jid) || (jid.endsWith('@lid') ? phoneOf(key.remoteJidAlt) : '')
  if (phone === '0' || (!phone && !jid.endsWith('@lid'))) return null
  const lid = hidden ? `${userOf(hidden)}@lid` : ''
  return { from: phone || lid, ...(lid ? { lid } : {}) }
}

// ─── Incoming messages → WABEK ────────────────────────────
/**
 * Handler for Baileys' `messages.upsert`. Messages that waited while this
 * server was away come as type 'append' and count like the others; WABEK
 * decides by `timestamp` what is too old for an automatic answer.
 *   notify(event, data)    hands an event to WABEK
 *   loadMedia(msg, type)   → { mediaUrl, mimeType, filename } | null
 *   sentByUs(id)           whether this server sent the message itself
 *
 * What somebody writes on the phone (or another linked device) goes to WABEK
 * as 'message_from_phone': the team answered there. Our own messages come back
 * here too, sometimes before the send has returned their id, so these wait a
 * moment (`settle`) and do not hold up what customers write. Files stay on the
 * phone: most of these chats can be private ones.
 */
function createInboundHandler({ instanceId, notify, loadMedia, sentByUs = (_id) => true, now = Date.now, settle = () => new Promise(r => setTimeout(r, OWN_SETTLE_MS)) }) {
  // Hidden id → phone number: a message fetched again through the phone comes without the number.
  const phones = new Map()

  const fromPhone = async (msg) => {
    try {
      const sender = senderOf(msg.key)
      if (!sender || sender.isGroup) return
      const read = readMessage(msg)
      if (!read || read.edit) return
      await settle()
      if (sentByUs(msg.key.id)) return
      if (sender.from === sender.lid) sender.from = phones.get(sender.lid) || sender.lid
      const timestamp = Number(String(msg.messageTimestamp || 0)) || Math.floor(now() / 1000)
      if (now() - timestamp * 1000 > MAX_AGE_MS) return
      await notify('message_from_phone', { ...sender, timestamp, messageId: msg.key.id, type: read.type, text: read.text })
    } catch (e) { console.error(`[${instanceId}] message from the phone ${msg?.key?.id} failed:`, e.message) }
  }

  return async ({ messages }) => {
    for (const msg of messages || []) {
      try {
        if (!msg?.key) continue
        if (msg.key.fromMe) { void fromPhone(msg); continue }
        const sender = senderOf(msg.key)
        if (!sender) continue
        if (sender.lid && sender.from !== sender.lid) phones.set(sender.lid, sender.from)
        else if (sender.lid) sender.from = phones.get(sender.lid) || sender.lid
        const read = readMessage(msg)
        if (!read) {
          console.log(`[${instanceId}] nothing to show in ${msg.key.id} (${Object.keys(msg.message || {}).join(',') || 'no content yet'})`)
          continue
        }
        const timestamp = Number(String(msg.messageTimestamp || 0)) || Math.floor(now() / 1000)
        if (now() - timestamp * 1000 > MAX_AGE_MS) { console.log(`[${instanceId}] ${msg.key.id} is older than 48 hours, skipped`); continue }

        const base = { ...sender, pushName: msg.pushName || '', timestamp }
        if (read.edit) {
          await notify('message_edited', { ...base, messageId: read.edit.id, text: read.edit.text })
          continue
        }
        // Without its file the message still counts ("[image]").
        const media = read.media ? await loadMedia({ ...msg, message: read.media }, read.type).catch(() => null) : null
        await notify('message_received', {
          ...base, messageId: msg.key.id, type: read.type, text: read.text, location: read.location || null,
          mediaUrl: media?.mediaUrl || null, mimeType: media?.mimeType || null, filename: media?.filename || null,
        })
      } catch (e) { console.error(`[${instanceId}] inbound message ${msg?.key?.id} failed:`, e.message) }
    }
  }
}

/**
 * notify(event, instanceId, data, { retry }): one POST to WABEK. With `retry`,
 * an event WABEK did not take (no connection, 5xx) is sent again for some
 * minutes in the background, so it does not hold up the next message; WABEK
 * drops an id it already has.
 */
function createNotifier({ url, secret, fetch: post = fetch, wait = (ms) => new Promise(r => setTimeout(r, ms)), delays = RETRY_DELAYS_MS }) {
  const attempt = async (event, instanceId, body) => {
    try {
      const r = await post(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Secret': secret },
        body, signal: AbortSignal.timeout(60000),
      })
      if (r.ok) { console.log(`[${instanceId}] notify ${event} → ${r.status}`); return true }
      const text = await r.text().catch(() => '')
      console.error(`[${instanceId}] notify ${event} failed: ${r.status} ${text.slice(0, 150)}`)
      return r.status < 500
    } catch (e) {
      console.error(`[${instanceId}] notify ${event} error:`, e.message)
      return false
    }
  }
  let waiting = 0
  const tryAgain = async (event, instanceId, body) => {
    for (const ms of delays) {
      await wait(ms)
      if (await attempt(event, instanceId, body)) return true
    }
    return false
  }
  return async (event, instanceId, data, { retry = false } = {}) => {
    if (!url) { console.log(`[${instanceId}] ${event}:`, JSON.stringify(data).slice(0, 150)); return }
    const body = JSON.stringify({ event, instanceId, data })
    if (await attempt(event, instanceId, body) || !retry) return
    const givenUp = () => console.error(`[${instanceId}] notify ${event} given up: ${data?.messageId || ''}`)
    if (waiting + body.length > MAX_WAITING_CHARS) return givenUp()
    waiting += body.length
    void tryAgain(event, instanceId, body).then(sent => { waiting -= body.length; if (!sent) givenUp() })
  }
}

// ─── Sent messages ────────────────────────────────────────
/** The last sent messages, for a receiver who could not decrypt one and asks for it again. */
function createSentMessages(max = 5000) {
  const kept = new Map()
  return {
    add(instanceId, sent) {
      if (!sent?.key?.id || !sent.message) return
      kept.set(`${instanceId}:${sent.key.id}`, sent.message)
      if (kept.size > max) kept.delete(kept.keys().next().value)
    },
    get: (instanceId, id) => kept.get(`${instanceId}:${id}`),
  }
}

module.exports = { readMessage, senderOf, createInboundHandler, createNotifier, createSentMessages }
