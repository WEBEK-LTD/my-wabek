// Public warranty registration (QR page /warranty/:slug). No auth needed; rate-limited per IP,
// for staff of the shop (the phone app sends its login) per person.
//   POST { name, phone, serial_number?, purchase_date?, consent: true }
//   → 201 { ok, product_name, starts_on, expires_on }
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { getAuthUser, getTokenFromRequest, memberCan } from '@/lib/auth'
import { getClientIp, hitRateLimit } from '@/lib/middleware'
import { businessName } from '@/lib/crm-support/server'
import { accountToday, loadRegistrationPage, messageDate, normalizePhone, reminderParams, upsertContactForRegistration } from '@/lib/crm-support/warranties'
import { daysBetween, expiryFromMonths, fillReminder, isIsoDate } from '@/lib/crm-support/warranty-dates'
import { sendCrmText } from '@/lib/crm-support/messaging'
import { checkSerialForRegistration, claimSerial, recordScan } from '@/lib/field-team/serials'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  // A login of the page's own account: somebody who registers the shop's sales one after another.
  const auth = getTokenFromRequest(req) ? await getAuthUser(req) : null
  const user = auth?.ok ? auth.payload : null
  const known = user ? await loadRegistrationPage(String(req.query.slug || '')) : null
  const staff = !!user && known?.user_id === user.userId && memberCan(user, 'field_team', 'POST')
  if (!(await (staff ? hitRateLimit(`warranty-register:staff:${user!.actualUserId || user!.userId}`, 300, 3600) : hitRateLimit(`warranty-register:${getClientIp(req)}`, 10, 3600)))) {
    res.setHeader('Retry-After', '3600')
    return res.status(429).json({ error: 'Too many registrations from this connection. Try again later.', code: 'rate_limited' })
  }
  const page = known || await loadRegistrationPage(String(req.query.slug || ''))
  if (!page) return res.status(404).json({ error: 'This registration page is not available.', code: 'not_found' })

  const body = (req.body || {}) as Record<string, unknown>
  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 120) : ''
  const phone = normalizePhone(body.phone)
  const serial = typeof body.serial_number === 'string' ? body.serial_number.trim().slice(0, 120) : ''
  const today = await accountToday(page.user_id)
  if (!name) return res.status(400).json({ error: 'Enter your name', field: 'name' })
  if (!phone) return res.status(400).json({ error: 'Enter your WhatsApp number with the country code', field: 'phone' })
  if (page.ask_serial && !serial) return res.status(400).json({ error: 'Enter the serial number', field: 'serial_number' })
  if (body.consent !== true) return res.status(400).json({ error: 'Please accept to be contacted on WhatsApp', field: 'consent' })
  let purchase: string | null = null
  if (body.purchase_date) {
    if (!isIsoDate(body.purchase_date) || daysBetween(body.purchase_date, today) < -1 || daysBetween(body.purchase_date, today) > 3650) {
      return res.status(400).json({ error: 'Enter a valid purchase date', field: 'purchase_date' })
    }
    purchase = body.purchase_date
  }
  // Per page + number as well (one person cannot flood an account from many IPs).
  const ipThrottleOk = staff || await hitRateLimit(`warranty-register:${page.id}:${phone}`, 5, 3600)
  if (!ipThrottleOk) return res.status(429).json({ error: 'Too many attempts. Try again later.', code: 'rate_limited' })

  // Printed serial labels (field-team #118): unknown / void serials are refused before anything is stored.
  const serialCheck = await checkSerialForRegistration(page, serial)
  const serialError = async (code: string) => {
    await recordScan(page, { serial: serialCheck.serial, text: serial, outcome: code === 'serial_used' ? 'duplicate' : code === 'serial_void' ? 'void' : 'unknown', headers: req.headers, remote: req.socket?.remoteAddress })
    return res.status(400).json({ error: 'Invalid serial number', field: 'serial_number', code })
  }
  if (!serialCheck.ok && serialCheck.code !== 'serial_used') return serialError(serialCheck.code)

  try {
    const contact = await upsertContactForRegistration(page.user_id, phone, name, page.tag, { source: 'form', source_detail: { form: 'warranty' } })
    if (!contact) return res.status(503).json({ error: 'Registration is temporarily unavailable. Please contact the seller.', code: 'unavailable' })
    const db = supabaseAdmin()
    const starts = purchase || today
    const expires = expiryFromMonths(starts, page.warranty_months)
    if (serial) {
      const { data: dup } = await db.from('warranties').select('starts_on, expires_on').eq('user_id', page.user_id)
        .eq('contact_id', contact.id).eq('serial_number', serial).eq('product_name', page.product_name).limit(1)
      if (dup?.[0]) return res.status(200).json({ ok: true, already: true, product_name: page.product_name, starts_on: dup[0].starts_on, expires_on: dup[0].expires_on })
    }
    if (!serialCheck.ok) return serialError(serialCheck.code)
    const { data: created, error } = await db.from('warranties').insert({
      user_id: page.user_id, contact_id: contact.id, product_name: page.product_name, serial_number: serialCheck.serial?.serial || serial || null,
      purchase_date: purchase, starts_on: starts, expires_on: expires, source: 'qr', registration_page_id: page.id,
      instance_id: page.instance_id,
    }).select('id').single()
    if (error) throw error
    if (!(await claimSerial(serialCheck.serial, created.id))) {
      await db.from('warranties').delete().eq('id', created.id)
      return serialError('serial_used')
    }
    if (serialCheck.serial) await recordScan(page, { serial: serialCheck.serial, text: serial, outcome: 'registered', headers: req.headers, remote: req.socket?.remoteAddress })
    const { data: pg } = await db.from('warranty_registration_pages').select('registrations').eq('id', page.id).maybeSingle()
    await db.from('warranty_registration_pages').update({ registrations: ((pg as { registrations?: number } | null)?.registrations || 0) + 1 }).eq('id', page.id)

    if (page.welcome_message) {
      const { data: owner } = await db.from('users').select('language').eq('id', page.user_id).maybeSingle()
      const text = fillReminder(page.welcome_message, { name, product: page.product_name, date: messageDate(expires, owner?.language) })
      // Best-effort (never throws).
      await sendCrmText({ ownerId: page.user_id, to: phone, text, instanceId: page.instance_id, contactId: contact.id,
        messageKind: { kind: 'support_warranty_registered', params: reminderParams(owner?.language, name, page.product_name, expires, await businessName(page.user_id)) } })
    }
    return res.status(201).json({ ok: true, product_name: page.product_name, starts_on: starts, expires_on: expires })
  } catch (e) {
    console.error('[warranty-register] failed:', e instanceof Error ? e.message : e)
    return res.status(500).json({ error: 'Something went wrong. Please try again.' })
  }
}
