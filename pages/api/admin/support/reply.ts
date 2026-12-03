import { NextApiRequest, NextApiResponse } from 'next'
import { sendMobilePush } from '@/lib/mobile-push'
import { requireAdmin } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { sendEmail } from '@/lib/email'
import { smartSend, smartSendWAWeb, resolveProvider } from '@/lib/wa-smart-send'
import { escapeHtml } from '@/lib/security'
import { logAction, getClientIp } from '@/lib/middleware'
import { getSetting } from '@/lib/settings'
import { isMissingDbObjectNamed } from '@/lib/db-compat'

/** What happened to each channel; the admin UI shows these (pages/admin/support.tsx). */
export interface SupportReplyResults {
  email: 'sent' | 'failed' | 'skipped'
  email_reason?: 'no_email'
  whatsapp: 'sent' | 'failed' | 'skipped'
  whatsapp_reason?: 'no_phone' | 'no_instance' | 'send_failed' | 'outside_window'
  whatsapp_method?: string
  /** Platform number (Admin → System WhatsApp) or the replying admin's own. */
  whatsapp_sender?: 'platform' | 'admin'
  template_used?: boolean
}

// Customer-facing texts in the user's language (users.language); English otherwise.
const TEXTS = {
  en: {
    subject: (n: string, s: string) => `We replied to your ticket #${n} — ${s}`,
    heading: (n: string) => `We replied to your ticket #${n} 💬`,
    hi: (name: string) => `Hi ${name},`,
    there: 'there',
    ticket: 'Ticket',
    wa: (name: string, n: string, s: string, body: string) => `Hi ${name} 👋\n\nWe replied to your support ticket *#${n}*\n${s}\n\n${body}`,
  },
  ar: {
    subject: (n: string, s: string) => `رددنا على تذكرتك رقم ${n} — ${s}`,
    heading: (n: string) => `رددنا على تذكرتك رقم ${n} 💬`,
    hi: (name: string) => `مرحبًا ${name}،`,
    there: 'بك',
    ticket: 'التذكرة',
    wa: (name: string, n: string, s: string, body: string) => `مرحبًا ${name} 👋\n\nرددنا على تذكرة الدعم *#${n}*\n${s}\n\n${body}`,
  },
  fr: {
    subject: (n: string, s: string) => `Nous avons répondu à votre ticket n°${n} — ${s}`,
    heading: (n: string) => `Nous avons répondu à votre ticket n°${n} 💬`,
    hi: (name: string) => `Bonjour ${name},`,
    there: '',
    ticket: 'Ticket',
    wa: (name: string, n: string, s: string, body: string) => `Bonjour ${name} 👋\n\nNous avons répondu à votre ticket de support *#${n}*\n${s}\n\n${body}`,
  },
  tr: {
    subject: (n: string, s: string) => `#${n} numaralı talebinizi yanıtladık — ${s}`,
    heading: (n: string) => `#${n} numaralı talebinizi yanıtladık 💬`,
    hi: (name: string) => `Merhaba ${name},`,
    there: '',
    ticket: 'Talep',
    wa: (name: string, n: string, s: string, body: string) => `Merhaba ${name} 👋\n\n*#${n}* numaralı destek talebinizi yanıtladık\n${s}\n\n${body}`,
  },
} as const

const INSTANCE_COLS = 'id,user_id,phone_number_id,access_token,instance_type,type,status'
const CONNECTED = ['connected', 'active', 'open']

type Instance = { id: string; user_id: string; phone_number_id: string; access_token: string; instance_type?: string; type?: string; status?: string }

/**
 * Sender for support replies: the platform number chosen in Admin → System
 * WhatsApp (otp_instance_id) when it is connected, else the replying admin's
 * own instance (connected first).
 */
