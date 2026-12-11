// Video generation providers — request builders, response parsers and thin
// HTTP clients (fetch injected so tests can mock it). Every provider uses the
// ACCOUNT's own API key; the render service is the platform's own separate
// service (voice-service, ffmpeg) for overlay templates.
//
// verify: endpoints and fields against the providers' current API references —
//   HeyGen     https://docs.heygen.com/reference/create-an-avatar-video-v2
//              https://docs.heygen.com/reference/video-status
//   D-ID       https://docs.d-id.com/reference/createtalk  /  getTalk
//   Synthesia  https://docs.synthesia.io/reference/create-video  /  retrieve-a-video
import { signedHeaders } from '../service-auth'

export type AvatarProvider = 'heygen' | 'did' | 'synthesia'
export type Fetch = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown>; text: () => Promise<string> }>

export interface AvatarJob { avatarId: string; voiceId?: string | null; script: string; aspect: '9:16' | '16:9' | '1:1'; background?: string | null; title?: string; callbackUrl?: string | null }
export type PollResult = { state: 'pending' } | { state: 'done'; url: string; seconds?: number | null } | { state: 'failed'; error: string }

const DIM: Record<AvatarJob['aspect'], { width: number; height: number }> = {
  '9:16': { width: 720, height: 1280 }, '16:9': { width: 1280, height: 720 }, '1:1': { width: 1080, height: 1080 },
}

export function didAuth(key: string): string {
  // verify: D-ID keys are "user:password"-style; the header is Basic base64(key) (keys already base64 are sent as-is).
  return `Basic ${key.includes(':') ? Buffer.from(key).toString('base64') : key}`
}

export function buildAvatarRequest(p: AvatarProvider, key: string, j: AvatarJob): { url: string; headers: Record<string, string>; body: Record<string, unknown> } {
  if (p === 'heygen') {
    return {
      url: 'https://api.heygen.com/v2/video/generate',
      headers: { 'X-Api-Key': key, 'content-type': 'application/json', accept: 'application/json' },
      body: {
        title: j.title || undefined,
        ...(j.callbackUrl ? { callback_url: j.callbackUrl } : {}), // verify: per-video callback field name
        video_inputs: [{
          character: { type: 'avatar', avatar_id: j.avatarId, avatar_style: 'normal' },
          voice: { type: 'text', input_text: j.script, ...(j.voiceId ? { voice_id: j.voiceId } : {}) },
          ...(j.background ? { background: { type: 'color', value: j.background } } : {}),
        }],
        dimension: DIM[j.aspect],
      },
    }
  }
  if (p === 'did') {
    return {
      url: 'https://api.d-id.com/talks',
      headers: { Authorization: didAuth(key), 'content-type': 'application/json', accept: 'application/json' },
      body: {
        source_url: j.avatarId, // a presenter image URL
        script: { type: 'text', input: j.script, ...(j.voiceId ? { provider: { type: 'microsoft', voice_id: j.voiceId } } : {}) },
        config: { stitch: true },
        ...(j.callbackUrl ? { webhook: j.callbackUrl } : {}),
      },
    }
  }
  return {
    url: 'https://api.synthesia.io/v2/videos',
    headers: { Authorization: key, 'content-type': 'application/json', accept: 'application/json' },
    body: {
      test: false, visibility: 'private', title: j.title || 'WABEK video', aspectRatio: j.aspect,
      input: [{ scriptText: j.script, avatar: j.avatarId, background: j.background || 'off_white', ...(j.voiceId ? { voice: j.voiceId } : {}) }],
      ...(j.callbackUrl ? { callbackId: j.callbackUrl } : {}),
    },
  }
}

/** Provider job id from the create response (null when the shape is unexpected). */
export function parseCreated(p: AvatarProvider, data: unknown): string | null {
  const d = (data || {}) as Record<string, any>
  if (p === 'heygen') return d?.data?.video_id ? String(d.data.video_id) : null
  return d?.id ? String(d.id) : null
}

export function pollUrl(p: AvatarProvider, id: string): string {
  if (p === 'heygen') return `https://api.heygen.com/v1/video_status.get?video_id=${encodeURIComponent(id)}`
  if (p === 'did') return `https://api.d-id.com/talks/${encodeURIComponent(id)}`
  return `https://api.synthesia.io/v2/videos/${encodeURIComponent(id)}`
}

export function authHeaders(p: AvatarProvider, key: string): Record<string, string> {
  if (p === 'heygen') return { 'X-Api-Key': key, accept: 'application/json' }
  if (p === 'did') return { Authorization: didAuth(key), accept: 'application/json' }
  return { Authorization: key, accept: 'application/json' }
}

