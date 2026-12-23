// Personalised video jobs: create (with the monthly quota reserved
// atomically), submit to the provider, poll, store in private storage, send on
// WhatsApp, release the quota of failed videos. Driven by the cron.
import { randomBytes } from 'crypto'
import { appBaseUrl } from '@/lib/email'
import { isConnected, pickInstance, sendCustomerText } from '@/lib/appointments/messaging'
import { smartSend, smartSendMedia, resolveProvider, isInWindow } from '@/lib/wa-smart-send'
import { hasRtl } from '@/lib/crm-support/arabic-shape'
import { capsOf, getCredential, loadSettings, planAccess, ratesOf, reserveUsage, check, VvError, type DB } from '../server'
import { estimateVideos, scriptSeconds } from '../costs'
import { monthKey } from '../plan'
import { voiceServiceConfig } from '../service-auth'
import { asLang, ctext } from '../texts'
import { insertCodedNotification } from '@/lib/notification-codes'
import { fillVars, personName, renderedOverlay, sanitizeOverlay, videoCaption, cleanOverlayText } from './text'
import { nextTry, sendFailure } from './sending'
import { submitAvatar, pollAvatar, submitRender, pollRender, type AvatarProvider, type Fetch } from './providers'
import { signedVideoUrl, signedUploadUrl, uploadVideo, videoSize, MAX_BASE_VIDEO_BYTES, MAX_WHATSAPP_VIDEO_BYTES } from './storage'

export interface TemplateRow {
  id: string; user_id: string; name: string; kind: 'overlay' | 'avatar'; provider: 'render' | AvatarProvider
  base_video_path: string | null; base_video_bytes: number | null; base_video_seconds: number | null; overlay: Record<string, unknown>
  avatar_id: string | null; voice_id: string | null; script: string | null; aspect: '9:16' | '16:9' | '1:1'; background: string | null
  language: string; default_offer: string | null; caption: string | null; cta_label: string | null; cta_url: string | null; is_archived: boolean
  created_at: string; updated_at: string
}
export interface VideoRow {
  id: string; user_id: string; campaign_id: string | null; template_id: string | null; contact_id: string | null; phone: string | null
  customer_name: string | null; vars: { name?: string; offer?: string }; provider: 'render' | AvatarProvider; ai_generated: boolean
  status: 'queued' | 'rendering' | 'ready' | 'sending' | 'sent' | 'failed' | 'cancelled'; send_requested: boolean
  provider_job_id: string | null; attempts: number; next_poll_at: string | null; error: string | null
  send_blocked_since: string | null; storage_path: string | null; size_bytes: number | null; view_token: string; views: number; plays: number; cta_clicks: number
  first_viewed_at: string | null; last_viewed_at: string | null; message_id: string | null; sent_at: string | null
  usage_month: string | null; created_at: string; updated_at: string
}

export const landingUrl = (token: string) => `${appBaseUrl()}/v/${token}`
export const newViewToken = () => randomBytes(16).toString('base64url')
const MAX_ATTEMPTS = 6
const RENDER_TIMEOUT_MS = 3 * 3600_000

/** Estimated length of a template's videos (seconds). */
export const templateSeconds = (t: Pick<TemplateRow, 'kind' | 'base_video_seconds' | 'script'>) =>
  t.kind === 'overlay' ? Math.max(1, Number(t.base_video_seconds) || 30) : scriptSeconds(t.script || '')

export interface Target { contact_id: string | null; phone: string | null; name: string | null }

