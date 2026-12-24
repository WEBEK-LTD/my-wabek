// Vonage Voice API transport: answer / event webhooks, NCCO out (JSON).
//   GET|POST /api/voice/vonage/{token}/answer     Answer URL of the Vonage application
//   POST     /api/voice/vonage/{token}/input      speech input result
//   POST     /api/voice/vonage/{token}/dial       connect (forward) result
//   POST     /api/voice/vonage/{token}/voicemail  voicemail record result
//   POST     /api/voice/vonage/{token}/recording  call recording ready
//   POST     /api/voice/vonage/{token}/event      Event URL (call status)
// The webhook token in the URL is a 192-bit secret; when the account saved a
// signature secret, signed webhooks are also required. verify: payload fields.
import type { NextApiRequest } from 'next'
import { appBaseUrl } from '@/lib/email'
import { getCredential, type DB } from '../server'
import { voiceServiceConfig } from '../service-auth'
import { vonageSignatureValid, type VonageCreds } from './telephony'
import { talk, speechInput, connectPhone, recordCall, recordVoicemail, stream, websocketConnect, type NccoAction } from './ncco'
import { vonageSpeech } from './tts'
import {
  numberByToken, beginCall, callByProviderId, callerSaid, callerSilent, dialFinished, voicemailLeft, callEnded, recordingReady,
  speakOpts, callLang, type TurnResult,
} from './engine'
import { VONAGE_TALK, spokenLang } from './languages'
import { ctext } from '../texts'
import type { NumberRow } from './types'

export const VONAGE_EVENTS = ['answer', 'input', 'dial', 'voicemail', 'recording', 'event'] as const
export type VonageEvent = (typeof VONAGE_EVENTS)[number]
export const vonageUrl = (token: string, event: VonageEvent) => `${appBaseUrl()}/api/voice/vonage/${token}/${event}`

export type VonageOut = { status: number; ncco?: NccoAction[] }

