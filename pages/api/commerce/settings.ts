// GET/PUT /api/commerce/settings — store, VAT, currency + exchange rates,
// status messages, manual payment methods, reminders, WooCommerce keys.
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { encryptSecret } from '@/lib/secret-box'
import { assertPublicUrl } from '@/lib/security'
import { requireCommerce, isManager } from '@/lib/commerce/access'
import { getCommerceSettings, publicSettings } from '@/lib/commerce/settings'
import { wooSecretAad } from '@/lib/commerce/sync'
import { isCurrency, LANGS, MANUAL_METHODS, NOTIFY_STATUSES } from '@/lib/commerce/constants'
import { readLatLng } from '@/lib/commerce/geo'
import { rebaseRates } from '@/lib/commerce/money'
import { allow, body, sendError } from '@/lib/commerce/api'

// Message kinds whose Meta template (outside the 24-hour window) can be chosen.
const TEMPLATE_KINDS = [...NOTIFY_STATUSES, 'payment_link', 'installment_due', 'installment_overdue', 'subscription_reminder'] as const
const TEMPLATE_RE = /^[a-z0-9_]{1,512}$/

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allow(req, res, ['GET', 'PUT'])) return
  const c = await requireCommerce(req, res)
  if (!c) return
  const db = supabaseAdmin()
  try {
    if (req.method === 'GET') {
      const s = await getCommerceSettings(c.ownerId, db)
      return res.status(200).json({ settings: publicSettings(s), template_kinds: TEMPLATE_KINDS })
    }
    if (!isManager(c.user)) return res.status(403).json({ error: 'Only the account owner or a team admin can change commerce settings', code: 'member_forbidden' })
    const b = body(req)
    const v: Record<string, unknown> = {}
    const bad = (field: string, error: string) => res.status(400).json({ error, field, code: 'invalid' })

    if (b.store_name !== undefined) v.store_name = String(b.store_name || '').trim().slice(0, 120) || null
    if (b.base_currency !== undefined) { if (!isCurrency(b.base_currency)) return bad('base_currency', 'Unsupported currency'); v.base_currency = b.base_currency }
    if (b.vat_rate !== undefined) { const n = Number(b.vat_rate); if (!(n >= 0 && n <= 100)) return bad('vat_rate', 'VAT must be between 0 and 100'); v.vat_rate = n }
    if (b.prices_include_vat !== undefined) v.prices_include_vat = b.prices_include_vat !== false
    if (b.vat_number !== undefined) v.vat_number = String(b.vat_number || '').trim().slice(0, 40) || null
    if (b.default_language !== undefined) { if (!(LANGS as readonly string[]).includes(b.default_language)) return bad('default_language', 'Unsupported language'); v.default_language = b.default_language }
    if (b.store_address !== undefined) v.store_address = String(b.store_address || '').trim().slice(0, 300) || null
    if (b.store_lat !== undefined || b.store_lng !== undefined) {
      const at = readLatLng(b.store_lat, b.store_lng)
      if (at.wrong) return bad(`store_${at.wrong}`, 'Enter both the latitude and the longitude')
      v.store_lat = at.lat; v.store_lng = at.lng
    }
    if (b.low_stock_threshold !== undefined) { const n = Math.floor(Number(b.low_stock_threshold)); if (!(n >= 0 && n <= 100000)) return bad('low_stock_threshold', 'Invalid threshold'); v.low_stock_threshold = n }
    if (b.discount_approval_pct !== undefined) {
      const n = Number(b.discount_approval_pct)
      if (!(n >= 0 && n <= 100)) return bad('discount_approval_pct', 'Must be between 0 and 100')
      // After a downgrade the stored value may stay or go down.
      if (n > 0 && !c.access.priceLists && n > (await getCommerceSettings(c.ownerId, db)).discount_approval_pct) return res.status(403).json({ error: 'Discount approval is included in the Business plan', code: 'plan_feature', feature: 'allow_price_lists' })
      v.discount_approval_pct = n
    }
    if (b.installment_reminder_days !== undefined) { const n = Math.floor(Number(b.installment_reminder_days)); if (!(n >= 0 && n <= 30)) return bad('installment_reminder_days', 'Between 0 and 30 days'); v.installment_reminder_days = n }
    if (b.overdue_reminder_every_days !== undefined) { const n = Math.floor(Number(b.overdue_reminder_every_days)); if (!(n >= 1 && n <= 30)) return bad('overdue_reminder_every_days', 'Between 1 and 30 days'); v.overdue_reminder_every_days = n }
    if (b.meta_catalog_id !== undefined) { const id = String(b.meta_catalog_id || '').trim(); if (id && !/^\d{1,30}$/.test(id)) return bad('meta_catalog_id', 'Catalog id is a number'); v.meta_catalog_id = id || null }

    if (b.fx_rates !== undefined) {
      if (!b.fx_rates || typeof b.fx_rates !== 'object') return bad('fx_rates', 'Invalid rates')
      const rates: Record<string, number> = {}
      for (const [k, val] of Object.entries(b.fx_rates as Record<string, unknown>)) {
        if (val === null || val === '') continue
        const n = Number(val)
        if (!isCurrency(k) || !(n > 0 && n < 1e9)) return bad('fx_rates', `Invalid rate for ${k}`)
        rates[k] = n
      }
      v.fx_rates = rates
      v.fx_updated_at = new Date().toISOString()
    }
    // Rates mean "units per 1 base": with another base the stored ones are converted, or dropped when that is not possible.
    let fx: 'converted' | 'cleared' | undefined
    if (v.base_currency !== undefined && v.fx_rates === undefined) {
      const old = await getCommerceSettings(c.ownerId, db)
      if (old.base_currency !== v.base_currency && Object.keys(old.fx_rates).length) {
        const rates = rebaseRates(old.fx_rates, old.base_currency, String(v.base_currency))
        fx = rates ? 'converted' : 'cleared'
        v.fx_rates = rates || {}
        if (!rates) v.fx_updated_at = null
      }
    }

    if (b.status_notifications !== undefined) {
      const src = b.status_notifications && typeof b.status_notifications === 'object' ? b.status_notifications as Record<string, any> : {}
      const out: Record<string, unknown> = {}
      for (const kind of TEMPLATE_KINDS) {
        const x = src[kind]
        if (!x || typeof x !== 'object') continue
        const text: Record<string, string> = {}
        for (const l of LANGS) if (typeof x.text?.[l] === 'string' && x.text[l].trim()) text[l] = x.text[l].trim().slice(0, 1000)
        const tpl = String(x.meta_template || '').trim()
        if (tpl && !TEMPLATE_RE.test(tpl)) return bad('status_notifications', `Invalid template name for ${kind}`)
        out[kind] = { enabled: x.enabled !== false, meta_template: tpl || null, text }
      }
      v.status_notifications = out
    }

    if (b.manual_methods !== undefined) {
      const src = b.manual_methods && typeof b.manual_methods === 'object' ? b.manual_methods as Record<string, any> : {}
      const out: Record<string, unknown> = {}
      for (const m of MANUAL_METHODS) {
        const x = src[m]
        if (!x || typeof x !== 'object') continue
        out[m] = { enabled: x.enabled === true, instructions: String(x.instructions || '').trim().slice(0, 600) }
      }
      v.manual_methods = out
    }

    if (b.woo_store_url !== undefined) {
      const url = String(b.woo_store_url || '').trim()
      if (url) { try { await assertPublicUrl(url, { httpsOnly: true }) } catch { return bad('woo_store_url', 'Enter the store’s public https:// address') } }
      v.woo_store_url = url ? url.replace(/\/+$/, '') : null
    }
    if (b.woo_consumer_key !== undefined) { const k = String(b.woo_consumer_key || '').trim(); if (k && !/^ck_[A-Za-z0-9]{20,80}$/.test(k)) return bad('woo_consumer_key', 'The consumer key starts with ck_'); v.woo_consumer_key = k || null }
    if (b.woo_consumer_secret !== undefined && b.woo_consumer_secret !== '') {
      const sec = String(b.woo_consumer_secret || '').trim()
      if (sec && !/^cs_[A-Za-z0-9]{20,80}$/.test(sec)) return bad('woo_consumer_secret', 'The consumer secret starts with cs_')
      v.woo_consumer_secret = sec ? encryptSecret(sec, wooSecretAad(c.ownerId)) : null
    }

    const { error } = await db.from('commerce_settings').upsert({ user_id: c.ownerId, ...v, updated_at: new Date().toISOString() }, { onConflict: 'user_id' })
    if (error) throw error
    const s = await getCommerceSettings(c.ownerId, db)
    return res.status(200).json({ settings: publicSettings(s), template_kinds: TEMPLATE_KINDS, ...(fx ? { fx } : {}) })
  } catch (e) { return sendError(res, e, 'settings') }
}