/** Reserve quota and insert queued videos. Videos over the quota are skipped (counted, not created). */
export async function createVideos(db: DB, ownerId: string, actorId: string | null, t: TemplateRow, targets: Target[], opts: { campaignId?: string | null; offer?: string | null; sendRequested: boolean }): Promise<{ created: VideoRow[]; skipped: number; cost: number }> {
  if (t.is_archived) throw new VvError(400, 'template_archived', 'This template is archived')
  const [settings, access] = await Promise.all([loadSettings(db, ownerId), planAccess(ownerId)])
  if (!settings.video_enabled) throw new VvError(409, 'video_disabled', 'Personalised videos are switched off for this account')
  const cap = capsOf(access, settings).videos
  const est = estimateVideos(ratesOf(settings), t.provider, 1, templateSeconds(t))
  const month = monthKey()
  const want = targets.length
  const granted = want ? await reserveUsage(db, ownerId, 'videos', want, cap, { partial: true, cost: est.perVideo * want, month }) : 0
  const take = targets.slice(0, Math.floor(granted))
  if (!take.length) return { created: [], skipped: want, cost: 0 }
  const offer = (opts.offer ?? t.default_offer ?? '').trim().slice(0, 120)
  const rows = take.map(x => ({
    user_id: ownerId, campaign_id: opts.campaignId || null, template_id: t.id, contact_id: x.contact_id, phone: x.phone,
    customer_name: x.name, vars: { name: personName(x.name).slice(0, 80), offer }, provider: t.provider, ai_generated: t.kind === 'avatar',
    status: 'queued', send_requested: opts.sendRequested && !!x.phone, view_token: newViewToken(), usage_month: month, created_by: actorId,
  }))
  const out: VideoRow[] = []
  for (let i = 0; i < rows.length; i += 500) {
    const ins = await db.from('ai_videos').insert(rows.slice(i, i + 500)).select('*')
    if (ins.error) {
      await reserveUsage(db, ownerId, 'videos', -(rows.length - out.length), -1, { cost: -est.perVideo * (rows.length - out.length), month })
      check(ins as { data: unknown; error: unknown })
    }
    out.push(...((ins.data || []) as VideoRow[]))
  }
  return { created: out, skipped: want - out.length, cost: est.perVideo * out.length }
}

async function release(db: DB, v: VideoRow) {
  if (!v.usage_month) return
  await reserveUsage(db, v.user_id, 'videos', -1, -1, { month: v.usage_month }).catch(() => 0)
}

// A video whose campaign was cancelled in the meantime stays cancelled (its quota was given back then).
async function fail(db: DB, v: VideoRow, error: string) {
  const { data } = await db.from('ai_videos').update({ status: 'failed', error: error.slice(0, 300), next_poll_at: null, updated_at: new Date().toISOString() }).eq('id', v.id).in('status', ['queued', 'rendering']).select('id').maybeSingle()
  if (data) await release(db, v)
}

const backoff = (attempt: number) => new Date(Date.now() + Math.min(15 * 60_000, 30_000 * 2 ** Math.max(0, attempt))).toISOString()

async function templateOf(db: DB, id: string | null): Promise<TemplateRow | null> {
  if (!id) return null
  const { data } = await db.from('ai_video_templates').select('*').eq('id', id).maybeSingle()
  return (data as TemplateRow) || null
}

async function businessName(db: DB, ownerId: string): Promise<string> {
  const { data } = await db.from('users').select('name').eq('id', ownerId).maybeSingle()
  const u = (data || {}) as { name?: string }
  return (u.name || '').trim()
}

const varsOf = async (db: DB, v: VideoRow) => ({ name: v.vars?.name || personName(v.customer_name), offer: v.vars?.offer || '', business: await businessName(db, v.user_id) })

/** queued → rendering (submitted to the provider / render service). */
export async function submitVideo(db: DB, v: VideoRow, f: Fetch = fetch as unknown as Fetch): Promise<void> {
  const t = await templateOf(db, v.template_id)
  if (!t) return fail(db, v, 'template_deleted')
  const now = new Date().toISOString()
  const vars = await varsOf(db, v)
  if (t.provider === 'render') {
    const svc = await voiceServiceConfig()
    if (!svc) return fail(db, v, 'render_service_not_configured')
    if (!t.base_video_path) return fail(db, v, 'no_base_video')
    const [src, up] = await Promise.all([signedVideoUrl(t.base_video_path, 3 * 3600), signedUploadUrl(`${v.user_id}/out/${v.id}.mp4`)])
    if (!src || !up) return retryLater(db, v, 'storage_unavailable')
    const overlay = renderedOverlay(sanitizeOverlay(t.overlay), vars)
    const r = await submitRender(f, svc, {
      jobId: v.id, sourceUrl: src, uploadUrl: up.url, callbackUrl: `${appBaseUrl()}/api/ai-videos/render-callback`,
      overlay, rtl: hasRtl(`${overlay.headline} ${overlay.subline}`),
    })
    if (!r.ok) return r.retry ? retryLater(db, v, r.error) : fail(db, v, r.error)
    await db.from('ai_videos').update({ status: 'rendering', provider_job_id: v.id, attempts: v.attempts + 1, next_poll_at: new Date(Date.now() + 60_000).toISOString(), error: null, updated_at: now }).eq('id', v.id).eq('status', 'queued')
    return
  }
  const key = (await getCredential(db, v.user_id, t.provider))?.api_key
  if (!key) return fail(db, v, 'provider_key_missing')
  const script = cleanOverlayText(fillVars(t.script || '', vars, ''), 1500)
  if (!script || !t.avatar_id) return fail(db, v, 'template_incomplete')
  const r = await submitAvatar(f, t.provider, key, { avatarId: t.avatar_id, voiceId: t.voice_id, script, aspect: t.aspect, background: t.background, title: [t.name, vars.name].filter(Boolean).join(' · ').slice(0, 100) })
  if (!r.ok) return r.retry ? retryLater(db, v, r.error) : fail(db, v, r.error)
  await db.from('ai_videos').update({ status: 'rendering', provider_job_id: r.id, attempts: v.attempts + 1, next_poll_at: new Date(Date.now() + 45_000).toISOString(), error: null, updated_at: now }).eq('id', v.id).eq('status', 'queued')
}

