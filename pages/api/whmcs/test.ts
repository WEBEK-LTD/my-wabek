import { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess } from '@/lib/auth'
import { sendWHMCSNotification, WHMCSEvent, WHMCSLang } from '@/lib/whmcs'

// POST /api/whmcs/test { phone, event, lang? } — sends the SAME notification a
// real WHMCS webhook would (lib/whmcs.ts: default connected number, the
// message texts customers get) with sample values. `lang` is the dashboard
// language: Arabic texts for 'ar', English otherwise (the WHMCS notification
// texts exist in those two languages); dates use the dashboard locale.
const EVENTS: readonly WHMCSEvent[] = [
  'invoice_created', 'invoice_paid', 'invoice_overdue', 'ticket_open', 'ticket_reply',
  'service_active', 'service_suspended', 'payment_reminder',
]

const LOCALES: Record<string, string> = { ar: 'ar-EG-u-nu-latn', en: 'en-GB', fr: 'fr-FR', tr: 'tr-TR' }

const SAMPLES: Record<WHMCSLang, Record<string, string>> = {
  ar: {
    client_name: 'عميل تجريبي', subject: 'مساعدة بخصوص خدمتي', service_name: 'استضافة المواقع',
    service_details: 'هذه رسالة تجريبية من WABEK',
  },
  en: {
    client_name: 'Test Client', subject: 'Help with my service', service_name: 'Web Hosting',
    service_details: 'This is a test message from WABEK',
  },
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireMemberAccess(req, res, 'integrations')
  if (!user) return

  const { phone, event, lang } = req.body || {}
  if (!phone || typeof phone !== 'string') return res.status(400).json({ error: 'phone required' })
  const ev: WHMCSEvent = EVENTS.includes(event) ? event : 'invoice_paid'
  const uiLang = typeof lang === 'string' && LOCALES[lang] ? lang : 'en'
  const msgLang: WHMCSLang = uiLang === 'ar' ? 'ar' : 'en'

  let dueDate: string
  try {
    dueDate = new Intl.DateTimeFormat(LOCALES[uiLang], { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(Date.now() + 7 * 86400000))
  } catch {
    dueDate = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10)
  }

  const r = await sendWHMCSNotification({
    userId: user.userId,
    phone,
    event: ev,
    lang: msgLang,
    variables: {
      ...SAMPLES[msgLang],
      invoice_id: '1234', ticket_id: '42', amount: '99.00', currency: 'USD', due_date: dueDate,
      invoice_url: 'https://your-whmcs.com/viewinvoice.php?id=1234',
      ticket_url: 'https://your-whmcs.com/viewticket.php?tid=42',
    },
  })
  if (!r.sent) {
    if (r.reason === 'no_instance') return res.status(400).json({ error: 'No connected WhatsApp instance', code: 'no_instance' })
    if (r.reason === 'outside_window') return res.status(422).json({ error: r.error, code: 'outside_window' })
    console.error('WHMCS test send error:', r.error)
    return res.status(r.blocked ? 403 : 502).json({ error: r.error || 'Send failed — check your WhatsApp instance is connected', ...(r.blocked ? { code: r.blocked } : {}) })
  }
  return res.status(200).json({ success: true, message_id: r.messageId || null })
}
