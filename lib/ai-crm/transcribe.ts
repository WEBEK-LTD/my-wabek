// Voice note transcription (roadmap #88) — server only.
// Inbound audio / voice notes are queued by the inbound hook (ai_jobs
// 'transcribe') and transcribed by the cron with the configured
// Whisper-compatible provider. The text is shown under the voice note,
// searchable (GET /api/ai-crm/transcripts), used by the AI agent and the
// summaries; when the voice note is still the customer's last message and the
// number's AI is on, the AI answers it now (one AI, same orchestrator path).
import { supabaseAdmin } from '@/lib/supabase'
import { waAddress } from '@/lib/channels/types'
import { parseDataUrl } from '@/lib/media-storage'
import { normLang } from './core'
import { aiDeadline, MAX_AUDIO_BYTES, sttProvider, transcribeAudio } from './provider'
import { consumeQuota, featureOn, loadSettings, planAccess, releaseQuota } from './server'

export type TranscribeOutcome = 'done' | 'off' | 'quota' | 'too_large' | 'failed' | 'not_audio' | 'not_configured' | 'exists'

const PRIVATE_HOST = /^(localhost|.*\.local|.*\.internal|\d{1,3}(\.\d{1,3}){3}|\[[0-9a-f:]+\])$/i

/** Audio bytes of a stored message: data: URL, or an https URL on a public host (size-capped). */
export async function loadAudio(mediaUrl: string): Promise<{ buffer: Buffer; mime: string } | 'too_large' | null> {
  const data = parseDataUrl(mediaUrl)
  if (data) return data.buffer.length > MAX_AUDIO_BYTES ? 'too_large' : { buffer: data.buffer, mime: data.mimeType }
  let u: URL
  try { u = new URL(mediaUrl) } catch { return null }
  if (u.protocol !== 'https:' || PRIVATE_HOST.test(u.hostname) || !u.hostname.includes('.')) return null
  const res = await fetch(u, { signal: AbortSignal.timeout(20000), redirect: 'error' })
  if (!res.ok || !res.body) return null
  const len = Number(res.headers.get('content-length') || 0)
  if (len > MAX_AUDIO_BYTES) return 'too_large'
  const chunks: Uint8Array[] = []
  let size = 0
  const reader = res.body.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    if (size > MAX_AUDIO_BYTES) { await reader.cancel().catch(() => {}); return 'too_large' }
    chunks.push(value)
  }
  return { buffer: Buffer.concat(chunks), mime: (res.headers.get('content-type') || 'audio/ogg').split(';')[0] }
}

export async function transcribeMessage(ownerId: string, messageId: string, opts: { force?: boolean; answer?: boolean } = {}): Promise<TranscribeOutcome> {
  const db = supabaseAdmin()
  const { data: m } = await db.from('messages').select('id, user_id, instance_id, contact_id, type, media_url, media_mime_type, direction, created_at')
    .eq('id', messageId).eq('user_id', ownerId).maybeSingle()
  const msg = m as { id: string; instance_id: string | null; contact_id: string | null; type: string; media_url: string | null; media_mime_type: string | null; direction: string; created_at: string } | null
  if (!msg || !msg.media_url || !['audio', 'ptt'].includes(msg.type)) return 'not_audio'
  if (!opts.force) {
    const { data: ex } = await db.from('ai_message_annotations').select('transcript').eq('message_id', msg.id).maybeSingle()
    if ((ex as { transcript?: string | null } | null)?.transcript) return 'exists'
  }
  const [access, settings] = await Promise.all([planAccess(ownerId), loadSettings(db, ownerId)])
  if (!featureOn(access, settings, 'transcription')) return 'off'
  if (!(await sttProvider())) return 'not_configured'

  const save = (row: Record<string, unknown>) => db.from('ai_message_annotations').upsert(
    { user_id: ownerId, message_id: msg.id, contact_id: msg.contact_id, updated_at: new Date().toISOString(), ...row }, { onConflict: 'message_id' })

  const audio = await loadAudio(msg.media_url).catch(() => null)
  if (audio === 'too_large') { await save({ transcript_status: 'too_large' }); return 'too_large' }
  if (!audio) { await save({ transcript_status: 'failed' }); return 'failed' }
  if (!(await consumeQuota(ownerId, 'transcription', access.limits.transcription))) { await save({ transcript_status: 'quota' }); return 'quota' }

  try {
    const t = await transcribeAudio({ buffer: audio.buffer, mime: msg.media_mime_type || audio.mime })
    await save({ transcript: t.text.slice(0, 8000), transcript_lang: normLang(t.language), audio_seconds: t.seconds, transcript_status: 'done' })
  } catch (e) {
    console.error('[ai-crm] transcription failed:', (e as Error)?.message)
    await releaseQuota(ownerId, 'transcription')
    await save({ transcript_status: 'failed' })
    return 'failed'
  }
  if (opts.answer !== false && msg.direction === 'inbound') await answerVoiceNote(ownerId, msg).catch(e => console.error('[ai-crm] voice answer:', (e as Error)?.message))
  return 'done'
}

/** The voice note is still the latest message of the conversation → let the AI step answer its text. */
async function answerVoiceNote(ownerId: string, msg: { id: string; instance_id: string | null; contact_id: string | null; created_at: string }) {
  if (!msg.instance_id || !msg.contact_id) return
  if (Date.now() - Date.parse(msg.created_at) > 30 * 60_000) return
  const db = supabaseAdmin()
  const { data: latest } = await db.from('messages').select('id').eq('user_id', ownerId).eq('contact_id', msg.contact_id).eq('instance_id', msg.instance_id)
    .order('created_at', { ascending: false }).limit(1)
  if ((latest?.[0] as { id?: string } | undefined)?.id !== msg.id) return
  const [{ data: ann }, { data: contact }, { data: inst }] = await Promise.all([
    db.from('ai_message_annotations').select('transcript').eq('message_id', msg.id).maybeSingle(),
    db.from('contacts').select('phone, name').eq('id', msg.contact_id).eq('user_id', ownerId).maybeSingle(),
    db.from('whatsapp_instances').select('*').eq('id', msg.instance_id).eq('user_id', ownerId).maybeSingle(),
  ])
  const text = String((ann as { transcript?: string } | null)?.transcript || '').trim()
  const c = contact as { phone: string; name: string | null } | null
  if (!text || !c || !inst) return
  const { loadInstanceAISettings, processAIReply } = await import('@/lib/ai-engine')
  const aiSettings = await loadInstanceAISettings(ownerId, msg.instance_id)
  if (!aiSettings?.is_enabled) return
  await processAIReply({
    userId: ownerId, instanceId: msg.instance_id, instance: inst as Record<string, unknown>, from: waAddress(c.phone),
    message: text, contactName: c.name || undefined, contactId: msg.contact_id, deadline: aiDeadline(), allowQueue: true, repliedSinceSkip: msg.created_at, settings: aiSettings,
  })
}
