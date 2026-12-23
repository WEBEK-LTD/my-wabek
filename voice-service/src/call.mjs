// One live phone call: telephony audio ⇄ Deepgram (speech-to-text) ⇄ WABEK app
// (decisions) ⇄ ElevenLabs (text-to-speech). Barge-in: when the caller starts
// talking while the bot speaks, the bot's audio is cleared.
import WebSocket from 'ws'
import { FORMATS, frames, deepgramUrl } from './audio.mjs'

export const SILENCE_MS = 9000

export class CallSession {
  /**
   * @param {{ app: ReturnType<import('./app-api.mjs').appClient>, kind: 'twilio'|'vonage', adapter: { sendAudio(b: Buffer): void, clear(): void, mark(name: string): void, close(): void }, log?: (...a: unknown[]) => void, fetchImpl?: typeof fetch, WS?: typeof WebSocket }} o
   */
  constructor(o) {
    this.app = o.app; this.kind = o.kind; this.adapter = o.adapter; this.log = o.log || (() => {})
    this.fetch = o.fetchImpl || fetch; this.WS = o.WS || WebSocket
    this.silenceMs = o.silenceMs || SILENCE_MS
    this.fmt = FORMATS[o.kind]
    this.callId = null; this.cfg = null; this.dg = null
    this.finals = []; this.busy = false; this.pending = ''
    this.speaking = null // { id, abort, until }
    this.closed = false; this.endAfterSpeech = false
    this.timers = new Set(); this.silenceTimer = null; this.rest = Buffer.alloc(0)
  }

  async start(callId) {
    this.callId = callId
    const s = await this.app.session(callId)
    if (!s.ok) { this.log('session refused', s.status, s.data?.error); return this.close() }
    this.cfg = s.data
    this.openDeepgram()
    this.later(() => this.close(), (Number(this.cfg.max_seconds) || 600) * 1000 + 20000)
    this.armSilence()
  }

  openDeepgram() {
    const url = deepgramUrl(this.fmt.deepgram, this.cfg.stt.language, this.cfg.stt.model)
    const dg = new this.WS(url, { headers: { Authorization: `Token ${this.cfg.stt.api_key}` } })
    this.dg = dg
    dg.on('message', raw => { try { this.onDeepgram(JSON.parse(String(raw))) } catch { /* ignore */ } })
    dg.on('error', e => this.log('deepgram error', e?.message))
    dg.on('close', () => { if (!this.closed) this.log('deepgram closed') })
    // Deepgram closes idle streams; keep it alive.
    const ka = setInterval(() => { if (dg.readyState === 1) dg.send(JSON.stringify({ type: 'KeepAlive' })) }, 8000)
    this.timers.add(ka)
  }

  onAudio(buf) {
    if (this.closed || !this.dg || this.dg.readyState !== 1) return
    this.dg.send(buf)
  }

  onDeepgram(m) {
    // A sound: maybe a word follows, so wait a little longer, but only once. Noise (a street, a TV) never becomes a word.
    if (m.type === 'SpeechStarted') { if (this.silenceTimer && !this.waited) { this.armSilence(); this.waited = true } return }
    if (m.type === 'UtteranceEnd') { this.flushUtterance(); this.listenAgain(); return }
    if (m.type !== 'Results') return
    const text = String(m.channel?.alternatives?.[0]?.transcript || '').trim()
    if (text && this.speaking && text.length > 2) this.bargeIn()
    if (!text) { if (m.speech_final) { this.flushUtterance(); this.listenAgain() } return }
    this.disarmSilence()
    if (m.is_final) this.finals.push(text)
    if (m.speech_final) this.flushUtterance()
  }

  /** What sounded like words turned out to be none: the silence timer starts again, or the caller would wait forever. */
  listenAgain() {
    if (!this.closed && !this.busy && !this.speaking && !this.silenceTimer) this.armSilence()
  }