export async function handleVonage(db: DB, req: NextApiRequest, rawBody: string, token: string, event: VonageEvent): Promise<VonageOut> {
  const n = await numberByToken(db, token)
  if (!n || n.provider !== 'vonage') return { status: 404 }
  const creds = (await getCredential(db, n.user_id, 'vonage')) as VonageCreds | null
  if (!creds) return { status: 403 }
  if (creds.signature_secret && !(await vonageSignatureValid(creds.signature_secret, req.headers.authorization, rawBody))) return { status: 403 }
  let body: Record<string, any> = {}
  try { body = rawBody ? JSON.parse(rawBody) : {} } catch { body = {} }
  const q = req.query as Record<string, string>
  const conv = String(body.conversation_uuid || q.conversation_uuid || '')
  const say = await speakOpts(db, n)
  const lang = callLang(n)
  const spoken = async (text: string, bargeIn = false): Promise<NccoAction> => {
    const s = await vonageSpeech(say, text)
    return 'audioUrl' in s ? stream(s.audioUrl) : talk(s.text, s.language, s.style, bargeIn)
  }
  const listen = () => speechInput(vonageUrl(token, 'input'), lang, { context: n.business_name ? [n.business_name] : [] })

  switch (event) {
    case 'answer': {
      const from = String(body.from || q.from || '')
      const b = await beginCall(db, n, { provider: 'vonage', providerCallId: conv, from: from ? `+${from.replace(/^\+/, '')}` : '', to: String(body.to || q.to || '') })
      if (!b.existing) await db.from('voice_calls').update({ state: { ...b.call.state, leg_uuid: String(body.uuid || q.uuid || '') } }).eq('id', b.call.id)
      const o = b.opening
      const rec = n.record_calls && o.kind === 'bot' ? [recordCall(vonageUrl(token, 'recording'))] : []
      if (o.kind === 'unavailable') return { status: 200, ncco: [await spoken(b.line), ...(o.forward ? [connectPhone(o.forward, n.phone_number, vonageUrl(token, 'dial'))] : [])] }
      if (o.kind === 'forward') return { status: 200, ncco: [await spoken(b.line), connectPhone(o.to, n.phone_number, vonageUrl(token, 'dial'))] }
      if (o.kind === 'voicemail') return { status: 200, ncco: [await spoken(b.line), recordVoicemail(vonageUrl(token, 'voicemail'), 120)] }
      const svc = await voiceServiceConfig()
      if (n.mode === 'stream' && svc) return { status: 200, ncco: [await spoken(b.line), ...rec, websocketConnect(`${svc.wsUrl}/vonage`, n.phone_number, { call_id: b.call.id })] }
      // Disclosure first (no barge-in), then the recording starts.
      return { status: 200, ncco: [await spoken(b.line), ...rec, listen()] }
    }
    case 'input': {
      const call = await callByProviderId(db, 'vonage', conv)
      if (!call) return { status: 200, ncco: [] }
      const text = String(body?.speech?.results?.[0]?.text || '').trim()
      const r = text ? await callerSaid(db, n, call, text) : await callerSilent(db, n, call)
      return { status: 200, ncco: await turnNcco(r, n, token, spoken, listen) }
    }
    case 'dial': {
      const call = await callByProviderId(db, 'vonage', conv)
      const st = String(body.status || '')
      if (!call || ['started', 'ringing', 'answered'].includes(st)) return { status: 200, ncco: [] }
      const d = await dialFinished(db, n, call, st === 'completed' ? 'completed' : st)
      return { status: 200, ncco: d.answered ? [] : d.listen ? [await spoken(d.say, true), listen()] : [await spoken(d.say)] }
    }
    case 'voicemail': {
      const call = await callByProviderId(db, 'vonage', conv)
      if (call && body.recording_url) await voicemailLeft(db, n, call, { sid: body.recording_uuid, url: body.recording_url, seconds: secondsBetween(body.start_time, body.end_time) })
      return { status: 200, ncco: [await spoken(ctext(spokenLang(lang), 'voicemail_thanks'))] }
    }
    case 'recording': {
      if (body.recording_url) await recordingReady(db, 'vonage', conv, { sid: body.recording_uuid, url: body.recording_url, seconds: secondsBetween(body.start_time, body.end_time) })
      return { status: 204 }
    }
    case 'event': {
      const st = String(body.status || '')
      if (['completed', 'failed', 'rejected', 'busy', 'timeout', 'cancelled', 'unanswered'].includes(st)) {
        await callEnded(db, 'vonage', conv, { seconds: body.duration === undefined ? null : Number(body.duration), failed: st !== 'completed' })
      }
      return { status: 204 }
    }
  }
}

const secondsBetween = (a: unknown, b: unknown) => {
  const s = Date.parse(String(a || '')), e = Date.parse(String(b || ''))
  return Number.isFinite(s) && Number.isFinite(e) && e > s ? Math.round((e - s) / 1000) : null
}

async function turnNcco(r: TurnResult, n: NumberRow, token: string, spoken: (t: string, b?: boolean) => Promise<NccoAction>, listen: () => NccoAction): Promise<NccoAction[]> {
  if (r.next === 'listen') return [await spoken(r.say, true), listen()]
  if (r.next === 'end') return [await spoken(r.say)]
  if (r.plan.kind === 'forward') return [await spoken(r.say), connectPhone(r.plan.to, n.phone_number, vonageUrl(token, 'dial'))]
  return [await spoken(r.say)]
}

/** NCCO that forwards a running stream call to the team (real-time service handoff). */
export function forwardNcco(n: NumberRow, token: string, say: string, to: string | null): NccoAction[] {
  const t = VONAGE_TALK[callLang(n)]
  return [talk(say, t.language, t.style), ...(to ? [connectPhone(to, n.phone_number, vonageUrl(token, 'dial'))] : [])]
}
