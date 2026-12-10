// GET/PUT/DELETE /api/commerce/payment-accounts — the account's OWN payment
// provider keys (owner or team admin). Secrets are write-only: GET returns
// masked values; PUT with an empty secret keeps the stored one.
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireCommerce, isManager } from '@/lib/commerce/access'
import { PROVIDERS, isPaymentProvider } from '@/lib/commerce/constants'
import { listAccounts, encryptAccountSecrets, decryptAccountSecrets, newWebhookToken, availableMethods } from '@/lib/commerce/payments'
import { verifyStripeKey } from '@/lib/commerce/payments/stripe'
import { allow, body, q, sendError } from '@/lib/commerce/api'

const SECRET_RE = /^[\x21-\x7E]{6,500}$/

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allow(req, res, ['GET', 'PUT', 'DELETE'])) return
  const c = await requireCommerce(req, res)
  if (!c) return
  const db = supabaseAdmin()
  try {
    if (req.method === 'GET') {
      const [accounts, methods] = await Promise.all([isManager(c.user) ? listAccounts(db, c.ownerId) : Promise.resolve([]), availableMethods(db, c.ownerId)])
      return res.status(200).json({ accounts, methods, providers: PROVIDERS })
    }
    if (!isManager(c.user)) return res.status(403).json({ error: 'Only the account owner or a team admin can manage payment keys', code: 'member_forbidden' })
    const provider = req.method === 'DELETE' ? q(req, 'provider') : String(body(req).provider || '')
    if (!isPaymentProvider(provider)) return res.status(400).json({ error: 'Unknown provider', code: 'invalid_provider' })
    const info = PROVIDERS[provider]

    if (req.method === 'DELETE') {
      const { error } = await db.from('commerce_payment_accounts').delete().eq('user_id', c.ownerId).eq('provider', provider)
      if (error) throw error
      return res.status(200).json({ ok: true })
    }

    const b = body(req)
    const { data: existing } = await db.from('commerce_payment_accounts').select('*').eq('user_id', c.ownerId).eq('provider', provider).maybeSingle()
    const secrets = existing ? decryptAccountSecrets(c.ownerId, provider, existing.secrets) : {}
    const incoming = (b.secrets && typeof b.secrets === 'object' ? b.secrets : {}) as Record<string, unknown>
    for (const f of info.secretFields) {
      const val = String(incoming[f] ?? '').trim()
      if (!val) continue
      if (!SECRET_RE.test(val)) return res.status(400).json({ error: `Invalid ${f}`, field: f, code: 'invalid' })
      secrets[f] = val
    }
    const missing = info.secretFields.filter(f => !secrets[f] && !(provider === 'paymob' && f === 'hmac_secret'))
    if (missing.length) return res.status(400).json({ error: `Missing ${missing.join(', ')}`, field: missing[0], code: 'missing_secret' })

    const cfgIn = (b.config && typeof b.config === 'object' ? b.config : {}) as Record<string, unknown>
    const config: Record<string, unknown> = { ...(existing?.config || {}) }
    for (const f of [...info.configFields, 'webhook_header_value']) {
      if (cfgIn[f] === undefined) continue
      config[f] = String(cfgIn[f] ?? '').trim().slice(0, 300)
    }
    if (provider === 'paymob' && config.region && !['egypt', 'ksa', 'uae', 'oman'].includes(String(config.region))) return res.status(400).json({ error: 'Invalid region', field: 'region', code: 'invalid' })

    let verifiedAt: string | null = existing?.verified_at || null
    if (provider === 'stripe' && incoming.secret_key) {
      if (!/^(sk|rk)_(live|test)_[A-Za-z0-9]{10,255}$/.test(secrets.secret_key)) return res.status(400).json({ error: 'Stripe secret keys start with sk_ or rk_', field: 'secret_key', code: 'invalid' })
      const check = await verifyStripeKey(secrets.secret_key)
      if (!check.ok) return res.status(400).json({ error: check.error, field: 'secret_key', code: 'key_rejected' })
      config.account_id = check.accountId
      config.account_name = check.name
      verifiedAt = new Date().toISOString()
    }

    const row = {
      user_id: c.ownerId, provider, is_active: b.is_active !== false, test_mode: b.test_mode === true,
      secrets: encryptAccountSecrets(c.ownerId, provider, secrets), config,
      webhook_token: existing?.webhook_token || newWebhookToken(), verified_at: verifiedAt, updated_at: new Date().toISOString(),
    }
    const { error } = await db.from('commerce_payment_accounts').upsert(row, { onConflict: 'user_id,provider' })
    if (error) throw error
    return res.status(200).json({ accounts: await listAccounts(db, c.ownerId) })
  } catch (e) { return sendError(res, e, 'payment accounts') }
}
