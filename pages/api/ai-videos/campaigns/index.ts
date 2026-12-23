import type { NextApiRequest, NextApiResponse } from 'next'
import { capsOf, check, loadSettings, ratesOf, requireVoiceVideo, sendError, usageThisMonth } from '@/lib/voice-video/server'
import { parseCampaignInput, type AudienceInput } from '@/lib/voice-video/video/input'
import { MAX_AUDIENCE, newOnesFirst, resolveAudience } from '@/lib/voice-video/video/audience'
import { createVideos, templateSeconds, type TemplateRow } from '@/lib/voice-video/video/jobs'
import { estimateVideos } from '@/lib/voice-video/costs'
import { remaining } from '@/lib/voice-video/plan'
import { withCounts } from '@/lib/voice-video/video/stats'
import { personName, usesName } from '@/lib/voice-video/video/text'
import { getAllowedInstances } from '@/lib/inbox-access'
import { ownAudience } from '@/lib/governance/scope'

/**
 * GET  /api/ai-videos/campaigns
 * POST /api/ai-videos/campaigns   { name, template_id, audience, offer?, delivery, send_when_ready, instance_id?, wa_template_name? }
 *      skip_unnamed: leave out contacts without a name (when the template greets by name)
 *      with { preview: true } → audience size, quota left and cost estimate (nothing is created)
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireVoiceVideo(req, res, 'video', { write: req.method === 'POST' && (req.body || {}).preview !== true })
  if (!ctx) return
  const { db, userId, actorId, access } = ctx
  try {
    if (req.method === 'GET') {
      const rows = (check(await db.from('ai_video_campaigns').select('*').eq('user_id', userId).order('created_at', { ascending: false }).limit(100)) || []) as any[]
      const tIds = Array.from(new Set(rows.map(r => r.template_id).filter(Boolean)))
      const { data: tpls } = tIds.length ? await db.from('ai_video_templates').select('id, name, kind, provider').in('id', tIds) : { data: [] }
      const tMap = new Map(((tpls || []) as any[]).map(t => [t.id, t]))
      return res.status(200).json({ campaigns: (await withCounts(db, userId, rows)).map(r => ({ ...r, template: tMap.get(r.template_id) || null })) })
    }
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
    const b = (req.body || {}) as Record<string, unknown>
    const p = parseCampaignInput(b)
    if (!p.ok) return res.status(400).json({ error: 'Invalid value', code: 'invalid_field', field: p.field })
    const v = p.values as Record<string, any>
    const t = check(await db.from('ai_video_templates').select('*').eq('id', v.template_id).eq('user_id', userId).maybeSingle()) as TemplateRow | null
    if (!t || t.is_archived) return res.status(400).json({ error: 'Template not found', code: 'invalid_field', field: 'template_id' })
    if (t.kind === 'overlay' && !t.base_video_path) return res.status(409).json({ error: 'Upload the template’s base video first', code: 'template_incomplete' })
    const allowed = await getAllowedInstances(db, actorId, userId)
    if (v.instance_id) {
      const { data: inst } = await db.from('whatsapp_instances').select('id').eq('id', v.instance_id).eq('user_id', userId).maybeSingle()
      if (!inst) return res.status(400).json({ error: 'Invalid value', code: 'invalid_field', field: 'instance_id' })
      if (allowed && !allowed.includes(v.instance_id)) return res.status(403).json({ error: 'You do not have access to this number', code: 'instance_forbidden' })
    } else if (allowed) {
      // "First connected number" of the numbers this member may use.
      const first = check(await db.from('whatsapp_instances').select('id').eq('user_id', userId).in('id', allowed).eq('status', 'connected').order('created_at').limit(1)) as { id: string }[] | null
      if (!first?.length) return res.status(403).json({ error: 'You do not have access to this number', code: 'instance_forbidden' })
      v.instance_id = first[0].id
    }
    const audience = ownAudience(ctx.records, v.audience as AudienceInput)
    const all = await resolveAudience(db, userId, audience)
    const named = usesName(...(t.kind === 'avatar' ? [t.script] : [String(t.overlay?.headline ?? ''), String(t.overlay?.subline ?? '')])) ? all.filter(x => personName(x.name)) : all
    const found = b.skip_unnamed === true ? named : all
    const settings = await loadSettings(db, userId)
    const cap = capsOf(access, settings).videos
    const used = (await usageThisMonth(db, userId)).videos.quantity
    const left = remaining(cap, used)
    const targets = found.length > left ? await newOnesFirst(db, userId, t.id, found) : found
    const est = estimateVideos(ratesOf(settings), t.provider, Math.min(targets.length, left === Infinity ? targets.length : left), templateSeconds(t))
    if (b.preview === true) {
      return res.status(200).json({ audience: targets.length, audience_more: all.length >= MAX_AUDIENCE, no_name: all.length - named.length, quota_left: left === Infinity ? -1 : left, will_create: left === Infinity ? targets.length : Math.min(left, targets.length), estimate: est, enabled: settings.video_enabled })
    }
    if (!targets.length) return res.status(400).json({ error: 'No contact with a WhatsApp number in this audience', code: 'empty_audience' })
    if (!settings.video_enabled) return res.status(409).json({ error: 'Switch personalised videos on first', code: 'video_disabled' })
    if (left < 1) return res.status(403).json({ error: 'This month’s video quota is used up', code: 'quota_reached' })
    const camp = check(await db.from('ai_video_campaigns').insert({
      user_id: userId, template_id: t.id, name: v.name, instance_id: v.instance_id || null, audience, offer: v.offer,
      delivery: v.delivery, send_when_ready: v.send_when_ready, wa_template_name: v.wa_template_name, wa_template_lang: v.wa_template_lang,
      status: 'generating', total: targets.length, created_by: actorId,
    }).select('*').single()) as { id: string }
    const r = await createVideos(db, userId, actorId, t, targets, { campaignId: camp.id, offer: v.offer, sendRequested: v.send_when_ready })
    await db.from('ai_video_campaigns').update({ skipped_quota: r.skipped, cost_estimate: r.cost, status: r.created.length ? 'generating' : 'completed', updated_at: new Date().toISOString() }).eq('id', camp.id)
    return res.status(201).json({ campaign: { ...camp, skipped_quota: r.skipped }, created: r.created.length, skipped: r.skipped })
  } catch (e) { return sendError(res, e) }
}