  flushUtterance() {
    const text = this.finals.join(' ').trim()
    this.finals = []
    if (!text) return
    if (this.busy) { this.pending = `${this.pending} ${text}`.trim(); return }
    void this.turn(text)
  }

  async turn(text) {
    this.busy = true
    try {
      const r = await this.app.turn(this.callId, text)
      if (!r.ok) { this.log('turn failed', r.status); this.endAfterSpeech = true; return this.close() }
      await this.handleReply(r.data)
    } finally {
      this.busy = false
      if (this.pending && !this.closed) { const p = this.pending; this.pending = ''; void this.turn(p) }
    }
  }

  async handleReply(d) {
    if (d.next === 'stop') return this.close() // the provider took the call back (forwarding)
    if (d.next === 'end') this.endAfterSpeech = true
    if (d.say) await this.speak(d.say)
    else if (this.endAfterSpeech) this.close()
  }

  async speak(text) {
    if (this.closed) return
    const id = `s${Date.now()}`
    const abort = new AbortController()
    this.speaking = { id, abort }
    let bytes = 0
    try {
      const url = `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(this.cfg.tts.voice_id)}/stream?output_format=${this.fmt.elevenlabs}`
      const r = await this.fetch(url, {
        method: 'POST', signal: abort.signal,
        headers: { 'xi-api-key': this.cfg.tts.api_key, 'content-type': 'application/json' },
        body: JSON.stringify({ text, model_id: this.cfg.tts.model }),
      })
      if (!r.ok || !r.body) throw new Error(`tts ${r.status}`)
      for await (const chunk of r.body) {
        if (abort.signal.aborted || this.closed) return
        const buf = Buffer.concat([this.rest, Buffer.from(chunk)])
        const f = frames(buf, this.fmt.frameBytes)
        this.rest = f.rest
        for (const fr of f.frames) { this.adapter.sendAudio(fr); bytes += fr.length }
      }
    } catch (e) {
      if (!abort.signal.aborted) this.log('speak failed', e?.message)
    }
    if (abort.signal.aborted || this.closed) return
    this.rest = Buffer.alloc(0)
    this.adapter.mark(id)
    // Vonage has no playback marks: estimate the end from the audio length.
    if (this.kind === 'vonage') {
      const ms = (bytes / (this.fmt.deepgram.sample_rate * 2)) * 1000
      this.later(() => this.onMark(id), ms + 300)
    }
  }

  onMark(name) {
    if (!this.speaking || this.speaking.id !== name) return
    this.speaking = null
    if (this.endAfterSpeech) return this.close()
    this.armSilence()
  }

  bargeIn() {
    if (!this.speaking) return
    this.speaking.abort.abort()
    this.speaking = null
    this.rest = Buffer.alloc(0)
    this.adapter.clear()
  }

  armSilence() {
    this.disarmSilence()
    this.waited = false
    this.silenceTimer = setTimeout(async () => {
      this.silenceTimer = null
      if (this.closed || this.busy || this.speaking) return
      this.busy = true
      try {
        const r = await this.app.silence(this.callId)
        if (r.ok) await this.handleReply(r.data)
        else this.close()
      } finally { this.busy = false }
    }, this.silenceMs)
  }

  disarmSilence() { if (this.silenceTimer) clearTimeout(this.silenceTimer); this.silenceTimer = null }

  later(fn, ms) { const t = setTimeout(fn, ms); this.timers.add(t); return t }

  close() {
    if (this.closed) return
    this.closed = true
    this.disarmSilence()
    for (const t of this.timers) { clearTimeout(t); clearInterval(t) }
    if (this.speaking) this.speaking.abort.abort()
    try { if (this.dg && this.dg.readyState === 1) this.dg.send(JSON.stringify({ type: 'CloseStream' })) } catch { /* ignore */ }
    try { this.dg?.close() } catch { /* ignore */ }
    if (this.callId) void this.app.end(this.callId).catch(() => {})
    try { this.adapter.close() } catch { /* ignore */ }
  }
}
