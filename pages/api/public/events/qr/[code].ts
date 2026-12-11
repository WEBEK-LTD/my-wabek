import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { qrPng } from '@/lib/appointments/qr-png'
import { ticketPageUrl } from '@/lib/appointments/events'

// GET /api/public/events/qr/:code(.png) — PNG QR of a ticket (sent as a WhatsApp image).
// The code is the unguessable ticket id; only existing, non-cancelled tickets render.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return res.status(405).end()
  const code = String(req.query.code || '').replace(/\.png$/i, '').toUpperCase()
  if (!/^[A-Z0-9]{8,20}$/.test(code)) return res.status(404).end()
  const { data } = await supabaseAdmin().from('event_registrations').select('status').eq('ticket_code', code).maybeSingle()
  if (!data || (data as { status: string }).status === 'cancelled') return res.status(404).end()
  const png = qrPng(ticketPageUrl(code), { scale: 12, margin: 4 })
  res.setHeader('Content-Type', 'image/png')
  res.setHeader('Content-Length', String(png.length))
  res.setHeader('Cache-Control', 'private, max-age=3600')
  return res.status(200).send(png)
}
