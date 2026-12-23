// Voice & video background jobs — every minute from
// netlify/functions/voice-video-runner.mts → POST /api/voice-video/cron.
//   1. calls still "in progress" long after their maximum length → closed
//   2. ended calls → post-call processing (minutes, recording, summary, CRM note, follow-up)
//   3. videos: submit queued, poll rendering, send ready, campaign roll-up
//   4. usage alerts (bell notification at the account's alert %)
// Each step has a time budget so a run stays within the function limit.
import { insertCodedNotification } from '@/lib/notification-codes'
import { isMissingDbObject } from '@/lib/db-compat'
import { processCall, MAX_ATTEMPTS } from './voice/post-call'
import { closeCutOffSends, submitVideo, pollVideo, retryLater, sendVideo, rollupCampaigns, type SendOutcome, type VideoRow } from './video/jobs'
import { capsOf, loadSettings, planAccess, usageThisMonth, type DB } from './server'
import { monthKey, shouldAlert } from './plan'
import { callEnded } from './voice/engine'
import type { CallRow } from './voice/types'

const BUDGET_MS = 20_000

export async function runVoiceVideoJobs(db: DB): Promise<Record<string, number | string>> {
  const t0 = Date.now()
  const left = () => BUDGET_MS - (Date.now() - t0)
  const out: Record<string, number | string> = { stale: 0, processed: 0, submitted: 0, polled: 0, sent: 0, campaigns: 0, alerts: 0 }
  try {
    // 1. Stale calls (missed status callback): closed with the elapsed time, capped at 60 min.
    const { data: live, error } = await db.from('voice_calls').select('id, provider, provider_call_id, started_at, number_id')
      .eq('status', 'in_progress').lt('started_at', new Date(Date.now() - 75 * 60_000).toISOString()).limit(20)
    if (error) throw error
    for (const c of (live || []) as CallRow[]) {
      await callEnded(db, c.provider, c.provider_call_id, { seconds: Math.min(3600, Math.round((Date.now() - Date.parse(c.started_at)) / 1000)) })
      out.stale = Number(out.stale) + 1
    }

    // 2. Post-call processing.
    const { data: ended } = await db.from('voice_calls').select('*').is('processed_at', null).neq('status', 'in_progress')
      .lt('process_attempts', MAX_ATTEMPTS).lt('updated_at', new Date(Date.now() - 20_000).toISOString()).order('ended_at', { ascending: true }).limit(6)
    for (const c of (ended || []) as CallRow[]) {
      if (left() < 8000) break
      try { await processCall(db, c); out.processed = Number(out.processed) + 1 } catch (e) {
        console.error('[voice] post-call failed:', (e as Error)?.message)
        await db.from('voice_calls').update({ process_attempts: c.process_attempts + 1, error: String((e as Error)?.message || 'failed').slice(0, 300) }).eq('id', c.id)
      }
    }

    // 3. Videos.
    const nowIso = new Date().toISOString()
    await closeCutOffSends(db)
    const campaigns = await runningCampaigns(db)
    const running = campaigns.map(c => c.id)
    const queued = await fairVideos(db, running, 10, seen => {
      const q = db.from('ai_videos').select('*').eq('status', 'queued').or(`next_poll_at.is.null,next_poll_at.lte.${nowIso}`)
      return (seen.length ? q.not('user_id', 'in', `(${seen.join(',')})`) : q).order('created_at')
    })
    for (const v of queued) {
      if (left() < 6000) break
      try { await submitVideo(db, v); out.submitted = Number(out.submitted) + 1 } catch (e) {
        console.error('[ai-videos] submit failed:', (e as Error)?.message)
        await retryLater(db, v, (e as Error)?.message || 'submit_failed')
      }
    }
    const { data: rendering } = await db.from('ai_videos').select('*').eq('status', 'rendering').lte('next_poll_at', nowIso).order('next_poll_at').limit(10)
    for (const v of (rendering || []) as VideoRow[]) {
      if (left() < 6000) break
      try { await pollVideo(db, v); out.polled = Number(out.polled) + 1 } catch (e) { console.error('[ai-videos] poll failed:', (e as Error)?.message) }
    }
    // Campaigns whose number was down lately wait for their next try.
    const sending = campaigns.filter(c => !c.send_after || Date.parse(c.send_after) <= Date.now()).map(c => c.id)
    const ready = await fairVideos(db, sending, 15, seen => {
      const q = db.from('ai_videos').select('*').eq('status', 'ready').eq('send_requested', true).or(`next_poll_at.is.null,next_poll_at.lte.${nowIso}`)
      return (seen.length ? q.not('user_id', 'in', `(${seen.join(',')})`) : q).order('updated_at')
    })
    const waiting = new Set<string>()
    for (const v of ready) {
      if (left() < 3000) break
      if (v.campaign_id && waiting.has(v.campaign_id)) continue
      const r: SendOutcome = await sendVideo(db, v).catch(e => ({ ok: false, error: (e as Error)?.message }))
      if (r.ok) out.sent = Number(out.sent) + 1
      else if (r.waiting && v.campaign_id) waiting.add(v.campaign_id)
    }
    out.campaigns = await rollupCampaigns(db, running, () => left() > 1500)

    // 4. Usage alerts for accounts active this month.
    if (left() > 2000) out.alerts = await usageAlerts(db)
  } catch (e) {
    if (isMissingDbObject(e)) return { skipped: 'not_migrated' }
    console.error('[voice-video] cron failed:', (e as Error)?.message)
    out.error = 'failed'
  }
  return out
}

