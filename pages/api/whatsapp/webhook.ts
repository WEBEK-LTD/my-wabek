import { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { verifyWebhook, verifyMetaSignature, parseWebhookPayload, fetchInboundMedia, WebhookMessage, WebhookStatus } from '@/lib/whatsapp'
import { uploadMediaBuffer } from '@/lib/media-storage'
import { insertMessage } from '@/lib/message-insert'
import { touchConversation } from '@/lib/inbox-access'
import { notifyNewMessage } from '@/lib/notifications'
import { crmAutomationInbound } from '@/lib/crm-automation/inbound'
import { runInboundBots } from '@/lib/bot-orchestrator'
import { readRawBody, withTimeout } from '@/lib/raw-body'
import { emitWebhookEvent } from '@/lib/outgoing-webhooks'
import { handleNumberHealthWebhook } from '@/lib/number-health/server/webhook'
import { handleOptKeyword } from '@/lib/opt-out'
import { applyMessageStatus, normalizeStatus } from '@/lib/campaign-counters'
import { handleCommerceInbound, mightBeCommerce } from '@/lib/commerce/chat'
import { crmInbound } from '@/lib/crm-support/inbound'
import { aiInboundObserve } from '@/lib/ai-crm/inbound'
import { captureSharedLocation } from '@/lib/field-team/geo'
import { handleRecentSchedulingReply } from '@/lib/appointments/wa-inbound'
import { handleQuickWinsInbound } from '@/lib/crm-qw/inbound'
import { queuePhoto } from '@/lib/insights/photo'
import { recordInboundSource } from '@/lib/crm-qw/attribution'
import { inboundContact, renameWaUser } from '@/lib/wa-inbound/contact'
import { arrival, editMessage, isAnswerable, isNotice, lateColumns, markUnreadFrom } from '@/lib/wa-inbound/message'
import { answerOpenQuestion } from '@/lib/wa-inbound/open-questions'
import { endWatchOf } from '@/lib/crm-automation/noreply'
import { logId, maskPhone } from '@/lib/governance/privacy-logic'

// Raw body is required to verify X-Hub-Signature-256.
export const config = { api: { bodyParser: false } }

// Meta retries deliveries that are not answered quickly; never hold the
// response longer than this, whatever the bots are doing.
const PROCESSING_BUDGET_MS = 8000

type Instance = Record<string, any>
// The chosen instance plus every row id of the same owner sharing that number
type Resolved = { inst: Instance; ids: string[] }

/**
 * Instance for a phone_number_id. Several rows can share one number when a
 * user reconnected it; they are only usable when they all belong to the same
 * user (then the connected / most recently updated one wins).
 */
async function findInstance(cache: Map<string, Resolved | null>, phoneNumberId: string): Promise<Resolved | null> {
  if (!phoneNumberId) return null
  if (cache.has(phoneNumberId)) return cache.get(phoneNumberId) || null
  const { data: rows, error } = await supabaseAdmin()
    .from('whatsapp_instances')
    .select('*')
    .eq('phone_number_id', phoneNumberId)
    .limit(10)
  if (error) throw error
  let resolved: Resolved | null = null
  if (rows?.length) {
    const owners = new Set(rows.map(r => r.user_id))
    if (owners.size === 1) {
      const inst = [...rows].sort((a, b) =>
        (a.status === 'connected' ? 0 : 1) - (b.status === 'connected' ? 0 : 1) ||
        String(b.updated_at || b.created_at || '').localeCompare(String(a.updated_at || a.created_at || ''))
      )[0]
      resolved = { inst, ids: rows.map(r => r.id) }
    } else {
      console.error(`[WEBHOOK] phone_number_id=${phoneNumberId} is attached to ${owners.size} different users — ignoring`)
    }
  }
  cache.set(phoneNumberId, resolved)
  return resolved
}

type Emit = (...args: Parameters<typeof emitWebhookEvent>) => void

/**
 * Outgoing webhooks run alongside the bot replies (a slow receiver must not
 * delay them) and are awaited before the message counts as processed.
 * `saved` is called as soon as the message is in the database.
 */
async function handleInbound(msg: WebhookMessage, instances: Map<string, Resolved | null>, deadline: number, saved: () => void): Promise<void> {
  const events: Promise<void>[] = []
  try {
    await handleInboundMessage(msg, instances, (...args) => { events.push(emitWebhookEvent(...args)) }, deadline, saved)
  } finally {
    await Promise.allSettled(events)
  }
}

async function handleInboundMessage(msg: WebhookMessage, instances: Map<string, Resolved | null>, emit: Emit, deadline: number, saved: () => void): Promise<void> {
  const db = supabaseAdmin()

  // Ignore broadcast/newsletter senders
  if (msg.from && (msg.from.includes('@broadcast') || msg.from.includes('@newsletter') || msg.from === 'status@broadcast')) return
  if (!msg.messageId) return
  if (msg.newWaUserId) {
    const own = await findInstance(instances, msg.phoneNumberId)
    if (own) await renameWaUser(db, own.inst.user_id, msg.newWaUserId)
    return
  }
  // A reaction, a deleted or pinned message, a changed number …: nothing to save and nothing to answer.
  if (isNotice(msg.unsupportedKind || msg.type) && !msg.edit?.text) return

  const resolved = await findInstance(instances, msg.phoneNumberId)
  if (!resolved) return
  const instance = resolved.inst
  if (msg.edit?.text) return editMessage(db, { userId: instance.user_id, instanceIds: resolved.ids, from: [msg.from], waUserId: msg.waUserId, messageId: msg.edit.messageId, text: msg.edit.text })

  // Dedupe: Meta redelivers on timeouts — never process a message twice
  const { data: seen, error: seenErr } = await db
    .from('messages')
    .select('id')
    .eq('wa_message_id', msg.messageId)
    .in('instance_id', resolved.ids)
    .eq('direction', 'inbound')
    .limit(1)
  if (seenErr) throw seenErr
  if (seen?.length) {
    console.log(`[WEBHOOK] duplicate delivery wa_message_id=${logId(msg.messageId)} — skipped`)
    return
  }

  let contactId: string | null = null
  if (msg.from) {
    const { contact, created } = await inboundContact(db, instance.user_id, { phone: msg.from, name: msg.contactName, waUserId: msg.waUserId })
    // Meta left out a number that is known here: the steps below answer to the number.
    msg.from = contact.phone
    // Blocked by this tenant (chat → Block contact / Report spam): drop silently.
    if (contact.is_blocked) {
      console.log(`[WEBHOOK] message from a blocked contact — dropped`)
      return
    }
    contactId = contact.id
    if (created) {
      emit(instance.user_id, 'contact_created', {
        contact_id: contact.id, phone: contact.phone, name: contact.name || null, source: 'inbound_message',
        instance_id: instance.id,
      })
    }
    await recordInboundSource(db, { userId: instance.user_id, contactId: contact.id, created, instanceId: instance.id, waMessageId: msg.messageId || null, text: msg.text, referral: msg.referral })
  }

  const answerable = isAnswerable(msg.type)
  const content = msg.text || `[${answerable ? msg.type : 'unsupported'}]`

  // ── Inbound media (isolated — never blocks text message saving) ──────
  // Meta only gives us a media `id`, with a signed URL that expires in
  // minutes; re-host it on our storage. Failures fall back to "[type]", and so
  // does a file too slow for the budget: the message itself must be saved.
  let mediaUrl: string | null = null
  let mediaMimeType: string | null = null
  let mediaFilename: string | null = null
  // Meta's msg.type is authoritative; audio.voice=true marks a voice note.
  const mediaObj = (msg.image || msg.document || msg.audio || msg.video || msg.sticker) as
    { id?: string; mime_type?: string; filename?: string; voice?: boolean } | undefined
  const resolvedType: string = (msg.type === 'audio' && mediaObj?.voice) ? 'ptt' : msg.type

  const timeLeft = () => Math.max(deadline - Date.now() - 1500, 500)
  if (mediaObj?.id) {
    try {
      const fetched = await withTimeout(fetchInboundMedia(mediaObj.id, instance.access_token), timeLeft(), null)
      if (fetched) {
        const uploaded = await withTimeout(uploadMediaBuffer(fetched.buffer, {
          userId: instance.user_id,
          mimeType: fetched.mimeType,
        }), timeLeft(), null)
        if (uploaded) {
          mediaUrl = uploaded.url
          mediaMimeType = fetched.mimeType
          mediaFilename = mediaObj.filename || null
        }
      }
    } catch (mediaErr) {
      console.error(`[WEBHOOK] media fetch/upload failed (non-fatal) wa_message_id=${logId(msg.messageId)}:`, mediaErr instanceof Error ? mediaErr.message : mediaErr)
    }
    if (!mediaUrl) console.error(`[WEBHOOK] saved without its file: wa_message_id=${logId(msg.messageId)}`)
  }

  const { sentAt, tooLate } = arrival(msg.timestamp)
  const inserted = await insertMessage({
    user_id:         instance.user_id,
    instance_id:     instance.id,
    contact_id:      contactId,
    wa_message_id:   msg.messageId,
    direction:       'inbound',
    type:            resolvedType,
    content,
    status:          'delivered',
    media_url:       mediaUrl,
    media_mime_type: mediaMimeType,
    media_filename:  mediaFilename,
    ...lateColumns(sentAt),
  })
  if (inserted.duplicate) {
    // A concurrent delivery of the same message won the insert
    console.log(`[WEBHOOK] duplicate insert wa_message_id=${logId(msg.messageId)} — skipped`)
    return
  }
  if (inserted.error) throw new Error(`message save failed: ${inserted.error}`)
  saved()

  // Notification for new message
  await notifyNewMessage(instance.user_id, msg.contactName || msg.from, content, instance.id, contactId)

  emit(instance.user_id, 'message_received', {
    message_id: msg.messageId, id: inserted.id, from: msg.from, name: msg.contactName || null,
    message: content, type: resolvedType, media_url: mediaUrl, contact_id: contactId,
    instance_id: instance.id, provider: 'cloud_api',
  })

  // Inbox conversation of this contact — scoped to this instance (inbox)
  if (contactId) await touchConversation(db, { owner_id: instance.user_id, contact_id: contactId, instance_id: instance.id }, { reopen: true })
  if (sentAt) await markUnreadFrom(db, { ownerId: instance.user_id, contactId, instanceId: instance.id, sentAt })

  // CRM AI (lib/ai-crm): queue voice-note transcription + conversation analysis — never replies.
  await aiInboundObserve({ ownerId: instance.user_id, contactId, messageId: inserted.id, type: resolvedType, mediaUrl })
  // CRM automation (observer, never replies): stop sequences on reply, routing / lead assignment, no-reply watch.
  await crmAutomationInbound({ ownerId: instance.user_id, instanceId: instance.id, contactId, messageId: inserted.id || null, text: msg.text, fromAd: !!msg.referral })
  // Field team: a shared location becomes the customer's map point (passive — never replies, never ends the flow).
  if (msg.location) await captureSharedLocation({ ownerId: instance.user_id, contactId, location: msg.location })

  // A contact card or something that cannot be shown: for the team to read, not an answer to anything.
  if (!answerable) return

  // From here a step that takes the message has answered it: the team is not told that the customer waits.
  const answered = () => endWatchOf(inserted.id)

  // An answer the shop is waiting for (COD order, recurring order) comes before the STOP words.
  if (await answerOpenQuestion({ instance, from: msg.from, text: msg.text, buttonPayload: msg.buttonPayload, contactId, contactName: msg.contactName })) return answered()
  // STOP / START keywords: record the choice, confirm once, no bot replies
  if (msg.text && await handleOptKeyword({ userId: instance.user_id, instance, from: msg.from, text: msg.text, contactId })) return answered()

  // CRM: chat media → contact files; a CSAT / NPS answer is recorded and ends here.
  // Replies to a scheduling prompt sent in the last 30 min (crm/appointments) win over other pending flows.
  if (await handleRecentSchedulingReply({ instance, from: msg.from, text: msg.text, replyId: msg.buttonPayload, contactId, contactName: msg.contactName })) return answered()
  if (msg.flowReply && await (await import('@/lib/wa-flows/inbound')).handleFlowReply({ instance, from: msg.from, flowReply: msg.flowReply, contactId, contactName: msg.contactName })) return answered()
  if (await crmInbound({ ownerId: instance.user_id, from: msg.from, text: msg.text, replyId: msg.buttonPayload, contactId, messageId: inserted.id, mediaUrl, mediaMimeType, mediaFilename })) return answered()
  // CRM: COD order answers (no bot reply), payment receipts
  if (await handleQuickWinsInbound({
    userId: instance.user_id, instanceId: instance.id, provider: 'cloud_api', from: msg.from, contactId,
    waMessageId: msg.messageId, messageRowId: inserted.id || null, type: resolvedType, text: msg.text || null,
    mediaUrl, mimeType: mediaMimeType, buttonPayload: msg.buttonPayload || null, buttonText: msg.text || null,
  })) return answered()
  // CRM insights: a product photo → catalog matches ('auto' mode answers with product cards, so the bots stay quiet)
  if (!tooLate && await queuePhoto({ userId: instance.user_id, instanceId: instance.id, contactId, from: msg.from, messageRowId: inserted.id || null, type: resolvedType, mediaUrl, mimeType: mediaMimeType })) return // answered once the cards are sent (lib/insights/photo.ts)

  // Loyalty keywords (points / rewards / redeem) and referral codes — lib/growth
  if (msg.text && await (await import('@/lib/growth/inbound')).handleGrowthInbound({ userId: instance.user_id, instance, from: msg.from, text: msg.text, contactId, contactName: msg.contactName })) return answered()

  // Commerce: catalog cart → order, shared location → delivery address, NOTIFY / PRICE / PAUSE keywords.
  if (mightBeCommerce(msg) && await handleCommerceInbound({
    userId: instance.user_id, instanceId: instance.id, from: msg.from, contactId, contactName: msg.contactName,
    type: msg.type, text: msg.text, location: msg.location, order: msg.order, replyId: msg.buttonPayload || null,
  })) return answered()

  // CRM journeys: a reply a running journey waits for ("wait for reply") goes to that journey only.
  if (await (await import('@/lib/journeys/inbound')).handleJourneyReply({ userId: instance.user_id, from: msg.from, text: msg.text, contactId })) return answered()

  // Bot replies — automation → chatbot → AI, at most one of them answers.
  // Long delays and AI replies that do not fit in the budget are scheduled.
  if (tooLate) return
  await runInboundBots({
    instance, from: msg.from, message: content, contactId,
    contactName: msg.contactName, deadline, emit, replyId: msg.buttonPayload,
  })
}

async function handleStatus(status: WebhookStatus, instances: Map<string, Resolved | null>, emit: Emit): Promise<void> {
  const db = supabaseAdmin()
  const errorCode = status.errors?.[0]?.code
  const errorMsg = status.errors?.[0]?.message || status.errors?.[0]?.title
  const recipientPhone = status.recipientId || status.recipient_id || 'unknown'

  // Scope by the instance that owns this phone_number_id: a status event must
  // never touch another tenant's message rows.
  const resolved = await findInstance(instances, status.phoneNumberId)
  if (!resolved || !status.messageId) {
    console.log(`[webhook status] no instance for phone_number_id=${status.phoneNumberId} msgId=${logId(status.messageId)}`)
    return
  }
  const instance = resolved.inst

  const { data: msgRows } = await db
    .from('messages')
    .select('id, campaign_id, contact_id, status, meta')
    .eq('wa_message_id', status.messageId)
    .in('instance_id', resolved.ids)
    .limit(1)
  const msgRow = msgRows?.[0]

  console.log(`[webhook status] phone=${maskPhone(recipientPhone)} msgId=${logId(status.messageId)} status=${status.status} campaign_id=${msgRow?.campaign_id || 'none'} found=${!!msgRow} error_code=${errorCode || 'none'}`)
  if (!msgRow) {
    // A one-time code has no message row: its reports are kept with the code.
    await (await import('@/lib/otp-delivery')).recordCodeStatus(db, {
      userId: instance.user_id, instanceIds: resolved.ids, messageId: status.messageId, status: status.status, error: { code: errorCode, message: errorMsg },
    })
    return
  }

  // Forward-only, compare-and-set on the current status: a late 'delivered'
  // never overwrites 'read', a Meta retry of the same receipt changes nothing
  // (and counts nothing), and the campaign counters move by the real
  // transition (read without delivered still counts as delivered; a later
  // 'failed' moves the message from sent to failed) — see lib/campaign-counters.
  const next = normalizeStatus(status.status)
  if (!next) return
  const r = await applyMessageStatus(db, {
    rowId: msgRow.id,
    next,
    row: msgRow,
    // Keep the existing meta (source, template, sent_by …); only add the error.
    extra: errorCode || errorMsg ? (row) => ({ meta: { ...row.meta, error_code: errorCode ?? null, error_msg: errorMsg ?? null } }) : undefined,
  })

  if (r.changed && ['delivered', 'read', 'failed'].includes(next)) {
    emit(instance.user_id, 'message_status', {
      message_id: status.messageId, id: msgRow.id, status: next, to: recipientPhone,
      contact_id: msgRow.contact_id || null, campaign_id: msgRow.campaign_id || null, instance_id: instance.id,
      ...(next === 'failed' ? { error: { code: errorCode || null, message: errorMsg || null } } : {}),
    })
  }
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  // ── GET: Meta verification handshake (unchanged URL and params) ──
  if (req.method === 'GET') {
    const mode = req.query['hub.mode'] as string
    const token = req.query['hub.verify_token'] as string
    const challenge = req.query['hub.challenge'] as string
    const result = await verifyWebhook(mode, token, challenge)
    if (result !== null) return res.status(200).send(result)
    return res.status(403).json({ error: 'Forbidden' })
  }

  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })

  let raw: Buffer
  try {
    raw = await readRawBody(req, 5 * 1024 * 1024)
  } catch {
    return res.status(413).json({ error: 'Payload too large' })
  }

  const sig = await verifyMetaSignature(raw, req.headers['x-hub-signature-256'])
  if (sig === 'invalid') {
    // Rollout safety: until META_SIGNATURE_MODE=enforce, a mismatch is logged
    // but the event is still processed, so inbound messages are never lost
    // (e.g. a tenant whose own Meta app secret isn't in META_APP_SECRETS yet).
    // Watch the logs for this line, add any missing app secret, then enforce.
    if (process.env.META_SIGNATURE_MODE === 'enforce') {
      console.error('[WEBHOOK] rejected: invalid X-Hub-Signature-256')
      return res.status(401).json({ error: 'Invalid signature' })
    }
    let pnid = ''
    try { pnid = String(JSON.parse(raw.toString('utf8'))?.entry?.[0]?.changes?.[0]?.value?.metadata?.phone_number_id || '') } catch {}
    console.error(`[WEBHOOK] ⚠️ signature mismatch (log-only; set META_SIGNATURE_MODE=enforce to reject) phone_number_id=${pnid || 'unknown'}`)
  }
  if (sig === 'unconfigured') {
    console.error('[WEBHOOK] ⚠️ SECURITY: META_APP_SECRET / META_APP_SECRETS not set — accepting UNSIGNED webhook. Set META_APP_SECRET now.')
  }

  let body: unknown
  try {
    body = JSON.parse(raw.toString('utf8') || '{}')
  } catch {
    return res.status(400).json({ error: 'Invalid JSON' })
  }

  const startedAt = Date.now()
  // Messages that are not in the database yet.
  const waiting = new Set<WebhookMessage>()
  const work = (async () => {
    try {
      const { messages, statuses } = parseWebhookPayload(body)
      messages.forEach(msg => waiting.add(msg))
      const instances = new Map<string, Resolved | null>()
      // Bots stop starting new work shortly before the response goes out.
      const deadline = startedAt + PROCESSING_BUDGET_MS - 500
      for (const msg of messages) {
        try {
          await handleInbound(msg, instances, deadline, () => waiting.delete(msg))
          waiting.delete(msg)
        } catch (err) { console.error('[WEBHOOK] message error:', err) }
      }
      const statusEvents: Promise<void>[] = []
      for (const status of statuses) {
        try {
          await handleStatus(status, instances, (...args) => { statusEvents.push(emitWebhookEvent(...args)) })
        } catch (err) { console.error('[WEBHOOK] status error:', err) }
      }
      await Promise.allSettled(statusEvents)
      // Number health (quality / limit / account updates) and per-message cost (statuses[].pricing).
      await handleNumberHealthWebhook(body)
    } catch (err) {
      console.error('Webhook error:', err)
    }
    return true
  })()

  const finished = await withTimeout(work, PROCESSING_BUDGET_MS, false)
  // Meta sends the delivery again after an error; what was saved is then skipped as a duplicate.
  if (waiting.size) return res.status(500).json({ error: 'Not processed' })
  if (!finished) console.warn(`[WEBHOOK] processing exceeded ${PROCESSING_BUDGET_MS}ms — acknowledging anyway`)

  res.status(200).json({ status: 'ok' })
}