export function parsePoll(p: AvatarProvider, data: unknown): PollResult {
  const d = (data || {}) as Record<string, any>
  if (p === 'heygen') {
    const s = String(d?.data?.status || '')
    if (s === 'completed' && d.data.video_url) return { state: 'done', url: String(d.data.video_url), seconds: Number(d.data.duration) || null }
    if (s === 'failed') return { state: 'failed', error: String(d?.data?.error?.message || d?.data?.error || 'failed').slice(0, 300) }
    return { state: 'pending' }
  }
  if (p === 'did') {
    const s = String(d?.status || '')
    if (s === 'done' && d.result_url) return { state: 'done', url: String(d.result_url), seconds: Number(d.duration) || null }
    if (s === 'error' || s === 'rejected') return { state: 'failed', error: String(d?.error?.description || d?.error?.kind || s).slice(0, 300) }
    return { state: 'pending' }
  }
  const s = String(d?.status || '')
  if (s === 'complete' && d.download) return { state: 'done', url: String(d.download), seconds: Number(d.duration) || null }
  if (s === 'error' || s === 'rejected') return { state: 'failed', error: String(d?.error || s).slice(0, 300) }
  return { state: 'pending' }
}

async function readError(r: Awaited<ReturnType<Fetch>>): Promise<string> {
  const t = await r.text().catch(() => '')
  try { const j = JSON.parse(t) as Record<string, any>; return String(j?.error?.message || j?.message || j?.error || t || r.status).slice(0, 300) } catch { return (t || String(r.status)).slice(0, 300) }
}

export async function submitAvatar(f: Fetch, p: AvatarProvider, key: string, j: AvatarJob): Promise<{ ok: true; id: string } | { ok: false; error: string; retry: boolean }> {
  const req = buildAvatarRequest(p, key, j)
  const r = await f(req.url, { method: 'POST', headers: req.headers, body: JSON.stringify(req.body) })
  if (!r.ok) return { ok: false, error: await readError(r), retry: r.status === 429 || r.status >= 500 }
  const id = parseCreated(p, await r.json().catch(() => null))
  return id ? { ok: true, id } : { ok: false, error: 'unexpected_response', retry: false }
}

export async function pollAvatar(f: Fetch, p: AvatarProvider, key: string, id: string): Promise<PollResult> {
  const r = await f(pollUrl(p, id), { headers: authHeaders(p, key) })
  if (r.status === 404) return { state: 'failed', error: 'not_found' }
  if (!r.ok) return { state: 'pending' }
  return parsePoll(p, await r.json().catch(() => null))
}

/** Cheap call that proves an API key works (list avatars / credits). */
export function keyCheckRequest(p: AvatarProvider, key: string): { url: string; headers: Record<string, string> } {
  if (p === 'heygen') return { url: 'https://api.heygen.com/v2/avatars', headers: authHeaders(p, key) }
  if (p === 'did') return { url: 'https://api.d-id.com/credits', headers: authHeaders(p, key) }
  return { url: 'https://api.synthesia.io/v2/videos?limit=1', headers: authHeaders(p, key) }
}

// ── Own render service (overlay templates) ───────────────────────────────────

export interface RenderJob {
  jobId: string
  sourceUrl: string                      // signed read URL of the base video
  uploadUrl: string                      // signed upload URL for the result
  callbackUrl: string                    // POSTed when done / failed
  overlay: { headline: string; subline: string; position: string; color: string; box: boolean; size: number; start: number; end: number }
  rtl: boolean
}

export async function submitRender(f: Fetch, svc: { url: string; secret: string }, j: RenderJob): Promise<{ ok: true } | { ok: false; error: string; retry: boolean }> {
  const body = JSON.stringify(j)
  const r = await f(`${svc.url}/render`, { method: 'POST', headers: signedHeaders(svc.secret, body), body })
  if (!r.ok) return { ok: false, error: await readError(r), retry: r.status === 429 || r.status >= 500 }
  return { ok: true }
}

export async function pollRender(f: Fetch, svc: { url: string; secret: string }, jobId: string): Promise<PollResult> {
  const r = await f(`${svc.url}/render/${encodeURIComponent(jobId)}`, { headers: signedHeaders(svc.secret, '') })
  if (r.status === 404) return { state: 'failed', error: 'render_job_lost' }
  if (!r.ok) return { state: 'pending' }
  const d = (await r.json().catch(() => ({}))) as Record<string, any>
  if (d.status === 'done') return { state: 'done', url: '' }
  if (d.status === 'failed') return { state: 'failed', error: String(d.error || 'render_failed').slice(0, 300) }
  return { state: 'pending' }
}
