import type { NextApiRequest, NextApiResponse } from 'next'
import { chDbError, requireChannels } from '@/lib/channels/plan'
import {
  EMAIL_PROVIDERS, SECRET_PATHS, isEmail, openConfig, redactConfig, sealConfig, validateProviderConfig, type EmailProviderConfig,
} from '@/lib/channels/email-transport'
import {
  footerText, LANGS, loadSettings, newWebhookToken, providerOf, readyToSend, sealSigningKey,
  sendOne, settingsAad, webhookUrl, type Lang,
} from '@/lib/email-marketing/server'
import { escapeHtml } from '@/lib/email-marketing/blocks'
import { hexColor } from '@/lib/hex-color'

/**
 * GET → { settings (secrets redacted), webhooks: {sendgrid, mailgun, ses}, ready }
 * PUT (only what is sent changes; another provider clears the signing key of the old one)
 *     { provider_config?, company_name?, physical_address?, brand_color?, default_language?, webhook_signing_key? }
 * POST { action: 'test', email } → sends a short test email with the saved provider
 * POST { action: 'rotate_webhook' } → new webhook URL token
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!['GET', 'PUT', 'POST'].includes(String(req.method))) return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireChannels(req, res, { area: 'email_marketing', feature: 'allow_email_marketing' })
  if (!ctx) return
  const { db, ownerId } = ctx
  try {
    let row = await loadSettings(db, ownerId)
    const view = () => ({
      settings: row ? {
        provider_config: row.provider_config ? redactConfig(row.provider_config) : null,
        company_name: row.company_name, physical_address: row.physical_address, brand_color: row.brand_color,
        default_language: row.default_language, webhook_signing_key_set: !!row.webhook_signing_key,
        last_test_at: row.last_test_at, last_test_ok: row.last_test_ok,
      } : null,
      webhooks: row ? { sendgrid: webhookUrl(row.webhook_token, 'sendgrid'), mailgun: webhookUrl(row.webhook_token, 'mailgun'), ses: webhookUrl(row.webhook_token, 'ses') } : null,
      ready: readyToSend(row),
      providers: EMAIL_PROVIDERS,
    })

    if (req.method === 'GET') return res.status(200).json(view())

    const b = (req.body || {}) as Record<string, unknown>
    if (req.method === 'PUT') {
      const patch: Record<string, unknown> = { user_id: ownerId, updated_at: new Date().toISOString() }
      if (b.provider_config !== undefined) {
        if (b.provider_config === null) patch.provider_config = null
        else {
          const raw = b.provider_config as EmailProviderConfig
          const c: EmailProviderConfig = {
            provider: raw?.provider, from_email: String(raw?.from_email || '').trim(), from_name: raw?.from_name ? String(raw.from_name).slice(0, 120) : null,
            reply_to: raw?.reply_to ? String(raw.reply_to).trim() : null,
            ...(raw?.provider === 'smtp' ? { smtp: { host: String(raw.smtp?.host || '').trim(), port: Number(raw.smtp?.port) || 587, secure: raw.smtp?.secure === true, user: String(raw.smtp?.user || ''), pass: String(raw.smtp?.pass || '') } } : {}),
            ...(raw?.provider === 'sendgrid' ? { sendgrid: { api_key: String(raw.sendgrid?.api_key || '').trim() } } : {}),
            ...(raw?.provider === 'mailgun' ? { mailgun: { api_key: String(raw.mailgun?.api_key || '').trim(), domain: String(raw.mailgun?.domain || '').trim(), region: raw.mailgun?.region === 'eu' ? 'eu' as const : 'us' as const } } : {}),
            ...(raw?.provider === 'ses' ? { ses: { access_key_id: String(raw.ses?.access_key_id || '').trim(), secret_access_key: String(raw.ses?.secret_access_key || '').trim(), region: String(raw.ses?.region || '').trim() } } : {}),
          }
          const prev = row?.provider_config?.provider === c.provider ? row.provider_config : null
          // A secret left as "••••••••" (or empty) keeps the stored one: validate with it filled in.
          const prevOpen = prev ? openConfig(prev, settingsAad(ownerId)) as unknown as Record<string, Record<string, unknown>> : null
          const check = JSON.parse(JSON.stringify(c)) as Record<string, Record<string, unknown>>
          for (const path of SECRET_PATHS) {
            const [k, f] = path.split('.')
            if (check[k] && (check[k][f] === '••••••••' || !check[k][f])) check[k][f] = prevOpen?.[k]?.[f] ?? ''
          }
          const bad = validateProviderConfig(check as unknown as EmailProviderConfig)
          if (bad) return res.status(400).json({ error: `Invalid ${bad}`, code: 'invalid_config', field: bad })
          const sealed = sealConfig(c, settingsAad(ownerId), prev)
          patch.provider_config = sealed
          // Each provider signs with its own key: the old one would refuse every event of the new provider.
          if (row?.provider_config?.provider && row.provider_config.provider !== c.provider) patch.webhook_signing_key = null
        }
      }
      if (typeof b.company_name === 'string') patch.company_name = b.company_name.trim().slice(0, 120) || null
      if (typeof b.physical_address === 'string') patch.physical_address = b.physical_address.trim().slice(0, 400) || null
      if (typeof b.brand_color === 'string') {
        const color = hexColor(b.brand_color)
        if (!color) return res.status(400).json({ error: 'Invalid brand_color', code: 'invalid_config', field: 'brand_color' })
        patch.brand_color = color
      }
      if (typeof b.default_language === 'string' && LANGS.includes(b.default_language as Lang)) patch.default_language = b.default_language
      if (typeof b.webhook_signing_key === 'string') patch.webhook_signing_key = b.webhook_signing_key.trim() ? sealSigningKey(ownerId, b.webhook_signing_key.trim().slice(0, 2000)) : null
      if (!row) patch.webhook_token = newWebhookToken()
      const { data, error } = await db.from('email_mkt_settings').upsert(patch, { onConflict: 'user_id' }).select('*').single()
      if (error) throw error
      row = data as typeof row
      return res.status(200).json(view())
    }

    // POST
    if (b.action === 'rotate_webhook') {
      if (!row) return res.status(409).json({ error: 'Save the settings first', code: 'not_configured' })
      const { data, error } = await db.from('email_mkt_settings').update({ webhook_token: newWebhookToken(), updated_at: new Date().toISOString() }).eq('user_id', ownerId).select('*').single()
      if (error) throw error
      row = data as typeof row
      return res.status(200).json(view())
    }
    if (b.action === 'test') {
      const email = typeof b.email === 'string' ? b.email.trim() : ''
      if (!isEmail(email)) return res.status(400).json({ error: 'A valid email address is required', code: 'invalid_email' })
      const provider = providerOf(row)
      if (!row || !provider) return res.status(409).json({ error: 'Save your provider first', code: 'not_configured' })
      const f = footerText(row.default_language, row.company_name || '')
      const company = row.company_name || 'WABEK'
      const r = await sendOne(provider, {
        to: email, subject: `✔ ${company}: email sending works`,
        text: `This is a test email from ${company}, sent with your own email provider (${provider.provider}).\n\n${f.reason}`,
        html: `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6"><p>This is a test email from <strong>${escapeHtml(company)}</strong>, sent with your own email provider (${provider.provider}).</p><p style="color:#6B7680;font-size:12px">${escapeHtml(f.reason)}</p></div>`,
      })
      await db.from('email_mkt_settings').update({ last_test_at: new Date().toISOString(), last_test_ok: r.ok }).eq('user_id', ownerId)
      if (!r.ok) return res.status(502).json({ error: r.error, code: 'send_failed' })
      return res.status(200).json({ ok: true })
    }
    return res.status(400).json({ error: 'Unknown action', code: 'invalid_action' })
  } catch (e) { return chDbError(res, e, 'settings') }
}
