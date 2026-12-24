import { NextApiRequest, NextApiResponse } from 'next'
import { sendAdminPush } from '@/lib/mobile-push'
import { requireAuth } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { sendEmail, appBaseUrl, type EmailLang } from '@/lib/email'
import { renderEmail, getUserEmailLang } from '@/lib/email-templates'
import { hitRateLimit } from '@/lib/middleware'
import { getSupportHours, type SupportHours } from '@/lib/support-hours'

/** WhatsApp confirmation of a new ticket, in the customer's language, with the real support hours. */
function ticketOpenedText(lang: EmailLang, p: { name: string; number: string; subject: string; hours: SupportHours; url: string }): string {
  const h = `${p.hours.start}:00–${p.hours.end}:00 (${p.hours.timezone})`
  const name = p.name ? ` ${p.name}` : ''
  const lines = {
    en: [`Hi${name} 👋`, `🎫 We received your support ticket #${p.number}`, `Our team answers between ${h}.`, 'Follow it here:'],
    ar: [`مرحبًا${name} 👋`, `🎫 وصلتنا تذكرة الدعم رقم #${p.number}`, `يرد فريقنا بين ${h}.`, 'تابعها من هنا:'],
    fr: [`Bonjour${name} 👋`, `🎫 Nous avons bien reçu votre ticket #${p.number}`, `Notre équipe répond entre ${h}.`, 'Suivez-le ici :'],
    tr: [`Merhaba${name} 👋`, `🎫 #${p.number} numaralı destek talebinizi aldık`, `Ekibimiz ${h} saatleri arasında yanıtlar.`, 'Buradan takip edin:'],
  }[lang]
  return `${lines[0]}\n\n${lines[1]}\n📝 ${p.subject}\n\n${lines[2]}\n\n${lines[3]} ${p.url}`
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  // The account's support channel: every signed-in person of the account
  // (owner or any team member) may use it; tickets stay scoped to the owner.
  const user = await requireAuth(req, res)
  if (!user) return
  const db = supabaseAdmin()

  // Check table exists
  const { error: tableCheck } = await db.from('support_tickets').select('id').limit(1)
  if (tableCheck?.message?.includes('relation') || tableCheck?.message?.includes('schema cache')) {
    return res.status(503).json({ error: 'Support tables not found. Run migration 012_support_tickets.sql in Supabase SQL Editor.' })
  }

  if (req.method === 'GET') {
    const { data, error } = await db
      .from('support_tickets')
      .select('*')
      .eq('user_id', user.userId)
      .order('created_at', { ascending: false })
    if (error) {
      console.error('[support/tickets] list failed:', error.message)
      return res.status(500).json({ error: 'Could not load tickets', code: 'load_failed' })
    }
    return res.status(200).json({ tickets: data || [], support_hours: await getSupportHours() })
  }

  if (req.method === 'POST') {
    const { subject, message, whatsapp_phone } = req.body || {}
    if (!subject || !message || typeof subject !== 'string' || typeof message !== 'string') {
      return res.status(400).json({ error: 'subject and message required', code: 'invalid_input' })
    }
    if (subject.length > 300 || message.length > 10000) return res.status(400).json({ error: 'Input too long', code: 'input_too_long' })
    // Abuse guard: at most 5 new tickets per person per hour.
    if (!(await hitRateLimit(`support-ticket:${user.actualUserId || user.userId}`, 5, 60 * 60))) {
      return res.status(429).json({ error: 'Too many tickets opened. Please try again later.', code: 'ticket_rate_limited' })
    }
    // Optional number for the WhatsApp confirmation (digits, optional leading +).
    const waPhone = typeof whatsapp_phone === 'string' ? whatsapp_phone.replace(/[\s()-]/g, '').slice(0, 32) : ''
    if (waPhone && !/^\+?\d{6,15}$/.test(waPhone)) return res.status(400).json({ error: 'Invalid WhatsApp number', code: 'invalid_phone' })

    // Race-free ticket numbers from a Postgres sequence (migration 026).
    // Fallback to max+1 only if the function isn't deployed yet.
    let ticketNumber: number
    const { data: seqVal, error: seqErr } = await db.rpc('next_support_ticket_number')
    if (!seqErr && typeof seqVal === 'number') {
      ticketNumber = seqVal
    } else {
      const { data: maxRow } = await db.from('support_tickets').select('ticket_number').order('ticket_number', { ascending: false }).limit(1).maybeSingle()
      ticketNumber = (maxRow?.ticket_number || 7253) + 1
    }
    const { data: userRow } = await db.from('users').select('email, name, phone, language').eq('id', user.userId).single()

    const { data: ticket, error } = await db.from('support_tickets').insert({
      ticket_number: ticketNumber,
      user_id: user.userId,
      subject,
      status: 'open',
      whatsapp_phone: waPhone || null,
    }).select().single()
    if (error) {
      console.error('[support/tickets] insert error:', error.message)
      return res.status(500).json({ error: 'Failed to create ticket', code: 'server_error' })
    }

    const { error: msgErr } = await db.from('support_messages').insert({
      ticket_id: ticket.id, sender_type: 'user', sender_id: user.userId, content: message,
    })
    if (msgErr) {
      console.error('[support/tickets] first message insert failed:', msgErr.message)
      await db.from('support_tickets').delete().eq('id', ticket.id)
      return res.status(500).json({ error: 'Failed to create ticket', code: 'server_error' })
    }
    await sendAdminPush('support_ticket', { number: ticketNumber, from: userRow?.name || userRow?.email || 'Customer', subject: String(subject).slice(0, 120) }, { ticket_id: String(ticket.id) })

    const appUrl = appBaseUrl()
    const cleanSubject = subject.replace(/[\r\n]+/g, ' ').slice(0, 150)
    if (userRow?.email) {
      try {
        const mail = await renderEmail('ticket_opened', await getUserEmailLang(user.userId), {
          name: userRow.name || '',
          ticket_number: ticketNumber,
          subject: cleanSubject,
          url: `${appUrl}/dashboard/support`,
        })
        await sendEmail({ to: userRow.email, subject: mail.subject, html: mail.html, text: mail.text })
      } catch (e) { console.error('[support/tickets] customer email failed:', e instanceof Error ? e.message : e) }
    }

    try {
      const adminEmail = process.env.ADMIN_EMAIL || 'support@waabek.com'
      const mail = await renderEmail('ticket_admin_alert', 'en', {
        name: String(userRow?.name || userRow?.email || '').replace(/[\r\n]+/g, ' ').slice(0, 100),
        email: userRow?.email || '',
        ticket_number: ticketNumber,
        subject: cleanSubject,
        message,
        url: `${appUrl}/admin/support`,
      })
      await sendEmail({ to: adminEmail, subject: mail.subject, html: mail.html, text: mail.text })
    } catch (e) { console.error('[support/tickets] admin email failed:', e instanceof Error ? e.message : e) }

    // WhatsApp confirmation via notification system
    // The number given on the form wins over the account's phone.
    const userPhone = waPhone || (userRow as any)?.phone
    if (userPhone) {
      try {
        const { sendNotification } = await import('@/lib/wa-notifications')
        await sendNotification({
          userId: user.userId,
          phone: userPhone,
          templateKey: 'SUPPORT_TICKET_OPEN',
          params: { customer_name: userRow?.name || 'Customer' },
          fallbackText: ticketOpenedText(await getUserEmailLang(user.userId), { name: userRow?.name || '', number: String(ticketNumber), subject: cleanSubject, hours: await getSupportHours(), url: `${appUrl}/dashboard/support` }),
        })
      } catch (e: any) { console.error('[ticket open] WA error:', e.message) }
    }

    return res.status(200).json({ ticket, ticketNumber })
  }

  return res.status(405).end()
}
