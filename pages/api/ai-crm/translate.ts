import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAi, sendError, isUuid, ownContact, featureOn } from '@/lib/ai-crm/server'
import { customerLanguage, translateInbound, translateOutgoing } from '@/lib/ai-crm/translate'
import { normLang } from '@/lib/ai-crm/core'
import { getAllowedInstances } from '@/lib/inbox-access'
import { readableMessages, recordAccess, recordVisible } from '@/lib/governance/scope'

/**
 * GET  /api/ai-crm/translate?contact_id= — translation toggle of the conversation + customer language
 * PUT  /api/ai-crm/translate { contact_id, enabled, customer_lang? } — turn live translation on / off
 * POST /api/ai-crm/translate { mode: 'inbound', message_ids, target }   — translate customer messages (cached):
 *      { translations, failed: [ids without a translation] }; 502 ai_bad_output when none came back
 * POST /api/ai-crm/translate { mode: 'outbound', contact_id, text, target? } — the agent's reply in the customer's
 *      language; nothing is sent here (the inbox sends it, then keeps the original via /annotations)
 */
export const config = { maxDuration: 26 }

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!['GET', 'PUT', 'POST'].includes(String(req.method))) { res.setHeader('Allow', 'GET, PUT, POST'); return res.status(405).json({ error: 'Method not allowed' }) }
  const ctx = await requireAi(req, res, 'inbox', { write: req.method === 'PUT' || (req.method === 'POST' && (req.body || {}).mode === 'outbound') })
  if (!ctx) return
  const on = featureOn(ctx.access, ctx.settings, 'translation')
  try {
    const access = await recordAccess(ctx.user)
    const contactId = (req.method === 'GET' ? req.query : req.body || {}).contact_id
    if (isUuid(contactId) && !(await recordVisible(access, 'contact', contactId))) return res.status(404).json({ error: 'Contact not found', code: 'not_found' })
    if (req.method === 'GET') {
      const id = req.query.contact_id
      if (!isUuid(id)) return res.status(400).json({ error: 'contact_id is required', code: 'invalid_fields' })
      const [{ data: pref }, lang] = await Promise.all([
        ctx.db.from('ai_translation_prefs').select('enabled, customer_lang').eq('user_id', ctx.ownerId).eq('contact_id', id).maybeSingle(),
        customerLanguage(ctx.db, ctx.ownerId, id),
      ])
      res.setHeader('Cache-Control', 'no-store')
      return res.status(200).json({ available: on, plan: ctx.access.features.translation, enabled: on && !!(pref as { enabled?: boolean } | null)?.enabled, customer_lang: lang })
    }
    if (!on) return res.status(ctx.access.features.translation ? 409 : 403).json({ error: 'Live translation is not available', code: ctx.access.features.translation ? 'feature_off' : 'plan_feature', feature: 'allow_ai_translation', upgrade_required: !ctx.access.features.translation })
    const b = (req.body || {}) as Record<string, unknown>
    if (req.method === 'PUT') {
      if (!isUuid(b.contact_id) || typeof b.enabled !== 'boolean') return res.status(400).json({ error: 'contact_id and enabled are required', code: 'invalid_fields' })
      if (!(await ownContact(ctx.db, ctx.ownerId, b.contact_id, 'id'))) return res.status(404).json({ error: 'Contact not found', code: 'not_found' })
      const lang = normLang(b.customer_lang)
      await ctx.db.from('ai_translation_prefs').upsert({ user_id: ctx.ownerId, contact_id: b.contact_id, enabled: b.enabled, ...(lang ? { customer_lang: lang } : {}), updated_by: ctx.actorId, updated_at: new Date().toISOString() }, { onConflict: 'user_id,contact_id' })
      return res.status(200).json({ enabled: b.enabled, customer_lang: lang || await customerLanguage(ctx.db, ctx.ownerId, b.contact_id) })
    }
    if (b.mode === 'inbound') {
      const ids = await readableMessages(access, Array.isArray(b.message_ids) ? b.message_ids.filter(isUuid).slice(0, 200) : [])
      const target = normLang(b.target)
      if (!ids.length || !target) return res.status(400).json({ error: 'message_ids and target are required', code: 'invalid_fields' })
      const allowed = await getAllowedInstances(ctx.db, ctx.actorId, ctx.ownerId)
      return res.status(200).json(await translateInbound(ctx.db, ctx.ownerId, ctx.access, ids, target, allowed))
    }
    if (b.mode === 'outbound') {
      if (!isUuid(b.contact_id) || typeof b.text !== 'string') return res.status(400).json({ error: 'contact_id and text are required', code: 'invalid_fields' })
      const target = normLang(b.target) || await customerLanguage(ctx.db, ctx.ownerId, b.contact_id)
      if (!target) return res.status(422).json({ error: 'The customer’s language is not known yet', code: 'unknown_language' })
      return res.status(200).json(await translateOutgoing(ctx.ownerId, ctx.access, b.text, target))
    }
    return res.status(400).json({ error: 'mode must be inbound or outbound', code: 'invalid_fields' })
  } catch (e) {
    return sendError(res, e)
  }
}
