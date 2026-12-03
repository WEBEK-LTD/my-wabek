import { NextApiRequest, NextApiResponse } from 'next'
import { requireAdmin } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { sendEmail } from '@/lib/email'
import { renderEmail, guessEmailLang } from '@/lib/email-templates'
import { logAction, getClientIp } from '@/lib/middleware'

/**
 * Status-page contact messages (status_messages; listed by GET /api/status/contact).
 *   PATCH { id, status: 'new' | 'read' }  mark read / unread
 *   POST  { id, message, subject? }       reply by email → status 'replied'
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const admin = await requireAdmin(req, res)
  if (!admin) return
  const db = supabaseAdmin()
  const { id } = req.body || {}
  if ((req.method === 'PATCH' || req.method === 'POST') && (typeof id !== 'string' || !id)) {
    return res.status(400).json({ error: 'id required' })
  }

  if (req.method === 'PATCH') {
    const status = req.body?.status
    if (status !== 'read' && status !== 'new') return res.status(400).json({ error: 'status must be read or new' })
    const { data, error } = await db.from('status_messages').update({ status }).eq('id', id).select('id, status').maybeSingle()
    if (error) {
      console.error('[admin/status-messages] update failed:', error.message)
      return res.status(500).json({ error: 'Failed to update message' })
    }
    if (!data) return res.status(404).json({ error: 'Message not found' })
    await logAction({ userId: admin.userId, action: 'admin_status_message_mark', resource: 'status_message', resourceId: id, details: { status }, ipAddress: getClientIp(req) })
    return res.status(200).json({ message: data })
  }

  if (req.method === 'POST') {
    const text = typeof req.body?.message === 'string' ? req.body.message.trim() : ''
    if (!text) return res.status(400).json({ error: 'message required' })
    if (text.length > 10000) return res.status(400).json({ error: 'Reply is too long' })

    const { data: msg, error: loadErr } = await db.from('status_messages').select('id, name, email, subject, message').eq('id', id).maybeSingle()
    if (loadErr) {
      console.error('[admin/status-messages] load failed:', loadErr.message)
      return res.status(500).json({ error: 'Failed to load message' })
    }
    if (!msg) return res.status(404).json({ error: 'Message not found' })

    const original = String(msg.subject || '').replace(/[\r\n]+/g, ' ').slice(0, 200)
    const originalMessage = String(msg.message || '').slice(0, 2000)
    // Status-page contacts have no account: reply in Arabic when the conversation is in Arabic.
    const mail = await renderEmail('contact_reply', guessEmailLang(text, msg.message, msg.subject), {
      name: msg.name || '',
      reply: text,
      original_subject: original,
      original_message: originalMessage,
    })
    const subject = typeof req.body?.subject === 'string' && req.body.subject.trim()
      ? req.body.subject.replace(/[\r\n]+/g, ' ').trim().slice(0, 200)
      : mail.subject

    const ok = await sendEmail({ to: msg.email, subject, html: mail.html, text: mail.text })
    if (!ok) return res.status(502).json({ error: 'The email could not be sent (check the SMTP settings)' })

    const { error: upErr } = await db.from('status_messages').update({ status: 'replied' }).eq('id', id)
    if (upErr) console.error('[admin/status-messages] marking replied failed:', upErr.message)
    await logAction({ userId: admin.userId, action: 'admin_status_message_reply', resource: 'status_message', resourceId: id, details: { to: msg.email, length: text.length }, ipAddress: getClientIp(req) })
    return res.status(200).json({ success: true, status: upErr ? 'read' : 'replied' })
  }

  return res.status(405).json({ error: 'Method not allowed' })
}