async function resolveSender(adminUserId: string): Promise<{ inst: Instance; sender: 'platform' | 'admin' } | null> {
  const db = supabaseAdmin()
  const platformId = await getSetting('otp_instance_id', '') as string
  if (platformId) {
    const { data } = await db.from('whatsapp_instances').select(INSTANCE_COLS).eq('id', platformId).in('status', CONNECTED).maybeSingle()
    if (data) return { inst: data as Instance, sender: 'platform' }
  }
  const { data: insts } = await db.from('whatsapp_instances').select(INSTANCE_COLS)
    .eq('user_id', adminUserId).in('status', CONNECTED).limit(1)
  let inst = insts?.[0] as Instance | undefined
  if (!inst) {
    const { data: anyInst } = await db.from('whatsapp_instances').select(INSTANCE_COLS).eq('user_id', adminUserId).limit(1)
    inst = anyInst?.[0] as Instance | undefined
  }
  return inst ? { inst, sender: 'admin' } : null
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).end()
  const admin = await requireAdmin(req, res)
  if (!admin) return

  const { ticket_id, content } = req.body || {}
  if (typeof ticket_id !== 'string' || !ticket_id || typeof content !== 'string' || !content.trim()) {
    return res.status(400).json({ error: 'ticket_id and content required' })
  }
  if (content.length > 10000) return res.status(400).json({ error: 'Reply is too long' })

  const db = supabaseAdmin()

  const { error: tableCheck } = await db.from('support_tickets').select('id').limit(1)
  if (tableCheck?.message?.includes('relation') || tableCheck?.message?.includes('schema cache')) {
    return res.status(503).json({ error: 'Run migration 012_support_tickets.sql first' })
  }

  let { data: ticket, error: ticketErr } = await db
    .from('support_tickets')
    .select('*, users(id,name,email,phone,language), whatsapp_phone')
    .eq('id', ticket_id)
    .maybeSingle()
  if (ticketErr && isMissingDbObjectNamed(ticketErr, 'language')) {
    const retry = await db.from('support_tickets').select('*, users(id,name,email,phone), whatsapp_phone').eq('id', ticket_id).maybeSingle()
    ticket = retry.data as typeof ticket
    ticketErr = retry.error
  }
  if (!ticket) return res.status(404).json({ error: 'Ticket not found' })

  const ticketUser = ticket.users as { id?: string; name?: string | null; email?: string | null; phone?: string | null; language?: string | null } | null
  const ticketNum = String(ticket.ticket_number ?? '')
  const lang = (ticketUser?.language && ticketUser.language in TEXTS ? ticketUser.language : 'en') as keyof typeof TEXTS
  const tx = TEXTS[lang]
  const displayName = ticketUser?.name || tx.there || TEXTS.en.there

  // Save admin message (keep its id so we can attach the WA message id later)
  const { data: savedMsg, error: msgErr } = await db.from('support_messages').insert({
    ticket_id, sender_type: 'admin', sender_id: admin.userId, content,
  }).select('id').single()
  if (msgErr) {
    console.error('[support reply] saving message failed:', msgErr.message)
    return res.status(500).json({ error: 'Failed to save reply' })
  }

  await db.from('support_tickets').update({
    status: 'pending', updated_at: new Date().toISOString(),
  }).eq('id', ticket_id)

  const results: SupportReplyResults = { email: 'skipped', whatsapp: 'skipped' }

  // ── 1. Email ──────────────────────────────────────────────
  if (ticketUser?.email) {
    try {
      const num = escapeHtml(ticketNum)
      const subj = escapeHtml(ticket.subject)
      const ok = await sendEmail({
        to: ticketUser.email,
        subject: tx.subject(ticketNum, String(ticket.subject || '').replace(/[\r\n]+/g, ' ')),
        html: `<div dir="${lang === 'ar' ? 'rtl' : 'ltr'}" style="font-family:sans-serif;max-width:560px;margin:0 auto">
          <h2>${escapeHtml(tx.heading(ticketNum))}</h2>
          <p>${escapeHtml(tx.hi(displayName))}</p>
          <div style="background:#f0fdf4;border-left:4px solid #25D366;padding:16px;margin:16px 0;border-radius:0 8px 8px 0">
            <p style="margin:0;white-space:pre-wrap">${escapeHtml(content)}</p>
          </div>
          <p><strong>${escapeHtml(tx.ticket)}:</strong> #${num} — ${subj}</p>
        </div>`,
      })
      results.email = ok ? 'sent' : 'failed'
    } catch (e: any) {
      console.error('[support reply] email error:', e?.message)
      results.email = 'failed'
    }
  } else {
    results.email_reason = 'no_email'
  }

  // ── 2. WhatsApp ───────────────────────────────────────────
  const waMessage = tx.wa(displayName, ticketNum, String(ticket.subject || ''), content)

  // Only the ticket's own number or the account's phone. Never a row from the user's
  // contacts: those are the user's customers, not the user.
  let userPhone: string | null = (ticket as any).whatsapp_phone || ticketUser?.phone || null
  if (userPhone) userPhone = userPhone.replace(/[^0-9]/g, '') || null

  if (!userPhone) {
    results.whatsapp_reason = 'no_phone'
  } else {
    const resolved = await resolveSender(admin.userId)
    if (!resolved) {
      results.whatsapp_reason = 'no_instance'
    } else {
      const { inst, sender } = resolved
      results.whatsapp_sender = sender
      // The platform number belongs to whichever account connected it; sends
      // and the contact lookup are made as that account.
      const senderUserId = inst.user_id || admin.userId
      try {
        const provider = resolveProvider(inst)
        console.log(`[support reply] ticket #${ticketNum} instance_id=${inst.id} sender=${sender} provider=${provider.toUpperCase()}`)
        const { data: cr } = await db.from('contacts').select('id').eq('user_id', senderUserId).eq('phone', userPhone).maybeSingle()

        let waResult: { messageId: string | null; method: string; error?: string }
        if (provider === 'wa_web') {
          waResult = await smartSendWAWeb({
            userId: senderUserId, instanceId: inst.id,
            to: userPhone, text: waMessage, contactId: cr?.id || null,
            source: 'support_reply', bypassLimits: sender === 'platform',
          })
        } else {
          // Support replies always use a template (SUPPORT_REPLY →
          // support_ticket_update with {{customer_name}}, renamable in
          // /admin/wa-templates; "default support template" wins when set).
          waResult = await smartSend({
            userId: senderUserId, instanceId: inst.id,
            phoneNumberId: inst.phone_number_id, accessToken: inst.access_token,
            to: userPhone, text: waMessage, contactId: cr?.id || null,
            templateKey: 'SUPPORT_REPLY', templateLanguage: 'en',
            templateComponents: [{
              type: 'body',
              parameters: [{ type: 'text', parameter_name: 'customer_name', text: ticketUser?.name || 'Customer' }],
            }],
            source: 'support_reply',
            ticketId: ticket_id,
            forceTemplate: true,
            bypassLimits: sender === 'platform',
          })
        }

        results.whatsapp_method = waResult.method
        results.template_used = waResult.method === 'template'
        if (waResult.messageId) {
          await db.from('support_messages').update({ wa_message_id: waResult.messageId }).eq('id', savedMsg.id)
          results.whatsapp = 'sent'
        } else {
          console.error('[support reply] WA send failed:', waResult.error)
          results.whatsapp = 'failed'
          results.whatsapp_reason = waResult.error === 'outside_window' ? 'outside_window' : 'send_failed'
        }
      } catch (e: any) {
        console.error(`[support reply] WA error:`, e?.message)
        results.whatsapp = 'failed'
        results.whatsapp_reason = 'send_failed'
      }
    }
  }

  await logAction({
    userId: admin.userId, action: 'admin_support_reply', resource: 'support_ticket', resourceId: ticket_id,
    details: { status: 'pending', email: results.email, whatsapp: results.whatsapp, whatsapp_sender: results.whatsapp_sender }, ipAddress: getClientIp(req),
  })
  if (ticketUser?.id) await sendMobilePush(ticketUser.id, 'support_answered', { number: ticketNum, preview: content.slice(0, 160) }, { ticket_id: String(ticket_id) })
  return res.status(200).json({ success: true, results })
}