export async function retryLater(db: DB, v: VideoRow, error: string) {
  if (v.attempts + 1 >= MAX_ATTEMPTS) return fail(db, v, error)
  await db.from('ai_videos').update({ attempts: v.attempts + 1, error: error.slice(0, 300), next_poll_at: backoff(v.attempts), updated_at: new Date().toISOString() }).eq('id', v.id)
}

/** rendering → ready (stored) | failed. */
export async function pollVideo(db: DB, v: VideoRow, f: Fetch = fetch as unknown as Fetch): Promise<void> {
  const now = Date.now()
  if (now - Date.parse(v.updated_at || v.created_at) > RENDER_TIMEOUT_MS && now - Date.parse(v.created_at) > RENDER_TIMEOUT_MS) return fail(db, v, 'render_timeout')
  const path = `${v.user_id}/out/${v.id}.mp4`
  const pollAgain = (ms: number) => db.from('ai_videos').update({ next_poll_at: new Date(now + ms).toISOString() }).eq('id', v.id)
  if (v.provider === 'render') {
    const svc = await voiceServiceConfig()
    const size = await videoSize(path)
    if (size && size > 0) return markReady(db, v, path, size)
    if (!svc) return fail(db, v, 'render_service_not_configured')
    const r = await pollRender(f, svc, v.provider_job_id || v.id)
    if (r.state === 'failed') return fail(db, v, r.error)
    if (r.state === 'done') {
      const s2 = await videoSize(path)
      return s2 ? markReady(db, v, path, s2) : fail(db, v, 'render_output_missing')
    }
    await pollAgain(60_000)
    return
  }
  const key = (await getCredential(db, v.user_id, v.provider))?.api_key
  if (!key || !v.provider_job_id) return fail(db, v, 'provider_key_missing')
  const r = await pollAvatar(f, v.provider, key, v.provider_job_id)
  if (r.state === 'failed') return fail(db, v, r.error)
  if (r.state === 'pending') { await pollAgain(45_000); return }
  // Download the provider's file and keep our own copy (provider links expire).
  try {
    const resp = await fetch(r.url, { signal: AbortSignal.timeout(20_000) })
    if (!resp.ok) { await pollAgain(120_000); return }
    const buf = Buffer.from(await resp.arrayBuffer())
    if (buf.length > MAX_BASE_VIDEO_BYTES) return fail(db, v, 'video_too_large')
    if (!(await uploadVideo(path, buf))) { await pollAgain(120_000); return }
    return markReady(db, v, path, buf.length)
  } catch (e) {
    console.warn('[ai-videos] download failed:', (e as Error)?.message)
    await pollAgain(120_000)
  }
}

async function markReady(db: DB, v: VideoRow, path: string, size: number) {
  await db.from('ai_videos').update({ status: 'ready', storage_path: path, size_bytes: size, next_poll_at: null, error: null, updated_at: new Date().toISOString() }).eq('id', v.id).eq('status', 'rendering')
}

export interface SendOutcome { ok: boolean; error?: string; /** Nothing goes out at the moment: the video waits and is tried again. */ waiting?: boolean }