/** Campaigns that make videos now, at most 200 a run; with more, each run starts at another place. */
async function runningCampaigns(db: DB): Promise<{ id: string; send_after: string | null }[]> {
  const { data, error } = await db.from('ai_video_campaigns').select('id, send_after').eq('status', 'generating').order('created_at').limit(1000)
  if (error) throw error
  const ids = (data || []) as { id: string; send_after: string | null }[]
  const at = ids.length > 200 ? (Math.floor(Date.now() / 60_000) * 200) % ids.length : 0
  return [...ids.slice(at), ...ids.slice(0, at)].slice(0, 200)
}

/**
 * The next `max` videos that may go on: single ones and those of running campaigns
 * (a paused campaign takes no place). Accounts take turns, so a big campaign of one
 * does not hold up the others.
 */
async function fairVideos(db: DB, running: string[], max: number, query: (seen: string[]) => any): Promise<VideoRow[]> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const byUser = new Map<string, VideoRow[]>()
  for (let round = 0; round < 5 && byUser.size < max; round++) {
    const q = query(Array.from(byUser.keys()))
    const { data, error } = await (running.length ? q.or(`campaign_id.is.null,campaign_id.in.(${running.join(',')})`) : q.is('campaign_id', null)).limit(max * 2)
    if (error) throw error
    const rows = (data || []) as VideoRow[]
    for (const v of rows) byUser.set(v.user_id, [...(byUser.get(v.user_id) || []), v])
    if (rows.length < max * 2) break
  }
  const lists = Array.from(byUser.values())
  const out: VideoRow[] = []
  for (let i = 0; out.length < max && lists.some(l => l.length > i); i++) for (const l of lists) if (l[i] && out.length < max) out.push(l[i])
  return out
}

async function usageAlerts(db: DB): Promise<number> {
  const month = monthKey()
  const { data: rows } = await db.from('vv_usage').select('user_id, kind, quantity').eq('month', month).gt('quantity', 0).gte('updated_at', new Date(Date.now() - 10 * 60_000).toISOString()).limit(50)
  let sent = 0
  for (const r of (rows || []) as { user_id: string; kind: 'voice_minutes' | 'videos'; quantity: number }[]) {
    const [settings, access] = await Promise.all([loadSettings(db, r.user_id), planAccess(r.user_id)])
    const caps = capsOf(access, settings)
    const cap = r.kind === 'videos' ? caps.videos : caps.minutes
    const used = (await usageThisMonth(db, r.user_id, month))[r.kind].quantity
    if (!shouldAlert(cap, used, settings.alert_pct, settings.alerts_sent?.[r.kind], month.slice(0, 7))) continue
    const pct = Math.round((used / cap) * 100)
    const video = r.kind === 'videos'
    await insertCodedNotification({
      userId: r.user_id, type: 'warning', code: video ? 'vv_video_usage' : 'vv_voice_usage', params: { pct, used, cap },
      title: video ? `AI videos: ${pct}% of this month's quota used` : `AI phone bot: ${pct}% of this month's minutes used`,
      body: `${used} of ${cap} ${video ? 'videos' : 'minutes'}.`,
      link: video ? '/dashboard/ai-videos?tab=settings' : '/dashboard/voice-bot?tab=settings',
    })
    await db.from('voice_video_settings').upsert({ user_id: r.user_id, alerts_sent: { ...(settings.alerts_sent || {}), [r.kind]: month.slice(0, 7) }, updated_at: new Date().toISOString() }, { onConflict: 'user_id' })
    sent++
  }
  return sent
}
