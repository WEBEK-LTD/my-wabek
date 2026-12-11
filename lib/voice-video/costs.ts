// Cost estimates shown before the account enables a provider-backed feature
// (pure). The prices are the providers' public list prices (USD) used as
// defaults; every rate can be overridden per account in settings because real
// prices depend on the country of the number, the provider plan and volume.
// The UI always labels these as estimates.
//
// verify: list prices change; re-check before relying on them —
//   Twilio Programmable Voice inbound (local number, US)   https://www.twilio.com/en-us/voice/pricing
//   Twilio <Gather> speech recognition                     https://www.twilio.com/en-us/voice/pricing
//   Twilio call recording                                  https://www.twilio.com/en-us/voice/pricing
//   Vonage Voice API inbound                               https://www.vonage.com/communications-apis/voice/pricing/
//   Deepgram streaming speech-to-text                      https://deepgram.com/pricing
//   ElevenLabs text-to-speech (per 1,000 characters)       https://elevenlabs.io/pricing/api
//   HeyGen API / D-ID API / Synthesia API (per video minute) — plan-dependent

export const RATE_KEYS = [
  'telephony_per_min', 'speech_to_text_per_min', 'tts_per_1k_chars', 'recording_per_min', 'ai_per_min',
  'video_render_per_min', 'video_heygen_per_min', 'video_did_per_min', 'video_synthesia_per_min',
] as const
export type RateKey = (typeof RATE_KEYS)[number]
export type Rates = Record<RateKey, number>

export const DEFAULT_RATES: Rates = {
  telephony_per_min: 0.0085,      // verify: Twilio US local inbound list price; MENA/TR numbers cost more
  speech_to_text_per_min: 0.03,   // verify: Twilio <Gather> speech ($0.02 / 15 s of recognised speech, ~40 % of a call)
  tts_per_1k_chars: 0.18,         // verify: ElevenLabs API overage rate; Twilio <Say> voices are near zero (0 when tts_provider = provider)
  recording_per_min: 0.0025,      // verify: Twilio recording list price
  ai_per_min: 0.002,              // the app's configured AI provider (short prompts, ~3 turns per minute)
  video_render_per_min: 0,        // own overlay render service: no provider fee (server time only)
  video_heygen_per_min: 1.0,      // verify: HeyGen API plan price per generated minute
  video_did_per_min: 0.6,         // verify: D-ID API plan price per generated minute
  video_synthesia_per_min: 1.5,   // verify: Synthesia API plan price per generated minute
}

/** Account overrides (only known keys, finite, 0..1000) on top of the defaults. */
export function mergeRates(over: unknown): Rates {
  const out: Rates = { ...DEFAULT_RATES }
  if (over && typeof over === 'object') {
    for (const k of RATE_KEYS) {
      const v = Number((over as Record<string, unknown>)[k])
      if ((over as Record<string, unknown>)[k] !== undefined && (over as Record<string, unknown>)[k] !== null && Number.isFinite(v) && v >= 0 && v <= 1000) out[k] = v
    }
  }
  return out
}

export const round4 = (n: number) => Math.round(n * 10000) / 10000
export const round2 = (n: number) => Math.round(n * 100) / 100

export interface VoiceCostInput { minutes: number; elevenlabs: boolean; recording: boolean }
export interface CostLine { key: string; amount: number }

/** Spoken bot characters per call minute used for the TTS part (~half of the time the bot talks). */
export const BOT_CHARS_PER_MIN = 450

export function voiceCostPerMinute(r: Rates, o: { elevenlabs: boolean; recording: boolean }): CostLine[] {
  const lines: CostLine[] = [
    { key: 'telephony', amount: r.telephony_per_min },
    { key: 'speech_to_text', amount: r.speech_to_text_per_min },
    { key: 'ai', amount: r.ai_per_min },
  ]
  if (o.elevenlabs) lines.push({ key: 'tts', amount: (r.tts_per_1k_chars * BOT_CHARS_PER_MIN) / 1000 })
  if (o.recording) lines.push({ key: 'recording', amount: r.recording_per_min })
  return lines.map(l => ({ ...l, amount: round4(l.amount) }))
}

export function estimateVoice(r: Rates, i: VoiceCostInput): { perMinute: number; total: number; lines: CostLine[] } {
  const lines = voiceCostPerMinute(r, i)
  const perMinute = round4(lines.reduce((s, l) => s + l.amount, 0))
  const minutes = Math.max(0, i.minutes)
  return { perMinute, total: round2(perMinute * minutes), lines: lines.map(l => ({ ...l, amount: round2(l.amount * minutes) })) }
}

export type VideoProvider = 'render' | 'heygen' | 'did' | 'synthesia'
export const videoRateKey = (p: VideoProvider): RateKey =>
  p === 'heygen' ? 'video_heygen_per_min' : p === 'did' ? 'video_did_per_min' : p === 'synthesia' ? 'video_synthesia_per_min' : 'video_render_per_min'

/** Estimated provider cost of `count` videos of `seconds` each (WhatsApp delivery not included). */
export function estimateVideos(r: Rates, p: VideoProvider, count: number, seconds: number): { perVideo: number; total: number } {
  const perVideo = round4((r[videoRateKey(p)] * Math.max(1, seconds)) / 60)
  return { perVideo, total: round2(perVideo * Math.max(0, count)) }
}

/** Seconds of speech for an avatar script (~2.5 words per second, at least 5 s). */
export function scriptSeconds(script: string): number {
  const words = String(script || '').trim().split(/\s+/).filter(Boolean).length
  return Math.max(5, Math.round(words / 2.5))
}