/**
 * ready → sent. When nothing can be sent for now (number disconnected, message
 * limit …) the video stays ready and the cron tries again; any other failure
 * leaves it ready with the reason. `byHand`: somebody pressed Send (also for a
 * video that was sent before, which then stays "sent" when the repeat fails).
 */
export async function sendVideo(db: DB, v: VideoRow, opts: { byHand?: boolean } = {}): Promise<SendOutcome> {
  const claimed = await db.from('ai_videos').update({ status: 'sending', updated_at: new Date().toISOString() }).eq('id', v.id).eq('status', v.status).in('status', ['ready', 'sent']).select('id').maybeSingle()
  if (!claimed.data) return { ok: false, error: 'not_ready' }
  const done = async (r: { ok: boolean; error?: string; code?: string; messageId?: string | null }): Promise<SendOutcome> => {
    const now = new Date().toISOString()
    if (r.ok) {
      await db.from('ai_videos').update({ status: 'sent', sent_at: now, message_id: r.messageId || null, send_requested: false, send_blocked_since: null, next_poll_at: null, error: null, updated_at: now }).eq('id', v.id)
      if (v.campaign_id) await db.from('ai_video_campaigns').update({ send_blocked_since: null, send_after: null }).eq('id', v.campaign_id).not('send_blocked_since', 'is', null)
      return { ok: true }
    }
    const f = sendFailure(r.code, r.error)
    if (f.wait && !opts.byHand) return sendLater(db, v, f.reason)
    await db.from('ai_videos').update({ status: v.status, error: f.reason, updated_at: now, ...(opts.byHand ? {} : { send_requested: false, send_blocked_since: null, next_poll_at: null }) }).eq('id', v.id)
    return { ok: false, error: f.reason }
  }
  if (!v.phone) return done({ ok: false, error: 'no_phone' })
  if (!v.storage_path) return done({ ok: false, error: 'no_video_file' })
  const t = await templateOf(db, v.template_id)
  const { data: camp } = v.campaign_id ? await db.from('ai_video_campaigns').select('instance_id, delivery, wa_template_name, wa_template_lang').eq('id', v.campaign_id).maybeSingle() : { data: null }
  const c = (camp || {}) as { instance_id?: string | null; delivery?: 'video' | 'link'; wa_template_name?: string | null; wa_template_lang?: string | null }
  const instance = await pickInstance(db, v.user_id, c.instance_id || null)
  if (!instance) return done({ ok: false, code: 'no_instance' })
  if (!isConnected(instance)) return done({ ok: false, code: 'instance_not_connected' })
  const lang = asLang(t?.language)
  const link = landingUrl(v.view_token)
  const vars = await varsOf(db, v)
  const caption = videoCaption(lang, { template: t?.caption, vars, link, aiGenerated: v.ai_generated })
  const to = v.phone.replace(/[^0-9]/g, '')
  const asVideo = c.delivery !== 'link' && Number(v.size_bytes || 0) > 0 && Number(v.size_bytes) <= MAX_WHATSAPP_VIDEO_BYTES
  const mediaUrl = asVideo ? await signedVideoUrl(v.storage_path, 6 * 3600) : null
  try {
    const cloud = resolveProvider(instance) === 'cloud_api'
    const inWindow = cloud ? await isInWindow(v.user_id, to, instance.id) : true
    if (cloud && !inWindow && c.wa_template_name) {
      // Approved template: VIDEO header (when sending the video), body {{1}} name, {{2}} landing link.
      const r = await smartSend({
        userId: v.user_id, instanceId: instance.id, phoneNumberId: String(instance.phone_number_id || ''), accessToken: String(instance.access_token || ''),
        to, text: caption, contactId: v.contact_id, source: 'automation', extraMeta: { video_id: v.id }, forceTemplate: true,
        templateNameOverride: c.wa_template_name, templateLanguage: c.wa_template_lang || 'en',
        templateComponents: [
          ...(mediaUrl ? [{ type: 'header', parameters: [{ type: 'video', video: { link: mediaUrl } }] }] : []),
          { type: 'body', parameters: [{ type: 'text', text: (vars.name || ctext(lang, 'there')).slice(0, 60) }, { type: 'text', text: link }] },
        ],
      })
      return done({ ok: !r.error, error: r.error, code: r.errorCode, messageId: r.messageId })
    }
    if (mediaUrl && inWindow) {
      const r = await smartSendMedia({ userId: v.user_id, instance, to, mediaUrl, mediaType: 'video', mimeType: 'video/mp4', caption, contactId: v.contact_id, source: 'automation', extraMeta: { video_id: v.id } })
      if (!r.error) return done({ ok: true, messageId: r.messageId })
      // Only a refused file is replaced by the text with the link: a dead number refuses that too, and an unconfirmed video may have arrived.
      const f = sendFailure(r.errorCode, r.error)
      if (f.wait || f.reason === 'not_confirmed' || r.blocked) return done({ ok: false, error: r.error, code: r.errorCode })
    }
    return done(await sendCustomerText({ db, userId: v.user_id, instance, phone: to, text: caption, contactId: v.contact_id, extraMeta: { video_id: v.id } }))
  } catch (e) {
    return done({ ok: false, error: (e as Error)?.message || 'send_failed' })
  }
}

