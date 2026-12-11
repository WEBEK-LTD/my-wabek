// Speech output for the webhook (gather) mode: the provider's own voices, or
// ElevenLabs with the account's key — the audio is cached in the private
// crm-files bucket (<owner>/voicetts/<hash>.mp3) and played from a signed URL.
// verify: https://elevenlabs.io/docs/api-reference/text-to-speech/convert
import { createHash } from 'crypto'
import { uploadCrmFile, signedCrmUrl } from '@/lib/crm-support/crm-storage'
import { twilioVoice, VONAGE_TALK, type CallLanguage } from './languages'
import type { Speech } from './twiml'

export const ELEVENLABS_MODEL = 'eleven_flash_v2_5' // low latency, multilingual (ar, tr, en, fr) — verify

export async function elevenLabsAudio(apiKey: string, voiceId: string, text: string, format: 'mp3_22050_32' | 'ulaw_8000' | 'pcm_16000' = 'mp3_22050_32', timeoutMs = 6000): Promise<Buffer | null> {
  if (!/^[A-Za-z0-9]{8,40}$/.test(voiceId)) return null
  try {
    const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voiceId}?output_format=${format}`, {
      method: 'POST',
      headers: { 'xi-api-key': apiKey, 'content-type': 'application/json', accept: 'audio/mpeg' },
      body: JSON.stringify({ text: text.slice(0, 1500), model_id: ELEVENLABS_MODEL }),
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!r.ok) return null
    return Buffer.from(await r.arrayBuffer())
  } catch { return null }
}

export interface SpeakOpts { ownerId: string; lang: CallLanguage; voice: string | null; elevenlabs: { apiKey: string; voiceId: string } | null }

/** Twilio <Say>/<Play> for a line; ElevenLabs when set up, else (or on any failure) the provider voice. */
export async function twilioSpeech(o: SpeakOpts, text: string): Promise<Speech> {
  if (o.elevenlabs) {
    const url = await cachedAudio(o.ownerId, o.elevenlabs, text)
    if (url) return { audioUrl: url }
  }
  const v = twilioVoice(o.lang, o.voice)
  return { text, voice: v.id, language: v.sayLanguage }
}

/** Vonage: talk action, or a stream action playing the ElevenLabs audio. */
export async function vonageSpeech(o: SpeakOpts, text: string): Promise<{ audioUrl: string } | { text: string; language: string; style: number }> {
  if (o.elevenlabs) {
    const url = await cachedAudio(o.ownerId, o.elevenlabs, text)
    if (url) return { audioUrl: url }
  }
  return { text, ...VONAGE_TALK[o.lang] }
}

async function cachedAudio(ownerId: string, el: { apiKey: string; voiceId: string }, text: string): Promise<string | null> {
  const hash = createHash('sha256').update(`${el.voiceId}|${ELEVENLABS_MODEL}|${text}`).digest('hex').slice(0, 40)
  const path = `${ownerId}/voicetts/${hash}.mp3`
  const existing = await signedCrmUrl(path, 900).catch(() => null)
  if (existing && await exists(existing)) return existing
  const audio = await elevenLabsAudio(el.apiKey, el.voiceId, text)
  if (!audio) return null
  if (!(await uploadCrmFile(path, audio, 'audio/mpeg', { upsert: true }))) return null
  return signedCrmUrl(path, 900)
}

async function exists(url: string): Promise<boolean> {
  try { const r = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(2500) }); return r.ok } catch { return false }
}
