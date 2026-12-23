import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { checkLinkDestination } from '@/lib/link-safety'
import {
  actorOf, audit, dbError, invalidSetting, loadSettings, qwPlan, requireQwAccess, sanitizeAds, sanitizeCod, sanitizeReceipts, saveSettings, sealSecret,
} from '@/lib/crm-qw/server'

// GET  /api/crm/settings?section=cod|receipts|ads → settings + plan
// PUT  /api/crm/settings { section, settings, woo?, meta? }
// Secrets (WooCommerce consumer secret, Meta ads token) are write-only.
const GROUP = { cod: 'orders', receipts: 'orders', ads: 'ads' } as const
type Section = keyof typeof GROUP

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const section = String(req.query.section || req.body?.section || '') as Section
  if (!(section in GROUP)) return res.status(400).json({ error: 'Unknown section' })
  if (req.method !== 'GET' && req.method !== 'PUT') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireQwAccess(req, res, GROUP[section])
  if (!user) return
  const db = supabaseAdmin()
  try {
    if (req.method === 'PUT') {
      const current = await loadSettings(db, user.userId)
      const body = (req.body || {}) as Record<string, unknown>
      const patch: Record<string, unknown> = {}
      const field = invalidSetting(section, body.settings)
      if (field) return res.status(400).json({ error: `Check the value of ${field}`, code: `invalid_${field}`, field })
      if (section === 'cod') {
        patch.cod = sanitizeCod(body.settings, current.cod)
        const woo = (body.woo || null) as Record<string, unknown> | null
        if (woo) {
          const url = String(woo.store_url || '').trim()
          if (url) {
            const checked = checkLinkDestination(url)
            if ('reason' in checked || !checked.url.startsWith('https://')) return res.status(400).json({ error: 'The store address must be a public https:// address', code: 'woo_url_invalid' })
            patch.woo_store_url = checked.url.replace(/\/+$/, '')
          } else patch.woo_store_url = null
          if (typeof woo.consumer_key === 'string') {
            const key = woo.consumer_key.trim()
            if (key && !/^ck_[A-Za-z0-9]{10,80}$/.test(key)) return res.status(400).json({ error: 'Invalid consumer key', code: 'woo_key_invalid' })
            patch.woo_consumer_key = key || null
          }
          if (typeof woo.consumer_secret === 'string' && woo.consumer_secret.trim()) {
            const secret = woo.consumer_secret.trim()
            if (!/^cs_[A-Za-z0-9]{10,80}$/.test(secret)) return res.status(400).json({ error: 'Invalid consumer secret', code: 'woo_secret_invalid' })
            patch.woo_consumer_secret_enc = sealSecret(user.userId, 'woo_secret', secret)
          }
          if (woo.clear === true) { patch.woo_store_url = null; patch.woo_consumer_key = null; patch.woo_consumer_secret_enc = null }
        }
      } else if (section === 'receipts') {
        patch.receipts = sanitizeReceipts(body.settings, current.receipts)
      } else {
        patch.ads = sanitizeAds(body.settings, current.ads)
        const meta = (body.meta || null) as Record<string, unknown> | null
        if (meta) {
          if (typeof meta.ad_account_id === 'string') {
            const id = meta.ad_account_id.trim().replace(/^act_/, '')
            if (id && !/^\d{5,25}$/.test(id)) return res.status(400).json({ error: 'Invalid ad account id', code: 'meta_account_invalid' })
            patch.meta_ad_account_id = id || null
          }
          if (typeof meta.token === 'string' && meta.token.trim()) {
            const token = meta.token.trim()
            if (!/^[A-Za-z0-9_|.-]{20,600}$/.test(token)) return res.status(400).json({ error: 'Invalid access token', code: 'meta_token_invalid' })
            patch.meta_ads_token_enc = sealSecret(user.userId, 'meta_ads_token', token)
          }
          if (meta.clear === true) { patch.meta_ads_token_enc = null; patch.meta_ad_account_id = null }
        }
      }
      await saveSettings(db, user.userId, patch)
      await audit(db, { userId: user.userId, entity: 'settings', action: `${section}_updated`, ...actorOf(user) })
    }
    const s = await loadSettings(db, user.userId)
    const plan = await qwPlan(user.userId)
    const out = section === 'cod' ? { settings: s.cod, woo: s.woo } : section === 'receipts' ? { settings: s.receipts } : { settings: s.ads, meta: s.meta }
    return res.status(200).json({ ...out, plan })
  } catch (e) {
    return dbError(res, e, 'settings')
  }
}
