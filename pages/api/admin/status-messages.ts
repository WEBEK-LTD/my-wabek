import { NextApiRequest, NextApiResponse } from 'next'
import { requireAdmin } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { sendEmail, emailTemplate } from '@/lib/email'
import { escapeHtml } from '@/lib/security'
import { logAction, getClientIp } from '@/lib/middleware'
import { getSetting } from '@/lib/settings'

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

    const brandSettings = await getSetting('brand_settings', null) as { brand_name?: string; brand_color?: string } | null
    const brand = (typeof brandSettings?.brand_name === 'string' && brandSettings.brand_name.trim()) || process.env.NEXT_PUBLIC_APP_NAME || 'WABEK'
    const original = String(msg.subject || '').replace(/[\r\n]+/g, ' ').slice(0, 200)
    const subject = typeof req.body?.subject === 'string' && req.body.subject.trim()
      ? req.body.subject.replace(/[\r\n]+/g, ' ').trim().slice(0, 200)
      : `Re: ${original}`

    const ok = await sendEmail({
      to: msg.email,
      subject,
      html: emailTemplate(`
        <p style="margin:0 0 12px;color:#0f172a">Hi ${escapeHtml(msg.name || '')},</p>
        <p style="margin:0 0 16px;color:#0f172a;white-space:pre-wrap">${escapeHtml(text)}</p>
        <div style="border-left:3px solid #e5e7eb;padding:8px 12px;color:#6b7280;font-size:13px">
          <p style="margin:0 0 4px"><strong>${escapeHtml(original)}</strong></p>
          <p style="margin:0;white-space:pre-wrap">${escapeHtml(String(msg.message || '').slice(0, 2000))}</p>
        </div>
      `, brand, brandSettings?.brand_color || '#00D46A'),
      text: `${text}\n\n---\n${original}\n${String(msg.message || '').slice(0, 2000)}`,
    })
    if (!ok) return res.status(502).json({ error: 'The email could not be sent (check the SMTP settings)' })

    const { error: upErr } = await db.from('status_messages').update({ status: 'replied' }).eq('id', id)
    if (upErr) console.error('[admin/status-messages] marking replied failed:', upErr.message)
    await logAction({ userId: admin.userId, action: 'admin_status_message_reply', resource: 'status_message', resourceId: id, details: { to: msg.email, length: text.length }, ipAddress: getClientIp(req) })
    return res.status(200).json({ success: true, status: upErr ? 'read' : 'replied' })
  }

  return res.status(405).json({ error: 'Method not allowed' })
}
