// Audio framing for the two telephony WebSocket protocols (pure).
//   Twilio Media Streams: μ-law 8 kHz mono, base64 JSON "media" events, 20 ms = 160 bytes.
//   Vonage WebSocket:      16-bit linear PCM 16 kHz mono binary frames, 20 ms = 640 bytes.
export const FORMATS = {
  twilio: { deepgram: { encoding: 'mulaw', sample_rate: 8000 }, elevenlabs: 'ulaw_8000', frameBytes: 160 },
  vonage: { deepgram: { encoding: 'linear16', sample_rate: 16000 }, elevenlabs: 'pcm_16000', frameBytes: 640 },
}

/** Splits a buffer into fixed frames; the remainder is returned to be prefixed to the next chunk. */
export function frames(buf, size) {
  const out = []
  let i = 0
  for (; i + size <= buf.length; i += size) out.push(buf.subarray(i, i + size))
  return { frames: out, rest: buf.subarray(i) }
}

export const twilioMedia = (streamSid, chunk) => JSON.stringify({ event: 'media', streamSid, media: { payload: chunk.toString('base64') } })
export const twilioMark = (streamSid, name) => JSON.stringify({ event: 'mark', streamSid, mark: { name } })
export const twilioClear = streamSid => JSON.stringify({ event: 'clear', streamSid })

/** Deepgram live URL. verify: https://developers.deepgram.com/reference/speech-to-text-api/listen-streaming */
export function deepgramUrl(fmt, language, model) {
  const q = new URLSearchParams({
    encoding: fmt.encoding, sample_rate: String(fmt.sample_rate), channels: '1', language, model: model || 'nova-3',
    interim_results: 'true', endpointing: '400', utterance_end_ms: '1200', smart_format: 'true', vad_events: 'true',
  })
  return `wss://api.deepgram.com/v1/listen?${q}`
}
