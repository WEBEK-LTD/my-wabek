import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { noStore, publicError, publicReadLimit } from '@/lib/appointments/public'
import { refreshPayment } from '@/lib/appointments/payments'
import { loadSettings, markPaymentPaid } from '@/lib/appointments/server'
import type { EventRow, RegistrationRow } from '@/lib/appointments/events'

// GET /api/public/events/ticket/:code[?check=1] — the attendee's ticket (re-checks a pending payment with ?check=1).
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const code = String(req.query.code || '').toUpperCase()
  if (!/^[A-Z0-9]{8,20}$/.test(code)) return res.status(404).json({ error: 'Not found' })
  if (!(await publicReadLimit(req, res))) return
  noStore(res)
  try {
    const db = supabaseAdmin()
    const load = async () => ((await db.from('event_registrations').select('*').eq('ticket_code', code).maybeSingle()).data as RegistrationRow | null)
    let reg = await load()
    if (!reg) return res.status(404).json({ error: 'Not found' })
    const settings = await loadSettings(db, reg.user_id)
    if (req.query.check && reg.status === 'pending_payment' && reg.payment_id) {
      const { data: pay } = await db.from('appointment_payments').select('id, user_id, external_id, status').eq('id', reg.payment_id).maybeSingle()
      if (pay && (await refreshPayment(db, settings, pay as never)) === 'paid') { await markPaymentPaid(db, reg.payment_id); reg = (await load()) || reg }
    }
    const { data: ev } = await db.from('crm_events').select('*').eq('id', reg.event_id).maybeSingle()
    const e = ev as EventRow | null
    if (!e) return res.status(404).json({ error: 'Not found' })
    const { data: pay } = reg.status === 'pending_payment' && reg.payment_id ? await db.from('appointment_payments').select('url, status').eq('id', reg.payment_id).maybeSingle() : { data: null }
    return res.status(200).json({
      ticket: { code: reg.ticket_code, name: reg.name, status: reg.status, checked_in_at: reg.checked_in_at, sent: !!reg.ticket_sent_at },
      pay_url: (pay as { url?: string; status?: string } | null)?.status === 'pending' ? (pay as { url?: string }).url : null,
      event: { title: e.title, venue: e.venue, starts_at: e.starts_at, ends_at: e.ends_at, cover_url: e.cover_url, slug: e.slug },
      business: { name: settings.business_name || '', logo_url: settings.logo_url, brand_color: settings.brand_color, timezone: settings.timezone },
    })
  } catch (e) {
    return publicError(res, e)
  }
}
