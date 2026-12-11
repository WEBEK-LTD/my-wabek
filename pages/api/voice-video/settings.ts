import type { NextApiRequest, NextApiResponse } from 'next'
import { capsOf, check, loadSettings, ratesOf, requireVoiceVideo, sendError } from '@/lib/voice-video/server'
import { estimateVoice, estimateVideos, mergeRates, RATE_KEYS } from '@/lib/voice-video/costs'
import { buildOverview, isManager } from '@/lib/voice-video/overview'
import { logAction, getClientIp } from '@/lib/middleware'

const capOf = (v: unknown): number | null | undefined => {
  if (v === undefined) return undefined
  if (v === null || v === '') return null
  const n = Number(v)
  return Number.isInteger(n) && n >= 0 && n <= 1e7 ? n : NaN
}

/**
 * PUT /api/voice-video/settings — owner / team admin only.
 *   { voice_enabled: true, ack: true }  switch the phone bot on (after seeing the estimate)
 *   { video_enabled: true, ack: true }  switch AI videos on
 *   { voice_enabled: false } / { video_enabled: false }
 *   { voice_minutes_cap, videos_cap }   own monthly caps (≤ plan; null = plan quota)
 *   { alert_pct, cost_rates }           usage alert %, per-unit price overrides for estimates
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'PUT') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireVoiceVideo(req, res, null, { write: true })
  if (!ctx) return
  if (!isManager(ctx)) return res.status(403).json({ error: 'Only the account owner or a team admin can change this', code: 'owner_only' })
  const { db, userId, access, actorId } = ctx
  const b = (req.body || {}) as Record<string, unknown>
  try {
    const cur = await loadSettings(db, userId)
    const patch: Record<string, unknown> = { user_id: userId, updated_at: new Date().toISOString() }
    const now = new Date().toISOString()
    for (const [k, cap] of [['voice_minutes_cap', 'maxMinutesMonth'], ['videos_cap', 'maxVideosMonth']] as const) {
      const v = capOf(b[k])
      if (v === undefined) continue
      if (Number.isNaN(v)) return res.status(400).json({ error: 'Invalid cap', code: 'invalid_field', field: k })
      if (v !== null && access[cap] >= 0 && v > access[cap]) return res.status(400).json({ error: 'The cap cannot be above the plan quota', code: 'cap_above_plan', field: k, max: access[cap] })
      patch[k] = v
    }
    if ('alert_pct' in b) {
      const n = Number(b.alert_pct)
      if (!Number.isInteger(n) || n < 10 || n > 100) return res.status(400).json({ error: 'Invalid alert', code: 'invalid_field', field: 'alert_pct' })
      patch.alert_pct = n
    }
    if ('cost_rates' in b) {
      const src = (b.cost_rates && typeof b.cost_rates === 'object' ? b.cost_rates : {}) as Record<string, unknown>
      const merged = mergeRates(src)
      patch.cost_rates = Object.fromEntries(RATE_KEYS.filter(k => src[k] !== undefined && src[k] !== null && src[k] !== '').map(k => [k, merged[k]]))
    }
    const next = { ...cur, ...patch } as typeof cur
    const caps = capsOf(access, next)
    if (typeof b.voice_enabled === 'boolean' && b.voice_enabled !== cur.voice_enabled) {
      if (b.voice_enabled) {
        if (!access.voice) return res.status(403).json({ error: 'Your plan does not include this feature', code: 'plan_feature', feature: 'allow_voice_bot', upgrade_required: true })
        if (b.ack !== true) return res.status(400).json({ error: 'Confirm the cost estimate first', code: 'ack_required' })
        const minutes = caps.minutes > 0 ? caps.minutes : 300
        patch.voice_cost_ack = { at: now, by: actorId, minutes, estimate: estimateVoice(ratesOf(next), { minutes, elevenlabs: true, recording: true }), rates: ratesOf(next) }
        patch.voice_enabled_at = now
        patch.voice_enabled_by = actorId
      }
      patch.voice_enabled = b.voice_enabled
    }
    if (typeof b.video_enabled === 'boolean' && b.video_enabled !== cur.video_enabled) {
      if (b.video_enabled) {
        if (!access.video) return res.status(403).json({ error: 'Your plan does not include this feature', code: 'plan_feature', feature: 'allow_ai_videos', upgrade_required: true })
        if (b.ack !== true) return res.status(400).json({ error: 'Confirm the cost estimate first', code: 'ack_required' })
        const count = caps.videos > 0 ? caps.videos : 100
        const r = ratesOf(next)
        patch.video_cost_ack = { at: now, by: actorId, count, estimate: { render: estimateVideos(r, 'render', count, 30), heygen: estimateVideos(r, 'heygen', count, 30), did: estimateVideos(r, 'did', count, 30), synthesia: estimateVideos(r, 'synthesia', count, 30) }, rates: r }
        patch.video_enabled_at = now
        patch.video_enabled_by = actorId
      }
      patch.video_enabled = b.video_enabled
    }
    check(await db.from('voice_video_settings').upsert(patch, { onConflict: 'user_id' }))
    if ('voice_enabled' in patch || 'video_enabled' in patch) {
      await logAction({ userId: actorId, action: 'voice_video_switch', resource: 'voice_video_settings', details: { owner: userId, voice: patch.voice_enabled, video: patch.video_enabled }, ipAddress: getClientIp(req) }).catch(() => {})
    }
    return res.status(200).json(await buildOverview(ctx))
  } catch (e) { return sendError(res, e) }
}
