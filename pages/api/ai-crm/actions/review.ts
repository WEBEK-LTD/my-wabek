import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAi, sendError, check, isUuid } from '@/lib/ai-crm/server'
import { AGENT_ACTIONS, type AgentAction } from '@/lib/ai-crm/core'
import { runActions } from '@/lib/ai-crm/agent'
import { loadInstance, sendAiText } from '@/lib/ai-crm/send'
import { getAllowedInstances } from '@/lib/inbox-access'
import { waAddress } from '@/lib/channels/types'
import { outOfScope } from '@/lib/governance/scope'

/**
 * POST /api/ai-crm/actions/review { run_id, decision: 'approve' | 'reject', reply? }
 *
 * Human review of one AI agent turn (review modes). Approving sends the reply
 * (optionally edited) from the conversation's number (or channel) and runs the proposed
 * actions as the reviewer; rejecting discards them. Turns older than 24 hours
 * expire (the conversation has moved on).
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ error: 'Method not allowed' }) }
  const ctx = await requireAi(req, res, 'ai_agent', { write: true })
  if (!ctx) return
  const { db, ownerId, actorId } = ctx
  const b = (req.body || {}) as { run_id?: unknown; decision?: unknown; reply?: unknown }
  if (!isUuid(b.run_id) || (b.decision !== 'approve' && b.decision !== 'reject')) return res.status(400).json({ error: 'run_id and decision are required', code: 'invalid_fields' })
  try {
    const rows = (check(await db.from('ai_agent_actions').select('*').eq('user_id', ownerId).eq('run_id', b.run_id).eq('status', 'pending_review').order('created_at')) || []) as {
      id: string; kind: string; payload: unknown; reply_text: string | null; instance_id: string | null; contact_id: string | null; created_at: string; confidence: number | null; inbound_excerpt: string | null
    }[]
    const allowed = await getAllowedInstances(db, actorId, ownerId)
    // A turn on Instagram / Messenger / Telegram / SMS / email is answered on that conversation.
    const convId = (rows.find(r => r.kind === 'reply')?.payload as { channel_conversation_id?: unknown } | null | undefined)?.channel_conversation_id
    if (!rows.length || (allowed && (convId || !allowed.includes(rows[0].instance_id || ''))) || await outOfScope(ctx.user, 'contact', rows[0].contact_id)) return res.status(404).json({ error: 'Nothing waiting for review', code: 'not_found' })
    const now = new Date().toISOString()
    const ids = rows.map(r => r.id)
    if (Date.now() - Date.parse(rows[0].created_at) > 24 * 3600_000) {
      await db.from('ai_agent_actions').update({ status: 'expired', reviewed_by: actorId, reviewed_at: now }).in('id', ids)
      return res.status(409).json({ error: 'This suggestion expired', code: 'expired' })
    }
    // Claim the turn first so two reviewers cannot both send it.
    const claimed = check(await db.from('ai_agent_actions').update({ status: b.decision === 'approve' ? 'approved' : 'rejected', reviewed_by: actorId, reviewed_at: now })
      .in('id', ids).eq('status', 'pending_review').select('id')) as { id: string }[]
    if (claimed.length !== ids.length) return res.status(409).json({ error: 'Already reviewed', code: 'already_decided' })
    if (b.decision === 'reject') return res.status(200).json({ ok: true })

    const replyRow = rows.find(r => r.kind === 'reply')
    const { data: contact } = await db.from('contacts').select('id, name, phone').eq('id', replyRow?.contact_id || rows[0].contact_id || '').eq('user_id', ownerId).maybeSingle()
    let instance: Record<string, unknown> | null = null
    if (typeof convId === 'string' && isUuid(convId)) {
      const { channelBotTarget } = await import('@/lib/channels/bots')
      const { channelInstance } = await import('@/lib/channels/bot-target')
      const target = await channelBotTarget(ownerId, convId)
      instance = target ? channelInstance(ownerId, target) : null
    } else if (rows[0].instance_id) {
      instance = await loadInstance(ownerId, rows[0].instance_id)
    }
    if (!contact || !instance) return res.status(409).json({ error: 'The conversation or its number no longer exists', code: 'gone' })
    const c = contact as { id: string; name: string | null; phone: string }
    const text = typeof b.reply === 'string' && b.reply.trim() ? b.reply.trim().slice(0, 4096) : replyRow?.reply_text || ''
    let sent: { ok: boolean; messageId: string | null; error?: string } = { ok: true, messageId: null }
    if (text) {
      sent = await sendAiText({ userId: ownerId, instance, to: waAddress(c.phone), text, contactId: c.id, sentBy: actorId })
      if (replyRow) await db.from('ai_agent_actions').update({ status: sent.ok ? 'approved' : 'failed', reply_text: text, result: { message_id: sent.messageId, edited: text !== replyRow.reply_text }, error: sent.error || null }).eq('id', replyRow.id)
      if (!sent.ok) return res.status(502).json({ error: 'The reply could not be sent', code: sent.error || 'send_failed' })
    }

    // The actions were validated when proposed; each executor re-checks the live data
    // (product still active, slot still free, plan limits) when it runs as the reviewer.
    const actions = rows.filter(r => r.kind !== 'reply').map(r => r.payload as AgentAction)
      .filter(a => a && typeof a === 'object' && (AGENT_ACTIONS as readonly string[]).includes(String((a as { type?: unknown }).type)))
    const { data: cfg } = await db.from('ai_agent_configs').select('pipeline_id').eq('user_id', ownerId).eq('instance_id', rows[0].instance_id!).maybeSingle()
    for (const r of rows.filter(r => r.kind !== 'reply')) await db.from('ai_agent_actions').delete().eq('id', r.id) // replaced by the executed rows below
    await runActions(db, actions, { user_id: ownerId, instance_id: rows[0].instance_id!, contact_id: c.id, run_id: b.run_id, inbound_excerpt: rows[0].inbound_excerpt }, {
      ownerId, instanceId: rows[0].instance_id!, contactId: c.id, phone: waAddress(c.phone), name: c.name, lang: null,
      pipelineId: (cfg as { pipeline_id?: string | null } | null)?.pipeline_id || null, actorId,
    }, ctx.access.limits.agent, rows[0].confidence)
    return res.status(200).json({ ok: true, sent: !!text })
  } catch (e) {
    return sendError(res, e)
  }
}