/** Nothing can be sent now: try again after a growing pause; after a day the campaign pauses and the owner is told. */
async function sendLater(db: DB, v: VideoRow, reason: string): Promise<SendOutcome> {
  const now = Date.now()
  const iso = new Date(now).toISOString()
  const keep = { status: 'ready', error: reason, updated_at: iso }
  const pauseAfter = (since: string) => { const ms = nextTry(now - Date.parse(since)); return ms === null ? null : new Date(now + ms).toISOString() }
  if (!v.campaign_id) {
    const since = v.send_blocked_since || iso
    const at = pauseAfter(since)
    await db.from('ai_videos').update({ ...keep, send_blocked_since: at ? since : null, next_poll_at: at, ...(at ? {} : { send_requested: false }) }).eq('id', v.id)
    return { ok: false, error: reason, waiting: !!at }
  }
  await db.from('ai_videos').update(keep).eq('id', v.id)
  const { data } = await db.from('ai_video_campaigns').select('name, send_blocked_since').eq('id', v.campaign_id).maybeSingle()
  const c = (data || {}) as { name?: string; send_blocked_since?: string | null }
  const since = c.send_blocked_since || iso
  const at = pauseAfter(since)
  if (at) {
    await db.from('ai_video_campaigns').update({ send_blocked_since: since, send_after: at }).eq('id', v.campaign_id).eq('status', 'generating')
    return { ok: false, error: reason, waiting: true }
  }
  const { data: paused } = await db.from('ai_video_campaigns').update({ status: 'paused', pause_reason: reason, send_blocked_since: null, send_after: null, updated_at: iso })
    .eq('id', v.campaign_id).eq('status', 'generating').select('id').maybeSingle()
  if (paused) {
    await insertCodedNotification({
      userId: v.user_id, type: 'warning', code: 'vv_campaign_paused', params: { name: c.name || '' },
      title: `Video campaign paused: ${c.name || ''}`, body: 'Nothing could be sent on WhatsApp for 24 hours. Check your number, then resume the campaign.',
      link: '/dashboard/ai-videos?tab=campaigns',
    }).catch(e => console.warn('[ai-videos] pause notice failed:', (e as Error)?.message))
  }
  return { ok: false, error: reason, waiting: true }
}

/** Sends that were cut off (the function ended in between): it is not known whether the message went out, so nobody sends it again by itself. */
export async function closeCutOffSends(db: DB): Promise<void> {
  const old = new Date(Date.now() - 10 * 60_000).toISOString()
  const patch = { send_requested: false, error: 'not_confirmed', updated_at: new Date().toISOString() }
  await db.from('ai_videos').update({ ...patch, status: 'sent' }).eq('status', 'sending').lt('updated_at', old).not('sent_at', 'is', null)
  await db.from('ai_videos').update({ ...patch, status: 'ready' }).eq('status', 'sending').lt('updated_at', old).is('sent_at', null)
}

/** Campaigns whose videos are all settled → completed. */
export async function rollupCampaigns(db: DB, ids: string[], timeLeft: () => boolean): Promise<number> {
  let n = 0
  for (const id of ids) {
    if (!timeLeft()) break
    const { count, error } = await db.from('ai_videos').select('id', { count: 'exact', head: true }).eq('campaign_id', id)
      .or('status.in.(queued,rendering,sending),and(status.eq.ready,send_requested.eq.true)')
    if (!error && count === 0) {
      await db.from('ai_video_campaigns').update({ status: 'completed', completed_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('id', id).eq('status', 'generating')
      n++
    }
  }
  return n
}
