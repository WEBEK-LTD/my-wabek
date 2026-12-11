// Internal API for the real-time voice-service (Twilio Media Streams / Vonage
// WebSocket). The service does audio only (speech-to-text, text-to-speech,
// barge-in); every decision stays here through the same engine as the webhook
// mode. Requests are signed with VOICE_SERVICE_SECRET (./service-auth.ts).
//   POST /api/voice/internal/session  {call_id}        → config for the stream
//   POST /api/voice/internal/turn     {call_id, text}  → {say, next}
//   POST /api/voice/internal/silence  {call_id}        → {say, next}
//   POST /api/voice/internal/end      {call_id}        (stream closed)
import { getCredential, type DB } from '../server'
import { callerSaid, callerSilent, callLang, callEnded } from './engine'
import { DEEPGRAM_LANGUAGE } from './languages'
import { ELEVENLABS_MODEL } from './tts'
import { twilioUpdateCall, vonageTransfer, type TwilioCreds, type VonageCreds } from './telephony'
import { forwardTwiml } from './twilio-handler'
import { forwardNcco } from './vonage-handler'
import { elapsedSeconds } from './rules'
import type { CallRow, NumberRow } from './types'

export const STREAM_ACTIONS = ['session', 'turn', 'silence', 'end'] as const
export type StreamAction = (typeof STREAM_ACTIONS)[number]

async function load(db: DB, callId: string): Promise<{ call: CallRow; n: NumberRow } | null> {
  if (!/^[0-9a-f-]{36}$/i.test(callId)) return null
  const { data: call } = await db.from('voice_calls').select('*').eq('id', callId).maybeSingle()
  if (!call || !(call as CallRow).number_id) return null
  const { data: n } = await db.from('voice_numbers').select('*').eq('id', (call as CallRow).number_id).maybeSingle()
  return n ? { call: call as CallRow, n: n as NumberRow } : null
}

export async function handleStream(db: DB, action: StreamAction, body: Record<string, unknown>): Promise<{ status: number; json: Record<string, unknown> }> {
  const x = await load(db, String(body.call_id || ''))
  if (!x) return { status: 404, json: { error: 'not_found' } }
  const { call, n } = x
  if (call.status !== 'in_progress' && action !== 'end') return { status: 409, json: { error: 'call_over', next: 'end' } }

  if (action === 'session') {
    const [dg, el] = await Promise.all([getCredential(db, n.user_id, 'deepgram'), getCredential(db, n.user_id, 'elevenlabs')])
    if (!dg?.api_key || !el?.api_key || !n.elevenlabs_voice_id) return { status: 412, json: { error: 'stream_keys_missing' } }
    const left = Number(call.state?.minutes_left_at_start ?? Infinity)
    const maxSeconds = Math.max(30, Math.min(n.max_call_minutes * 60, Number.isFinite(left) ? left * 60 : Infinity) - elapsedSeconds(call.started_at))
    return {
      status: 200,
      json: {
        provider: call.provider, language: callLang(n), max_seconds: maxSeconds,
        stt: { provider: 'deepgram', api_key: dg.api_key, language: DEEPGRAM_LANGUAGE[callLang(n)], model: 'nova-3' }, // verify: model per language
        tts: { provider: 'elevenlabs', api_key: el.api_key, voice_id: n.elevenlabs_voice_id, model: ELEVENLABS_MODEL },
      },
    }
  }
  if (action === 'end') {
    await callEnded(db, call.provider, call.provider_call_id, { seconds: null })
    return { status: 200, json: { ok: true } }
  }
  const text = String(body.text || '').trim().slice(0, 2000)
  const r = action === 'turn' && text ? await callerSaid(db, n, call, text) : await callerSilent(db, n, call)
  if (r.next === 'handoff') {
    // The provider takes the call back from the stream: forward or say goodbye.
    const to = r.plan.kind === 'forward' ? r.plan.to : null
    let moved = false
    if (call.provider === 'twilio') {
      const c = (await getCredential(db, n.user_id, 'twilio')) as TwilioCreds | null
      if (c) moved = await twilioUpdateCall(c, call.provider_call_id, forwardTwiml(n, n.webhook_token, r.say, to))
    } else {
      const c = (await getCredential(db, n.user_id, 'vonage')) as VonageCreds | null
      const leg = String(call.state?.leg_uuid || '')
      if (c && leg) moved = await vonageTransfer(c, leg, forwardNcco(n, n.webhook_token, r.say, to))
    }
    return { status: 200, json: { next: moved ? 'stop' : 'end', say: moved ? '' : r.say } }
  }
  return { status: 200, json: { next: r.next, say: r.say } }
}
