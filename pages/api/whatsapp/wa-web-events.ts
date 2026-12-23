import { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { safeEqual } from '@/lib/security'
import { uploadMediaBuffer, parseDataUrl } from '@/lib/media-storage'
import { isValidInstanceId } from '@/lib/wa-web'
import { crmAutomationInbound } from '@/lib/crm-automation/inbound'
import { runInboundBots } from '@/lib/bot-orchestrator'
import { insertMessage } from '@/lib/message-insert'
import { notifyNewMessage, notifyInstanceConnected, notifyInstanceDisconnected } from '@/lib/notifications'
import { v4 as uuidv4 } from 'uuid'
import { emitWebhookEvent } from '@/lib/outgoing-webhooks'
import { handleOptKeyword } from '@/lib/opt-out'
import { captureSharedLocation } from '@/lib/field-team/geo'
import { handleCommerceInbound, mightBeCommerce } from '@/lib/commerce/chat'
import { applyMessageStatus, normalizeStatus } from '@/lib/campaign-counters'
import { crmInbound } from '@/lib/crm-support/inbound'
import { handleRecentSchedulingReply } from '@/lib/appointments/wa-inbound'
import { handleQuickWinsInbound } from '@/lib/crm-qw/inbound'
import { queuePhoto } from '@/lib/insights/photo'
import { recordContactSource } from '@/lib/crm/source'
import { aiInboundObserve } from '@/lib/ai-crm/inbound'

// Inbound WA Web media arrives as base64 data: URLs inside the JSON body.
export const config = { api: { bodyParser: { sizeLimit: '25mb' } } }

// Bots must have finished (or scheduled the rest) within this time, so the
// event is answered before the function's own timeout (Netlify: 10 s by
// default) freezes it. Raise WA_WEB_EVENT_BUDGET_MS only together with the
// function timeout (Site settings → Functions).
const EVENT_BUDGET_MS = Math.min(Math.max(parseInt(process.env.WA_WEB_EVENT_BUDGET_MS || '', 10) || 7500, 3000), 25000)

/** Accepted event secrets: WA_WEB_SERVER_SECRET (as before) and, if set, WABEK_EVENTS_SECRET. */
function eventSecrets(): string[] {
  return [process.env.WA_WEB_SERVER_SECRET || '', process.env.WABEK_EVENTS_SECRET || ''].filter(Boolean)
}

/**
 * Re-host a data: URL from the Baileys server on our storage, so the DB
 * stores a short storage URL instead of megabytes of base64. Already-hosted
 * http(s) URLs (Baileys uploading itself) are kept as they are.
 */
async function hostInboundMedia(mediaUrl: unknown, userId: string, mimeType?: string): Promise<string | null> {
  if (!mediaUrl || typeof mediaUrl !== 'string') return null
  if (/^https:\/\//i.test(mediaUrl)) return mediaUrl
  const parsed = parseDataUrl(mediaUrl)
  if (!parsed) return null
  const uploaded = await uploadMediaBuffer(parsed.buffer, { userId, mimeType: mimeType || parsed.mimeType })
  if (!uploaded) console.error('[wa-web-events] media upload failed — storing message without media')
  return uploaded?.url || null
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })

  // With a configured secret: constant-time check, reject on mismatch.
  // Without one (not yet set on Netlify): ACCEPT, as the previous code did,
  // so inbound WhatsApp Web (QR) messages are not lost — with a loud warning.
  const secrets = eventSecrets()
  if (!secrets.length) {
    console.error('[wa-web-events] ⚠️ SECURITY: WA_WEB_SERVER_SECRET is not set — accepting UNAUTHENTICATED event. Set WA_WEB_SERVER_SECRET (= SERVER_SECRET on Railway) now.')
  } else {
    const provided = req.headers['x-secret'] || req.headers['x-wa-secret']
    if (!secrets.some(s => safeEqual(provided, s))) {
      return res.status(403).json({ error: 'Forbidden' })
    }
  }

  const startedAt = Date.now()
  const db = supabaseAdmin()
  const { event, instanceId } = req.body || {}
  // Outgoing webhooks run alongside bot replies and are awaited at the end
  const webhookEvents: Promise<void>[] = []
  const emit = (...args: Parameters<typeof emitWebhookEvent>) => { webhookEvents.push(emitWebhookEvent(...args)) }
  const data = (req.body?.data || {}) as Record<string, any>
  if (!isValidInstanceId(instanceId)) return res.status(400).json({ error: 'Invalid instanceId' })

  try {
    switch (event) {
      case 'qr_updated': {
        await db.from('whatsapp_instances').update({ qr_code: data.qrCode, status: 'qr_pending' }).eq('id', instanceId)
        break
      }

      case 'display_name_update': {
        if (data.displayName) {
          await db.from('whatsapp_instances')
            .update({ display_name: data.displayName })
            .eq('id', instanceId)
          console.log(`[wa-web-events] display_name updated: ${data.displayName} for ${instanceId}`)
        }
        break
      }

      case 'connected': {
        // Build update — only include display_name if we actually received one
        // (never overwrite existing name with null/empty)
        const connUpdate: Record<string, unknown> = {
          status: 'connected',
          phone_number: data.phoneNumber || 'unknown',
          qr_code: null,
          last_seen_at: new Date().toISOString(),
        }
        if (data.displayName) connUpdate.display_name = data.displayName

        await db.from('whatsapp_instances').update(connUpdate).eq('id', instanceId)

        const { data: inst } = await db.from('whatsapp_instances').select('user_id, phone_number').eq('id', instanceId).maybeSingle()
        if (inst) await notifyInstanceConnected(inst.user_id, data.phoneNumber || inst.phone_number, instanceId)
        break
      }

      case 'disconnected': {
        const { data: inst } = await db.from('whatsapp_instances').select('user_id, phone_number').eq('id', instanceId).maybeSingle()
        await db.from('whatsapp_instances').update({ status: 'disconnected', qr_code: null }).eq('id', instanceId)
        if (inst) await notifyInstanceDisconnected(inst.user_id, inst.phone_number, instanceId)
        break
      }

      case 'message_received': {
        console.log(`[wa-web-events] message_received instanceId=${instanceId} from=${data.from} type=${data.type}`)

        // Filter newsletter/broadcast
        if (data.from && (
          data.from.includes('@newsletter') ||
          data.from.includes('@broadcast') ||
          data.from.includes('status@') ||
          data.from === 'status@broadcast'
        )) {
          console.log(`[wa-web-events] skip newsletter/broadcast from=${data.from}`)
          break
        }
        // WhatsApp groups (#109): '…@g.us' messages go to the group inbox when the plan has it (lib/wa-groups).
        if (typeof data.from === 'string' && data.from.endsWith('@g.us') && await (await import('@/lib/wa-groups/inbound')).handleWaGroupInbound(instanceId, data)) break

        const { data: instance, error: instErr } = await db.from('whatsapp_instances').select('*').eq('id', instanceId).maybeSingle()
        if (!instance) {
          console.log(`[wa-web-events] instance not found instanceId=${instanceId} error=${instErr?.message}`)
          break
        }
        console.log(`[wa-web-events] instance found userId=${instance.user_id}`)

        // Dedupe: never process the same inbound message twice
        if (data.messageId) {
          const { data: seen } = await db.from('messages').select('id')
            .eq('wa_message_id', data.messageId).eq('instance_id', instanceId).eq('direction', 'inbound').limit(1)
          if (seen?.length) {
            console.log(`[wa-web-events] duplicate message ${data.messageId} — skipped`)
            break
          }
        }

        // Find or create contact
        let contactId: string | null = null
        const { data: contacts } = await db.from('contacts').select('id, is_blocked').eq('user_id', instance.user_id).eq('phone', data.from).limit(1)
        // Blocked by this tenant (chat → Block contact / Report spam): drop silently.
        if (contacts?.[0]?.is_blocked) {
          console.log('[wa-web-events] message from a blocked contact — dropped')
          break
        }
        if (contacts?.[0]) {
          contactId = contacts[0].id
        } else {
          const { data: newContact } = await db.from('contacts').insert({
            id: uuidv4(), user_id: instance.user_id, phone: data.from, name: data.pushName || null, tags: [],
          }).select().maybeSingle()
          contactId = newContact?.id || null
          if (newContact) {
            emit(instance.user_id, 'contact_created', {
              contact_id: newContact.id, phone: newContact.phone, name: newContact.name || null, source: 'inbound_message',
              instance_id: instanceId,
            })
            await recordContactSource(db, instance.user_id, [newContact.id], 'whatsapp', { instance_id: instanceId })
          }
        }

        const content = data.text || data.caption || `[${data.type}]`
        console.log(`[wa-web-events] saving message contactId=${contactId} mediaUrl=${data.mediaUrl ? 'yes' : 'no'}`)

        let mediaUrl: string | null = null
        try {
          mediaUrl = await hostInboundMedia(data.mediaUrl, instance.user_id, data.mimeType || data.mimetype)
        } catch (e: any) {
          console.error('[wa-web-events] media hosting error (non-fatal):', e?.message)
        }

        // Save message (safe — falls back if media columns missing in DB)
        const { id: savedId, error: msgErr, duplicate } = await insertMessage({
          user_id:        instance.user_id,
          instance_id:    instanceId,
          contact_id:     contactId,
          wa_message_id:  data.messageId,
          direction:      'inbound',
          type:           data.type || 'text',
          content,
          status:         'delivered',
          media_url:      mediaUrl,
          media_mime_type: data.mimeType || data.mimetype || null,
          media_filename: data.filename || null,
        })

        if (duplicate) {
          console.log(`[wa-web-events] duplicate insert ${data.messageId} — skipped`)
          break
        }
        if (msgErr) {
          console.error(`[wa-web-events] ❌ message save failed:`, msgErr)
        } else {
          console.log(`[wa-web-events] ✅ message saved wa_message_id=${data.messageId}`)
        }

        // Notification
        await notifyNewMessage(instance.user_id, data.pushName || data.from, content, instanceId, contactId)

        emit(instance.user_id, 'message_received', {
          message_id: data.messageId || null, id: msgErr ? null : savedId, from: data.from, name: data.pushName || null,
          message: content, type: data.type || 'text', media_url: mediaUrl, contact_id: contactId,
          instance_id: instanceId, provider: 'wa_web',
        })

        // Auto-create inbox conversation — scoped to this instance (inbox)
        try {
          await db.from('conversation_assignments').upsert({
            owner_id:        instance.user_id,
            contact_id:      contactId,
            instance_id:     instanceId,
            status:          'open',
            priority:        'normal',
            last_message_at: new Date().toISOString(),
            updated_at:      new Date().toISOString(),
            last_activity:   new Date().toISOString(),
            review_status:   'active',
          }, { onConflict: 'owner_id,contact_id,instance_id', ignoreDuplicates: false })
        } catch (e: any) {
          console.error('[wa-web-events] conversation upsert error:', e?.message)
        }

        // CRM AI (lib/ai-crm): queue voice-note transcription + conversation analysis — never replies.
        await aiInboundObserve({ ownerId: instance.user_id, contactId, messageId: msgErr ? null : savedId, type: data.type || 'text', mediaUrl })
        // CRM automation (observer, never replies): stop sequences on reply, routing / lead assignment, no-reply watch.
        await crmAutomationInbound({ ownerId: instance.user_id, instanceId, contactId, text: data.text || data.caption || null })
        // Field team: a shared location becomes the customer's map point (passive — never replies, never ends the flow).
        if (data.location) await captureSharedLocation({ ownerId: instance.user_id, contactId, location: data.location })

        // STOP / START keywords: record the choice, confirm once, no bot replies
        if (data.text && await handleOptKeyword({ userId: instance.user_id, instance, from: data.from, text: data.text, contactId })) break

        // CRM: chat media → contact files; a CSAT / NPS answer (numbered reply) is recorded and ends here.
        // Replies to a scheduling prompt sent in the last 30 min (crm/appointments) win over other pending flows.
        if (await handleRecentSchedulingReply({ instance, from: data.from, text: data.text, contactId, contactName: data.pushName })) break
        if (await crmInbound({ ownerId: instance.user_id, from: data.from, text: data.text, contactId, messageId: msgErr ? null : savedId, mediaUrl, mediaMimeType: data.mimeType || data.mimetype || null, mediaFilename: data.filename || null })) break
        // CRM: tracked-link attribution, COD order answers (no bot reply), payment receipts
        if (await handleQuickWinsInbound({
          userId: instance.user_id, instanceId, provider: 'wa_web', from: data.from, contactId,
          waMessageId: data.messageId || null, messageRowId: msgErr ? null : savedId, type: data.type || 'text',
          text: data.text || data.caption || null, mediaUrl, mimeType: data.mimeType || data.mimetype || null,
        })) break
        // CRM insights: a product photo → catalog matches ('auto' mode answers with product cards, so the bots stay quiet)
        if (await queuePhoto({ userId: instance.user_id, instanceId, contactId, from: data.from, messageRowId: msgErr ? null : savedId, type: data.type || 'text', mediaUrl, mimeType: data.mimeType || data.mimetype || null })) break

        // Loyalty keywords (points / rewards / redeem) and referral codes — lib/growth
        if (data.text && await (await import('@/lib/growth/inbound')).handleGrowthInbound({ userId: instance.user_id, instance, from: data.from, text: data.text, contactId, contactName: data.pushName })) break

        // Commerce: shared location → delivery address, NOTIFY / PRICE / PAUSE keywords.
        const commerceMsg = { type: data.type || 'text', text: data.text || null, location: data.location || null, order: null, replyId: null }
        if (mightBeCommerce(commerceMsg) && await handleCommerceInbound({
          ...commerceMsg, userId: instance.user_id, instanceId, from: data.from, contactId, contactName: data.pushName || null,
        })) break

        // CRM journeys: a reply a running journey waits for ("wait for reply") goes to that journey only.
        if (await (await import('@/lib/journeys/inbound')).handleJourneyReply({ userId: instance.user_id, from: data.from, text: data.text, contactId })) break

        // Bot replies — automation → chatbot → AI, at most one of them
        // answers. Long delays and AI replies that do not fit in the time
        // budget are scheduled (bot_scheduled_jobs, run by the cron).
        const responder = await runInboundBots({
          instance, from: data.from, message: content, contactId,
          contactName: data.pushName, deadline: startedAt + EVENT_BUDGET_MS, emit,
        })
        console.log(`[wa-web-events] bot reply by ${responder || 'none'}`)
        break
      }

      case 'message_status': {
        // Update main messages table
        if (!data.messageId) break
        // Older Baileys builds sent 'played' (voice notes); messages.status
        // only allows pending/sent/delivered/read/failed.
        const newStatus = normalizeStatus(data.status)
        if (!newStatus) break
        const { data: rows } = await db.from('messages').select('id, status, user_id, contact_id, campaign_id, meta')
          .eq('wa_message_id', data.messageId).eq('instance_id', instanceId).limit(5)
        // Monotonic (never read → delivered, delivered → sent; receipts can
        // arrive out of order), compare-and-set per row, and the campaign
        // delivered / read counters move with each real transition — same
        // rules as the Cloud API webhook (lib/campaign-counters).
        let changedRow: { id: string; user_id: string; contact_id: string | null; campaign_id: string | null } | null = null
        for (const row of rows || []) {
          const r = await applyMessageStatus(db, { rowId: row.id, next: newStatus, row })
          if (r.changed && !changedRow) changedRow = row
        }

        console.log(`[message_status] id=${data.messageId} status=${newStatus} updated=${changedRow ? 1 : 0}`)

        if (changedRow && ['delivered', 'read', 'failed'].includes(newStatus)) {
          emit(changedRow.user_id, 'message_status', {
            message_id: data.messageId, id: changedRow.id, status: newStatus, to: data.to || data.remoteJid || null,
            contact_id: changedRow.contact_id || null, campaign_id: changedRow.campaign_id || null, instance_id: instanceId,
          })
        }
        
        // Also update support_messages if this messageId belongs to a support reply
        try {
          await db
            .from('support_messages')
            .update({ wa_message_id: data.messageId })
            .eq('wa_message_id', data.messageId)
        } catch {}

        break
      }
    }
  } catch (err) {
    console.error('WA Web event error:', err)
  }
  await Promise.allSettled(webhookEvents)

  res.status(200).json({ ok: true })
}
