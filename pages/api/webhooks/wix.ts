import { randomUUID } from 'crypto'
import { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { apiKeyHasPermission, apiPlanAllowed, authenticateApiKey, permissionDeniedError, PLAN_NO_API_ERROR } from '@/lib/api-key-auth'
import { rateLimitByKey } from '@/lib/middleware'
import { buildWixMessage, cleanPhone, getWixEventDef, isInternationalPhone, pickWixLanguage, wixMessageKind } from '@/lib/wix-events'
import { deliverWix, wixSettings } from '@/lib/wix-notify'
import { typedPhone } from '@/lib/country-code'

export const config = { api: { bodyParser: true } }

// NOTE: this is NOT a Wix-app webhook (those are signed JWTs, see
// /api/wix/webhook). It is the URL tenants paste into Wix Automations
// ("send HTTP request" with key/value pairs) and is authenticated with the
// tenant's WABEK API key: X-API-Key / Bearer header, or ?api_key= for
// existing automations (deprecated, see lib/api-key-auth). Texts, switches and
// language are those of the Wix page, as for the app's own events.

/** Other names an automation may use for a value. */
const FIELDS: Record<string, string[]> = {
  order_id: ['order_id', 'orderId', 'order_number'],
  total: ['total', 'amount'],
  amount: ['amount', 'total'],
  tracking_number: ['tracking_number', 'trackingNumber', 'tracking_url'],
  checkout_url: ['checkout_url', 'cart_url', 'checkoutUrl'],
  service_name: ['service_name', 'service'],
  event_name: ['event_name', 'event_title'],
  plan_name: ['plan_name', 'plan'],
  date: ['date'],
  time: ['time'],
  site_name: ['site_name'],
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })

  const auth = await authenticateApiKey(req, { route: '/api/webhooks/wix' })
  if (!auth) return res.status(401).json({ error: 'Invalid or missing API key' })
  // The same rules as on /api/v1. Counted apart from it: a busy shop must not use up the limit of its other integrations.
  if (!(await rateLimitByKey(res, `wix-automations:${auth.keyId || auth.userId}`, { maxRequests: 100, windowMs: 60 * 1000 }))) return
  if (!(await apiPlanAllowed(auth))) return res.status(403).json(PLAN_NO_API_ERROR)
  if (!apiKeyHasPermission(auth, 'send')) return res.status(403).json(permissionDeniedError('send'))

  const userId = auth.userId
  const db     = supabaseAdmin()
  const body   = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>
  const field = (...names: string[]) => {
    const v = names.map(n => body[n]).find(x => (typeof x === 'string' && x.trim()) || typeof x === 'number')
    return v === undefined ? '' : String(v).trim().slice(0, 1000)
  }

  const event = field('event', 'type')
  if (!event) return res.status(400).json({ error: 'event field required. Add a key "event" with value e.g. "order_placed"' })

  const rawPhone = field('customer_phone', 'phone', 'billing_phone', 'buyerPhone')
  const phone = isInternationalPhone(rawPhone) ? cleanPhone(rawPhone) : (await typedPhone(db, userId, rawPhone)) || cleanPhone(rawPhone)
  if (!phone) return res.status(200).json({ success: true, skipped: 'no phone number in payload' })

  try {
    const { templates, isOn } = await wixSettings(db, userId)
    if (!getWixEventDef(event) && !templates[event]) return res.status(200).json({ success: true, skipped: `event "${event}" not recognized` })
    if (!isOn(event)) return res.status(200).json({ success: true, skipped: `event "${event}" is turned off` })

    const { data: user } = await db.from('users').select('language').eq('id', userId).maybeSingle()
    const lang = pickWixLanguage(user?.language)
    const vars: Record<string, string> = { customer_name: field('customer_name', 'name').split(/\s+/)[0] }
    for (const [key, names] of Object.entries(FIELDS)) vars[key] = field(...names)
    const text = buildWixMessage(event, lang, vars, templates)
    if (!text.trim()) return res.status(200).json({ success: true, skipped: 'the message is empty' })

    // Every call is one message; Wix does not say whether it is a repeated one.
    const call = `automation:${randomUUID()}`
    const r = await deliverWix(db, userId, {
      event, entity: vars.order_id ? `order:${vars.order_id}` : call, dedupeKey: call, to: phone, text, kind: wixMessageKind(event, lang, vars),
    })
    if (r.status === 'sent') return res.status(200).json({ success: true, event, phone, wa_message_id: r.messageId || '' })
    if (r.status === 'waiting') return res.status(202).json({ success: true, event, phone, waiting: true, reason: r.error })

    console.error('[wix automations] send failed:', r.error)
    if (r.error === 'outside_window') return res.status(422).json({ error: 'Recipient is outside the 24-hour WhatsApp window', code: 'outside_window' })
    if (r.error === 'no_instance') return res.status(404).json({ error: 'No connected WhatsApp instance found', code: 'no_instance' })
    return res.status(r.blocked ? 403 : 502).json({ error: 'Failed to send', code: r.blocked })
  } catch (e) {
    console.error('[wix automations] error:', (e as Error)?.message)
    return res.status(500).json({ error: 'Could not process the event. Please try again.' })
  }
}
