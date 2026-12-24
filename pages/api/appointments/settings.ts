import type { NextApiRequest, NextApiResponse } from 'next'
import { isCurrencyCode } from '@/lib/currencies'
import { HEX_COLOR_RE, SLUG_RE, splitKeywords, validTz } from '@/lib/appointments/core'
import {
  paymentsConfigured, STRIPE_SECRET_RE, STRIPE_WEBHOOK_RE, encryptSettingSecret, newWebhookToken, stripeWebhookUrl, testStripeKey,
} from '@/lib/appointments/payments'
import { check, ensureSettings, publicSettings, requireScheduling, sendError, str } from '@/lib/appointments/server'

const LANGS = ['en', 'ar', 'fr', 'tr']
const int = (v: unknown, min: number, max: number): number | null => {
  const n = typeof v === 'number' ? v : parseInt(String(v ?? ''), 10)
  return Number.isInteger(n) && n >= min && n <= max ? n : null
}

/**
 * GET  /api/appointments/settings[?tz=]      booking settings (created on first use, with the browser's zone when the account has none)
 * PUT  /api/appointments/settings            update fields
 * POST /api/appointments/settings            { action: 'stripe_keys', secret_key, webhook_secret? } | { action: 'stripe_remove' }
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireScheduling(req, res, 'appointments')
  if (!ctx) return
  const { db, userId } = ctx
  try {
    const current = await ensureSettings(db, userId, req.query.tz)
    if (req.method === 'GET') {
      return res.status(200).json({ settings: { ...publicSettings(current), payments_ready: await paymentsConfigured(db, userId, current) }, stripe_webhook_url: current.stripe_webhook_token ? stripeWebhookUrl(current.stripe_webhook_token) : null })
    }

    if (req.method === 'PUT') {
      const b = (req.body || {}) as Record<string, unknown>
      const patch: Record<string, unknown> = {}
      const errors: string[] = []
      const bool = (k: string) => { if (typeof b[k] === 'boolean') patch[k] = b[k] }
      const text = (k: string, max: number) => { if (k in b) patch[k] = str(b[k], max) || null }
      const intField = (k: string, min: number, max: number) => {
        if (!(k in b)) return
        const n = int(b[k], min, max)
        if (n === null) errors.push(k); else patch[k] = n
      }
      ;['booking_enabled', 'wa_booking_enabled', 'reminder_ask_confirm', 'allow_customer_cancel', 'deposit_required', 'no_show_protection', 'waitlist_enabled'].forEach(bool)
      text('business_name', 120); text('intro', 1000); text('address', 300); text('wa_template_name', 512)
      if ('logo_url' in b) {
        const u = str(b.logo_url, 1000)
        if (u && !/^https:\/\/[^\s]+$/i.test(u)) errors.push('logo_url'); else patch.logo_url = u || null
      }
      if ('brand_color' in b) { if (HEX_COLOR_RE.test(String(b.brand_color))) patch.brand_color = b.brand_color; else errors.push('brand_color') }
      if ('timezone' in b) { if (validTz(b.timezone)) patch.timezone = b.timezone; else errors.push('timezone') }
      if ('currency' in b) { const c = String(b.currency || '').toUpperCase(); if (isCurrencyCode(c) || c === current.currency) patch.currency = c; else errors.push('currency') }
      if ('slug' in b) {
        const slug = String(b.slug || '').toLowerCase().trim()
        if (!SLUG_RE.test(slug)) errors.push('slug')
        else {
          const { data: taken } = await db.from('appointment_settings').select('user_id').eq('slug', slug).neq('user_id', userId).maybeSingle()
          if (taken) return res.status(409).json({ error: 'This link is already taken', code: 'slug_taken' })
          patch.slug = slug
        }
      }
      intField('slot_interval_min', 5, 240); intField('min_notice_min', 0, 30 * 24 * 60); intField('max_advance_days', 1, 365)
      intField('cancel_notice_min', 0, 30 * 24 * 60); intField('hold_minutes', 30, 1440); intField('no_show_threshold', 1, 100)
      intField('waitlist_offer_minutes', 5, 1440)
      if ('deposit_type' in b) { if (b.deposit_type === 'fixed' || b.deposit_type === 'percent') patch.deposit_type = b.deposit_type; else errors.push('deposit_type') }
      if ('deposit_value' in b) { const v = Number(b.deposit_value); if (Number.isFinite(v) && v >= 0 && v <= 1_000_000) patch.deposit_value = Math.round(v * 100) / 100; else errors.push('deposit_value') }
      if ('no_show_action' in b) { if (b.no_show_action === 'confirm' || b.no_show_action === 'deposit') patch.no_show_action = b.no_show_action; else errors.push('no_show_action') }
      if ('message_language' in b) { if (b.message_language === null || b.message_language === '' ) patch.message_language = null; else if (LANGS.includes(String(b.message_language))) patch.message_language = b.message_language; else errors.push('message_language') }
      if ('wa_template_lang' in b) { const l = str(b.wa_template_lang, 15) || 'en'; if (/^[a-z]{2,3}(_[A-Za-z]{2,4})?$/.test(l)) patch.wa_template_lang = l; else errors.push('wa_template_lang') }
      if ('reminder_offsets_min' in b) {
        const list = Array.isArray(b.reminder_offsets_min) ? b.reminder_offsets_min.map(v => int(v, 5, 7 * 24 * 60)) : null
        if (!list || list.some(v => v === null) || list.length > 4) errors.push('reminder_offsets_min')
        else patch.reminder_offsets_min = Array.from(new Set(list as number[])).sort((x, y) => y - x)
      }
      if ('wa_keywords' in b) {
        const list = Array.isArray(b.wa_keywords) || typeof b.wa_keywords === 'string' ? splitKeywords(b.wa_keywords) : null
        if (!list || list.length > 20 || list.some(w => w.length > 40)) errors.push('wa_keywords'); else patch.wa_keywords = list
      }
      if ('instance_id' in b) {
        if (!b.instance_id) patch.instance_id = null
        else {
          const { data: inst } = await db.from('whatsapp_instances').select('id').eq('id', String(b.instance_id)).eq('user_id', userId).maybeSingle()
          if (!inst) errors.push('instance_id'); else patch.instance_id = b.instance_id
        }
      }
      if (patch.deposit_required === true && !ctx.access.deposits) return res.status(403).json({ error: 'Your plan does not include booking deposits', code: 'plan_feature', feature: 'allow_booking_deposits', upgrade_required: true })
      if (errors.length) return res.status(400).json({ error: `Invalid value: ${errors.join(', ')}`, code: 'invalid_fields', fields: errors })
      patch.updated_at = new Date().toISOString()
      const row = check(await db.from('appointment_settings').update(patch).eq('user_id', userId).select('*').single())
      return res.status(200).json({ settings: { ...publicSettings({ ...current, ...(row as object) }), payments_ready: await paymentsConfigured(db, userId, current) } })
    }

    if (req.method === 'POST') {
      const b = (req.body || {}) as Record<string, unknown>
      if (b.action === 'stripe_remove') {
        check(await db.from('appointment_settings').update({ stripe_secret_key: null, stripe_webhook_secret: null, stripe_key_last4: null, deposit_required: false }).eq('user_id', userId).select('user_id'))
        const left = await ensureSettings(db, userId)
        return res.status(200).json({ settings: { ...publicSettings(left), payments_ready: await paymentsConfigured(db, userId, left) } })
      }
      if (b.action === 'stripe_keys') {
        if (!ctx.access.deposits) return res.status(403).json({ error: 'Your plan does not include booking deposits', code: 'plan_feature', feature: 'allow_booking_deposits', upgrade_required: true })
        const secret = str(b.secret_key, 300)
        const whsec = str(b.webhook_secret, 300)
        const patch: Record<string, unknown> = {}
        if (secret) {
          if (!STRIPE_SECRET_RE.test(secret)) return res.status(400).json({ error: 'This is not a Stripe secret key (sk_… or rk_…)', code: 'invalid_key' })
          const t = await testStripeKey(secret)
          if (!t.ok) return res.status(400).json({ error: t.error === 'invalid_key' ? 'Stripe rejected this key' : 'Stripe could not be reached', code: t.error })
          patch.stripe_secret_key = encryptSettingSecret(userId, 'stripe_secret_key', secret)
          patch.stripe_key_last4 = secret.slice(-4)
        }
        if (whsec) {
          if (!STRIPE_WEBHOOK_RE.test(whsec)) return res.status(400).json({ error: 'This is not a Stripe webhook signing secret (whsec_…)', code: 'invalid_webhook_secret' })
          patch.stripe_webhook_secret = encryptSettingSecret(userId, 'stripe_webhook_secret', whsec)
        }
        if (!current.stripe_webhook_token) patch.stripe_webhook_token = newWebhookToken()
        if (!Object.keys(patch).length) return res.status(400).json({ error: 'Nothing to save' })
        const row = check(await db.from('appointment_settings').update(patch).eq('user_id', userId).select('*').single()) as typeof current
        return res.status(200).json({ settings: { ...publicSettings({ ...current, ...row }), payments_ready: await paymentsConfigured(db, userId, { ...current, ...row }) }, stripe_webhook_url: row.stripe_webhook_token ? stripeWebhookUrl(row.stripe_webhook_token) : null })
      }
      return res.status(400).json({ error: 'Unknown action' })
    }
    return res.status(405).json({ error: 'Method not allowed' })
  } catch (e) {
    return sendError(res, e)
  }
}
