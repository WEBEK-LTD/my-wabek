import type { NextApiRequest, NextApiResponse } from 'next'
import { requireJourneys, sendError, isUuid, check } from '@/lib/journeys/server'
import { rateLimitByKey } from '@/lib/middleware'
import { personalize } from '@/lib/campaign-templates'
import { nodeMessageText, renderFlowText } from '@/lib/chatbot-engine'
import { resolveProvider, smartSend, smartSendWAWeb } from '@/lib/wa-smart-send'
import { renderConfig } from '@/lib/journeys/interpreter'
import { journeyNumber } from '@/lib/journeys/effects'
import { sanitizeSimContact } from '@/lib/journeys/sandbox'
import { loadAccountSettings } from '@/lib/journeys/server'
import { loadTarget, TARGET_TYPES, type TargetType } from '@/lib/journeys/sandbox-server'

/**
 * POST /api/sandbox/test-send { target_type, target_id, node_id, contact? }
 * Sends ONE message of a step, filled in with the simulated contact, to the
 * signed-in person's own phone number (Settings → Profile). Explicit, never
 * to anyone else, rate-limited (plan max_test_sends_day per account + 5 a minute).
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ error: 'Method not allowed' }) }
  const ctx = await requireJourneys(req, res, ['sandbox', 'journeys'], { write: true })
  if (!ctx) return
  const { db, userId } = ctx
  const b = (req.body || {}) as Record<string, unknown>
  const type = String(b.target_type) as TargetType
  const nodeId = String(b.node_id || '').slice(0, 64)
  if (!TARGET_TYPES.includes(type) || !isUuid(b.target_id) || !nodeId) return res.status(400).json({ error: 'Pick a message step', code: 'invalid_fields' })
  try {
    if (!(await rateLimitByKey(res, `sandbox-send:${ctx.actorId}`, { maxRequests: 5, windowMs: 60_000 }))) return
    const since = new Date(Date.now() - 86_400_000).toISOString()
    const { count } = await db.from('sandbox_test_sends').select('id', { count: 'exact', head: true }).eq('user_id', userId).gte('created_at', since)
    const limit = ctx.access.maxTestSendsDay
    if (limit >= 0 && (count || 0) >= limit) return res.status(429).json({ error: 'You have used today’s test sends', code: 'test_send_limit', limit })
    const { data: me } = await db.from('users').select('phone').eq('id', ctx.actorId).maybeSingle()
    const phone = String(me?.phone || '').replace(/[^0-9]/g, '')
    if (phone.length < 8) return res.status(400).json({ error: 'Add your WhatsApp number in Settings → Profile first', code: 'no_own_phone' })

    const target = await loadTarget(db, userId, type, b.target_id as string)
    const sim = sanitizeSimContact({ ...(b.contact as Record<string, unknown> || {}), phone })
    let text = ''
    if (type === 'journey') {
      const n = target.journeyGraph!.nodes.find(x => x.id === nodeId)
      if (!n || n.type !== 'act.wa_text') return res.status(400).json({ error: 'Only WhatsApp text steps can be test-sent', code: 'not_sendable' })
      text = String(renderConfig(n.config, { id: null, phone, name: sim.name || null, email: sim.email || null, tags: sim.tags, lifecycle_stage: sim.lifecycle_stage, lead_score: sim.lead_score, variables: sim.fields }, {}, personalize).text || '')
    } else if (type === 'automation') {
      const nodes = (Array.isArray(target.flow!.nodes) ? target.flow!.nodes : []) as Array<{ id?: string; type: string; data?: Record<string, string> }>
      const n = nodes.find((x, i) => (x.id || `#${i + 1}`) === nodeId)
      if (!n || n.type !== 'send_message') return res.status(400).json({ error: 'Only message steps can be test-sent', code: 'not_sendable' })
      text = personalize(String(n.data?.text || ''), { name: sim.name || null, phone, variables: sim.fields }).trim()
    } else {
      const nodes = (Array.isArray(target.flow!.nodes) ? target.flow!.nodes : []) as Array<{ id: string; type: string; data: Record<string, unknown> }>
      const n = nodes.find(x => x.id === nodeId)
      if (!n || !['message', 'question', 'buttons', 'end'].includes(n.type)) return res.status(400).json({ error: 'Only message steps can be test-sent', code: 'not_sendable' })
      text = renderFlowText(nodeMessageText(n), { name: sim.name || phone, phone, ...sim.fields })
    }
    text = text.trim()
    if (!text) return res.status(400).json({ error: 'This step has no text', code: 'not_sendable' })
    text = `[TEST] ${text}`.slice(0, 4096)

    const settings = await loadAccountSettings(db, userId).catch(() => null)
    const { number: inst, offline } = await journeyNumber(db, userId, settings?.instance_id)
    if (offline) return res.status(409).json({ error: 'The WhatsApp number of your journeys is not connected', code: 'number_offline' })
    if (!inst) return res.status(409).json({ error: 'Connect a WhatsApp number first', code: 'no_instance' })
    const r = resolveProvider(inst) === 'wa_web'
      ? await smartSendWAWeb({ userId, instanceId: inst.id, to: phone, text, source: 'automation', sentBy: ctx.actorId, extraMeta: { sandbox_test: true } })
      : await smartSend({ userId, instanceId: inst.id, phoneNumberId: inst.phone_number_id || '', accessToken: inst.access_token || '', to: phone, text, source: 'automation', sentBy: ctx.actorId })
    const ok = !r.error
    check(await db.from('sandbox_test_sends').insert({ user_id: userId, sent_by: ctx.actorId, phone, target_type: type, target_id: target.id, node_id: nodeId, ok, error: r.error ? String(r.error).slice(0, 300) : null }))
    if (!ok) return res.status(r.error === 'outside_window' ? 409 : 502).json({ error: r.error === 'outside_window' ? 'Send any message to your business number first (24-hour window), then try again' : 'The test message could not be sent', code: r.error === 'outside_window' ? 'outside_window' : 'send_failed' })
    return res.status(200).json({ ok: true, to: phone, used: (count || 0) + 1, limit })
  } catch (e) { return sendError(res, e) }
}
