import { NextApiRequest, NextApiResponse } from 'next'
import { requireAdmin } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { logAction, getClientIp, hitRateLimit } from '@/lib/middleware'
import { sendEmail } from '@/lib/email'
import {
  EMAIL_TEMPLATES, EMAIL_TEMPLATE_KEYS, EMAIL_TEMPLATE_FIELDS, EMAIL_LANGS, EMAIL_VARS, GLOBAL_EMAIL_VARS,
  EMAIL_TEMPLATES_SETTING, EMAIL_FIELD_MAX,
  sanitizeOverrides, cleanTemplateField, invalidateEmailSettingsCache, loadEmailSettings, renderEmailSync, sampleEmailVars,
  type EmailLang, type EmailTemplateContent, type EmailTemplateOverrides,
} from '@/lib/email-templates'

/**
 * Admin → Email → Templates (pages/admin/email-templates.tsx).
 *
 *   GET                                            registry (defaults, variables) + stored overrides
 *   PUT  { key, lang, content | null }             save one language of one template (null = reset to default)
 *   POST { action: 'preview', key, lang, content } render unsaved content with sample data
 *   POST { action: 'test', key, lang, content, to } send that render to an address
 *
 * Overrides live in system_settings 'email_templates' (see lib/email-templates.ts).
 */
const EMAIL_RE = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/

function parseKeyLang(body: Record<string, unknown>): { key: string; lang: EmailLang } | null {
  const key = typeof body.key === 'string' ? body.key : ''
  const lang = typeof body.lang === 'string' ? body.lang : ''
  if (!EMAIL_TEMPLATES[key] || !(EMAIL_LANGS as readonly string[]).includes(lang)) return null
  return { key, lang: lang as EmailLang }
}

function parseContent(v: unknown): Partial<EmailTemplateContent> | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const out: Partial<EmailTemplateContent> = {}
  for (const f of EMAIL_TEMPLATE_FIELDS) {
    const s = cleanTemplateField(f, (v as Record<string, unknown>)[f])
    if (s !== undefined) out[f] = s
  }
  return out
}

async function loadStored(): Promise<{ value: EmailTemplateOverrides } | { error: string }> {
  const { data, error } = await supabaseAdmin().from('system_settings').select('value').eq('key', EMAIL_TEMPLATES_SETTING).maybeSingle()
  if (error) return { error: error.message }
  let raw: unknown = data?.value ?? null
  if (typeof raw === 'string') { try { raw = JSON.parse(raw) } catch { raw = null } }
  return { value: sanitizeOverrides(raw) }
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const admin = await requireAdmin(req, res)
  if (!admin) return

  if (req.method === 'GET') {
    const stored = await loadStored()
    if ('error' in stored) {
      console.error('[admin/email-templates] load failed:', stored.error)
      return res.status(500).json({ error: 'Failed to load email templates' })
    }
    return res.status(200).json({
      templates: EMAIL_TEMPLATE_KEYS.map(key => {
        const d = EMAIL_TEMPLATES[key]
        return {
          key,
          group: d.group,
          audience: d.audience,
          button: d.button,
          vars: [...d.vars, ...GLOBAL_EMAIL_VARS].map(name => ({ name, kind: EMAIL_VARS[name]?.kind || 'plain' })),
          defaults: d.defaults,
        }
      }),
      overrides: stored.value,
      limits: EMAIL_FIELD_MAX,
      adminEmail: admin.email || '',
    })
  }

  const body = (req.body || {}) as Record<string, unknown>

  if (req.method === 'PUT') {
    const kl = parseKeyLang(body)
    if (!kl) return res.status(400).json({ error: 'Unknown template or language' })
    const reset = body.content === null
    const content = reset ? null : parseContent(body.content)
    if (!reset && !content) return res.status(400).json({ error: 'content required' })
    if (content && !content.subject) return res.status(400).json({ error: 'Subject is required' })
    if (content && !content.body) return res.status(400).json({ error: 'Body is required' })

    const stored = await loadStored()
    if ('error' in stored) {
      console.error('[admin/email-templates] load failed:', stored.error)
      return res.status(500).json({ error: 'Failed to load email templates' })
    }
    const next: EmailTemplateOverrides = { ...stored.value, [kl.key]: { ...(stored.value[kl.key] || {}) } }
    if (content) next[kl.key][kl.lang] = content
    else delete next[kl.key][kl.lang]
    // Only real differences from the defaults are kept, so improved defaults still reach untouched fields.
    const clean = sanitizeOverrides(next)

    const { error } = await supabaseAdmin().from('system_settings').upsert({ key: EMAIL_TEMPLATES_SETTING, value: clean }, { onConflict: 'key' })
    if (error) {
      console.error('[admin/email-templates] save failed:', error.message)
      return res.status(500).json({ error: 'Failed to save the template' })
    }
    invalidateEmailSettingsCache()
    await logAction({
      userId: admin.userId,
      action: reset ? 'admin_email_template_reset' : 'admin_email_template_update',
      resource: 'email_template',
      resourceId: `${kl.key}:${kl.lang}`,
      details: { key: kl.key, lang: kl.lang, fields: reset ? [] : Object.keys(clean[kl.key]?.[kl.lang] || {}) },
      ipAddress: getClientIp(req),
    })
    return res.status(200).json({ success: true, overrides: clean })
  }

  if (req.method === 'POST') {
    const action = body.action
    if (action !== 'preview' && action !== 'test') return res.status(400).json({ error: 'Unknown action' })
    const kl = parseKeyLang(body)
    if (!kl) return res.status(400).json({ error: 'Unknown template or language' })
    const draft = parseContent(body.content) || undefined

    const { overrides, brand } = await loadEmailSettings()
    const vars = sampleEmailVars(kl.key, kl.lang)
    const rendered = renderEmailSync(kl.key, kl.lang, vars, { brand, overrides, draft, keepUnknown: action === 'preview' })

    if (action === 'preview') return res.status(200).json(rendered)

    const to = typeof body.to === 'string' ? body.to.trim().toLowerCase() : ''
    if (!EMAIL_RE.test(to) || to.length > 254) return res.status(400).json({ error: 'Invalid email address' })
    if (!(await hitRateLimit(`email-template-test:${admin.userId}`, 20, 60 * 60))) {
      return res.status(429).json({ error: 'Too many test emails. Please try again later.', code: 'rate_limited' })
    }
    const ok = await sendEmail({ to, subject: `[Test] ${rendered.subject}`, html: rendered.html, text: rendered.text })
    if (!ok) return res.status(502).json({ error: 'The email could not be sent (check the SMTP settings)' })
    await logAction({
      userId: admin.userId, action: 'admin_email_template_test', resource: 'email_template',
      resourceId: `${kl.key}:${kl.lang}`, details: { to }, ipAddress: getClientIp(req),
    })
    return res.status(200).json({ success: true })
  }

  return res.status(405).json({ error: 'Method not allowed' })
}
