import { smartSend, smartSendWAWeb, resolveProvider, phoneVariants } from '@/lib/wa-smart-send'
import { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { rateLimitAsync, rateLimitByKey } from '@/lib/middleware'
import {
  authenticateApiKey, apiKeyHasPermission, permissionDeniedError, apiPlanAllowed, PLAN_NO_API_ERROR,
} from '@/lib/api-key-auth'
import { personalize } from '@/lib/campaign-templates'
import { apiSendContext, withApiSendLog } from '@/lib/message-logs/record'

// POST /api/webhooks/trigger — "send a WhatsApp message" action for Zapier /
// Make / n8n (Integrations → Automation tools).
//   Header: X-API-Key: <key with the "send" permission>
//   Body:   { "to": "201234567890", "message": "Hello {{name}}!", "instance_id"?: "...", "variables"?: { ... } }
// {{name}} / {{phone}} and the contact's saved variables are filled in (as
// in campaigns); body.variables add or override values for this message.
// Same limits as /api/v1: per-IP and per-key rate limits, API plan gate.

const ipLimiter = rateLimitAsync({ maxRequests: 300, windowMs: 60 * 1000 })
const KEY_LIMIT = { maxRequests: 100, windowMs: 60 * 1000 }

async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!(await ipLimiter(req, res))) return

  if (!req.headers['x-api-key'] && !req.headers.authorization) return res.status(401).json({ error: 'API key required' })
  // As on /api/v1, including the account's allowed addresses.
  const auth = await authenticateApiKey(req, { route: '/api/webhooks/trigger' })
  if (!auth) return res.status(401).json({ error: 'Invalid API key' })
  // Message logs: failed requests are recorded with this key (withApiSendLog below).
  const logCtx = apiSendContext(req)
  logCtx.userId = auth.userId
  logCtx.apiKeyId = auth.keyId || null
  if (!(await rateLimitByKey(res, `v1:${auth.keyId || auth.userId}`, KEY_LIMIT))) return
  if (!(await apiPlanAllowed(auth))) { logCtx.errorCode = 'plan_no_api'; return res.status(403).json(PLAN_NO_API_ERROR) }
  if (!apiKeyHasPermission(auth, 'send')) {
    logCtx.errorCode = 'permission_denied'
    return res.status(403).json(permissionDeniedError('send'))
  }
  const userId = auth.userId

  const { to, message, instance_id, variables } = req.body || {}
  if (!to || !message || typeof to !== 'string' || typeof message !== 'string') { logCtx.errorCode = 'validation'; return res.status(400).json({ error: 'to and message required' }) }
  if (message.length > 4096) { logCtx.errorCode = 'validation'; return res.status(400).json({ error: 'message is too long (max 4096 characters)' }) }

  const db = supabaseAdmin()
  let q = db.from('whatsapp_instances')
    .select('id, user_id, type, instance_type, phone_number_id, access_token, status, is_default, created_at')
    .eq('user_id', userId)
    .eq('status', 'connected')
  if (instance_id) q = q.eq('id', String(instance_id))
  const { data: rows } = await q.order('created_at', { ascending: true }).limit(instance_id ? 1 : 50)
  // The account's default number first (Numbers → Set as default), then the oldest connected one.
  const instance = rows?.find(r => r.is_default) || rows?.[0]

  if (!instance) { logCtx.errorCode = 'no_instance'; return res.status(404).json({ error: 'No connected WhatsApp instance' }) }
  logCtx.instanceId = instance.id

  // Placeholders: the contact's name / phone / saved variables, plus body.variables.
  const { data: contacts } = await db.from('contacts').select('id, name, phone, variables')
    .eq('user_id', userId).in('phone', phoneVariants(to)).limit(1)
  const contact = contacts?.[0] || null
  const extra: Record<string, unknown> = {}
  if (variables && typeof variables === 'object' && !Array.isArray(variables)) {
    for (const [k, v] of Object.entries(variables as Record<string, unknown>).slice(0, 50)) {
      if (/^[\w.-]{1,60}$/.test(k) && (typeof v === 'string' || typeof v === 'number')) extra[k] = String(v).slice(0, 1000)
    }
  }
  const saved = (contact?.variables && typeof contact.variables === 'object' ? contact.variables : {}) as Record<string, unknown>
  const text = personalize(message, {
    name: (typeof extra.name === 'string' ? extra.name : contact?.name) || null,
    phone: to,
    variables: { ...saved, ...extra },
  }).trim()
  if (!text) logCtx.errorCode = 'validation'
  if (!text) return res.status(400).json({ error: 'message is empty after filling in the placeholders' })

  // source 'api' (not 'automation'): these sends are the caller's own and
  // must not count against the automation anti-loop limit.
  const r = resolveProvider(instance) === 'wa_web'
    ? await smartSendWAWeb({ userId, instanceId: instance.id, to, text, contactId: contact?.id || null, source: 'api', apiKeyId: auth.keyId, extraMeta: { via: 'webhook_trigger' } })
    : await smartSend({ userId, instanceId: instance.id, phoneNumberId: instance.phone_number_id, accessToken: instance.access_token, to, text, contactId: contact?.id || null, source: 'api', apiKeyId: auth.keyId, extraMeta: { via: 'webhook_trigger' } })
  if (r.error === 'outside_window') {
    return res.status(422).json({
      error: 'Recipient is outside the 24-hour messaging window; plain text cannot be delivered. Send an approved template via POST /api/v1/send (template + template_params).',
      code: 'outside_window',
    })
  }
  if (r.error) logCtx.errorCode = r.errorCode || r.blocked || null
  if (r.error) return res.status(r.blocked ? 403 : 502).json({ error: r.error, ...(r.blocked ? { code: r.blocked } : {}) })

  // The `message_sent` outgoing webhook is fired by smartSend itself.
  return res.status(200).json({ success: true, message_id: r.messageId, instance_id: instance.id })
}

// Message logs (Dashboard → Logs): failed requests of an authenticated caller.
export default withApiSendLog('/api/webhooks/trigger', handler)
