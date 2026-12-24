import crypto from 'crypto'
import { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { isMissingDbObject, warnMissingOnce } from '@/lib/db-compat'
import { getClientIp, hitRateLimit } from '@/lib/middleware'
import { readStatusStopToken } from '@/lib/status-notify'
import { appBaseUrl, emailLayout, emailParagraph, normalizeEmailLang, resolveEmailBrand, sendEmail } from '@/lib/email'
import { getSetting } from '@/lib/settings'
import { escapeHtml } from '@/lib/security'
import { translate } from '@/lib/i18n-local'
import messages from '@/locales/public/status'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
/** Subscribe attempts per IP per hour (each email attempt may send a confirmation). */
const MAX_PER_IP_PER_HOUR = 5
/** A pending address is sent at most one confirmation per this window. */
const RESEND_COOLDOWN_MS = 10 * 60 * 1000
/** Confirmation links stop working after this long. */
const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000

type ErrorCode = 'missing_fields' | 'invalid_type' | 'too_long' | 'invalid_email' | 'rate_limited' | 'subscribe_failed' | 'invalid_link'

const fail = (res: NextApiResponse, status: number, code: ErrorCode, error: string) => res.status(status).json({ error, code })
const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex')

async function sendConfirmation(to: string, token: string, rawLang: unknown) {
  const lang = normalizeEmailLang(rawLang)
  const brand = resolveEmailBrand(await getSetting('brand_settings', null) as Record<string, unknown> | null)
  const tr = (k: keyof typeof messages.en) => translate(messages, lang, k, { name: brand.name })
  const url = `${appBaseUrl()}/api/status/subscribe?token=${encodeURIComponent(token)}`
  const subject = tr('confirm_subject')
  const html = emailLayout({
    lang,
    brand,
    title: subject,
    preheader: tr('confirm_body'),
    heading: tr('confirm_heading'),
    bodyHtml: emailParagraph(escapeHtml(tr('confirm_body')), lang) + emailParagraph(escapeHtml(tr('confirm_ignore')), lang),
    button: { label: tr('confirm_button'), url },
  })
  const text = `${tr('confirm_heading')}\n\n${tr('confirm_body')}\n${url}\n\n${tr('confirm_ignore')}`
  return sendEmail({ to, subject, html, text })
}

/** GET ?token= — the confirmation link from the email. */
async function confirm(req: NextApiRequest, res: NextApiResponse) {
  const token = typeof req.query.token === 'string' ? req.query.token : ''
  const back = (state: 'confirmed' | 'invalid') => res.redirect(303, `/status?subscription=${state}`)
  if (!/^[a-f0-9]{64}$/.test(token)) return back('invalid')
  const db = supabaseAdmin()
  const { data, error } = await db.from('status_subscribers')
    .select('id, confirm_sent_at, confirmed_at')
    .eq('confirm_token_hash', sha256(token))
    .maybeSingle()
  if (error || !data) return back('invalid')
  const sentAt = data.confirm_sent_at ? Date.parse(data.confirm_sent_at) : 0
  if (!data.confirmed_at && (!sentAt || Date.now() - sentAt > TOKEN_TTL_MS)) return back('invalid')
  const { error: upErr } = await db.from('status_subscribers')
    .update({ confirmed_at: data.confirmed_at || new Date().toISOString(), confirm_token_hash: null })
    .eq('id', data.id)
  if (upErr) {
    console.error('[status/subscribe] confirm error:', upErr.message)
    return back('invalid')
  }
  return back('confirmed')
}

/** ?unsubscribe= — from the page the link opens, or in one step by the mail program itself (List-Unsubscribe-Post). */
async function stop(req: NextApiRequest, res: NextApiResponse, token: unknown) {
  // Opening a link never stops anything: mail scanners open every link.
  if (req.method === 'GET') return res.redirect(303, `/status?unsubscribe=${encodeURIComponent(String(token))}`)
  const id = readStatusStopToken(token)
  if (!id) return fail(res, 400, 'invalid_link', 'Invalid link')
  const { error } = await supabaseAdmin().from('status_subscribers').delete().eq('id', id)
  if (error) {
    console.error('[status/subscribe] stop error:', error.message)
    return fail(res, 500, 'subscribe_failed', 'Failed to unsubscribe')
  }
  return res.status(200).json({ success: true, stopped: true })
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).end()
  if (req.query.unsubscribe) return stop(req, res, req.query.unsubscribe)
  if (req.method === 'GET') return confirm(req, res)

  const { type, value, lang } = req.body || {}
  if (!type || !value || typeof value !== 'string') return fail(res, 400, 'missing_fields', 'type and value required')
  if (type !== 'email') return fail(res, 400, 'invalid_type', 'type must be email')
  const clean = value.toLowerCase().trim()
  if (clean.length > 254) return fail(res, 400, 'too_long', 'value too long')
  if (!EMAIL_RE.test(clean)) return fail(res, 400, 'invalid_email', 'Invalid email')

  const ip = getClientIp(req).trim().slice(0, 64)
  if (!(await hitRateLimit(`status-subscribe:${ip}`, MAX_PER_IP_PER_HOUR, 3600))) {
    res.setHeader('Retry-After', '3600')
    return fail(res, 429, 'rate_limited', 'Too many requests. Please try again later.')
  }

  const db = supabaseAdmin()

  // Email: double opt-in. The row stays unconfirmed until the emailed link is opened.
  const existing = await db.from('status_subscribers')
    .select('id, confirmed_at, confirm_sent_at')
    .eq('value', clean)
    .maybeSingle()
  if (existing.error && isMissingDbObject(existing.error)) {
    // Migration 049 not applied yet: previous behaviour (no confirmation step).
    warnMissingOnce('status_subscribers.confirmed_at (049)', existing.error)
    const { error } = await db.from('status_subscribers').upsert({ type, value: clean }, { onConflict: 'value' })
    if (error) {
      console.error('[status/subscribe] error:', error.message)
      return fail(res, 500, 'subscribe_failed', 'Failed to subscribe')
    }
    return res.status(200).json({ success: true, pending: false })
  }
  if (existing.error) {
    console.error('[status/subscribe] lookup error:', existing.error.message)
    return fail(res, 500, 'subscribe_failed', 'Failed to subscribe')
  }

  // Same answer whether or not the address is already subscribed (no enumeration).
  const row = existing.data
  if (row?.confirmed_at) return res.status(200).json({ success: true, pending: true })
  const lastSent = row?.confirm_sent_at ? Date.parse(row.confirm_sent_at) : 0
  if (lastSent && Date.now() - lastSent < RESEND_COOLDOWN_MS) return res.status(200).json({ success: true, pending: true })

  const token = crypto.randomBytes(32).toString('hex')
  const fields = {
    type,
    value: clean,
    country_code: null,
    confirmed_at: null,
    confirm_token_hash: sha256(token),
    confirm_sent_at: new Date().toISOString(),
    language: normalizeEmailLang(lang),
  }
  const { error } = row
    ? await db.from('status_subscribers').update(fields).eq('id', row.id)
    : await db.from('status_subscribers').insert(fields)
  if (error) {
    console.error('[status/subscribe] save error:', error.message)
    return fail(res, 500, 'subscribe_failed', 'Failed to subscribe')
  }
  try {
    const sent = await sendConfirmation(clean, token, lang)
    if (!sent) console.error('[status/subscribe] confirmation email not sent')
  } catch (e) {
    console.error('[status/subscribe] confirmation email failed:', e instanceof Error ? e.message : e)
  }
  return res.status(200).json({ success: true, pending: true })
}
