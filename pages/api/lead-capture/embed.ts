import type { NextApiRequest, NextApiResponse } from 'next'
import { z } from 'zod'
import { PLAN_FEATURE_ERROR } from '@/lib/onboarding/plan'
import { isUuid, normalizePhone, sanitizeButtonConfig, sanitizeChatConfig, sanitizeDomains, wrongDomains } from '@/lib/lead-capture/core'
import { check, embedOut, ensureEmbed, newPublicKey, requireLeadCapture, sendError, type EmbedRow } from '@/lib/lead-capture/server'

const schema = z.object({
  allowed_domains: z.array(z.string().max(300)).max(20).optional(),
  instance_id: z.string().nullable().optional(),
  wa_phone: z.string().max(40).nullable().optional(),
  button_enabled: z.boolean().optional(),
  button_config: z.record(z.unknown()).optional(),
  chat_enabled: z.boolean().optional(),
  chat_config: z.record(z.unknown()).optional(),
  rotate_key: z.boolean().optional(),
})

/**
 * GET /api/lead-capture/embed → { embed }
 * PUT /api/lead-capture/embed { allowed_domains?, instance_id?, wa_phone?, button_enabled?, button_config?,
 *                               chat_enabled?, chat_config?, rotate_key? } → { embed }
 * The button needs allow_wa_button, the chat widget allow_chat_widget.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'PUT') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireLeadCapture(req, res)
  if (!ctx) return
  const { db, userId, plan } = ctx
  if (!plan.features.allow_lead_forms && !plan.features.allow_wa_button && !plan.features.allow_chat_widget) {
    return res.status(403).json(PLAN_FEATURE_ERROR('allow_lead_forms'))
  }
  try {
    const current = await ensureEmbed(db, userId)
    if (req.method === 'GET') return res.status(200).json({ embed: embedOut(current) })

    const p = schema.safeParse(req.body || {})
    if (!p.success) return res.status(400).json({ error: 'Invalid data', code: 'invalid', details: p.error.errors.slice(0, 5) })
    const b = p.data
    if (b.button_enabled && !plan.features.allow_wa_button) return res.status(403).json(PLAN_FEATURE_ERROR('allow_wa_button'))
    if (b.chat_enabled && !plan.features.allow_chat_widget) return res.status(403).json(PLAN_FEATURE_ERROR('allow_chat_widget'))

    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() }
    if (b.allowed_domains !== undefined) {
      const wrong = wrongDomains(b.allowed_domains)
      if (wrong.length) return res.status(400).json({ error: 'Some websites are not valid', code: 'invalid_domains', domains: wrong })
      patch.allowed_domains = sanitizeDomains(b.allowed_domains)
    }
    let instancePhone: string | null = null
    if (b.instance_id !== undefined) {
      if (b.instance_id === null) patch.instance_id = null
      else {
        if (!isUuid(b.instance_id)) return res.status(400).json({ error: 'Invalid number', code: 'invalid_instance' })
        const inst = check(await db.from('whatsapp_instances').select('id, phone_number').eq('id', b.instance_id).eq('user_id', userId).maybeSingle()) as { id: string; phone_number: string | null } | null
        if (!inst) return res.status(400).json({ error: 'Invalid number', code: 'invalid_instance' })
        patch.instance_id = inst.id
        instancePhone = normalizePhone(inst.phone_number || '')
      }
    }
    if (b.wa_phone !== undefined) {
      if (b.wa_phone === null || !b.wa_phone.trim()) patch.wa_phone = instancePhone
      else {
        const phone = normalizePhone(b.wa_phone)
        if (!phone) return res.status(400).json({ error: 'Invalid WhatsApp number', code: 'invalid_phone' })
        patch.wa_phone = phone
      }
    } else if (instancePhone && !current.wa_phone) patch.wa_phone = instancePhone
    if (b.button_config !== undefined) patch.button_config = sanitizeButtonConfig(b.button_config)
    if (b.chat_config !== undefined) patch.chat_config = sanitizeChatConfig(b.chat_config)
    if (b.button_enabled !== undefined) patch.button_enabled = b.button_enabled
    if (b.chat_enabled !== undefined) patch.chat_enabled = b.chat_enabled
    if (b.rotate_key) patch.public_key = newPublicKey()

    // The button and the hand-off need a number to open.
    const nextPhone = (patch.wa_phone !== undefined ? patch.wa_phone : current.wa_phone) as string | null
    const turningOn = (b.button_enabled ?? current.button_enabled) || (b.chat_enabled ?? current.chat_enabled)
    if (turningOn && !nextPhone) return res.status(400).json({ error: 'Choose the WhatsApp number first', code: 'phone_required' })

    const row = check(await db.from('site_embeds').update(patch).eq('user_id', userId).select('*').single()) as EmbedRow
    return res.status(200).json({ embed: embedOut(row) })
  } catch (e) {
    return sendError(res, e)
  }
}
