// Twilio Programmable Voice transport: one webhook per event, TwiML out.
//   POST /api/voice/twilio/{token}/incoming   VoiceUrl of the number
//   POST /api/voice/twilio/{token}/begin      after the disclosure (starts the recording)
//   POST /api/voice/twilio/{token}/gather     <Gather input="speech"> result
//   POST /api/voice/twilio/{token}/dial       <Dial> (forward to the team) result
//   POST /api/voice/twilio/{token}/voicemail  <Record> result
//   POST /api/voice/twilio/{token}/recording  recording status callback
//   POST /api/voice/twilio/{token}/status     call status callback (StatusCallback of the number)
// Every request must carry a valid X-Twilio-Signature for the account's auth token.
import type { NextApiRequest } from 'next'
import { appBaseUrl } from '@/lib/email'
import { getCredential, type DB } from '../server'
import { voiceServiceConfig } from '../service-auth'
import { validTwilioSignature } from './twilio-signature'
import { twilioStartRecording, type TwilioCreds } from './telephony'
import { twiml, type Verb } from './twiml'
import { twilioSpeech } from './tts'
import {
  numberByToken, beginCall, callByProviderId, callerSaid, callerSilent, dialFinished, voicemailLeft, callEnded, recordingReady,
  markRecordingStarted, speakOpts, callLang, type TurnResult,
} from './engine'
import { twilioVoice, spokenLang } from './languages'
import { ctext } from '../texts'
import type { NumberRow } from './types'

export const TWILIO_EVENTS = ['incoming', 'begin', 'gather', 'dial', 'voicemail', 'recording', 'status'] as const
export type TwilioEvent = (typeof TWILIO_EVENTS)[number]

export const twilioUrl = (token: string, event: TwilioEvent) => `${appBaseUrl()}/api/voice/twilio/${token}/${event}`

export function requestUrls(req: NextApiRequest): string[] {
  const path = req.url || ''
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '')
  const proto = String(req.headers['x-forwarded-proto'] || 'https').split(',')[0]
  return Array.from(new Set([`${appBaseUrl()}${path}`, host ? `${proto}://${host}${path}` : ''].filter(Boolean)))
}

export type TwilioOut = { status: number; xml?: string }
const xml = (verbs: Verb[]): TwilioOut => ({ status: 200, xml: twiml(verbs) })
const empty: TwilioOut = { status: 204 }

export async function handleTwilio(db: DB, req: NextApiRequest, token: string, event: TwilioEvent): Promise<TwilioOut> {
  const n = await numberByToken(db, token)
  if (!n || n.provider !== 'twilio') return { status: 404 }
  const creds = (await getCredential(db, n.user_id, 'twilio')) as TwilioCreds | null
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, string>
  if (!creds || !validTwilioSignature(creds.auth_token, String(req.headers['x-twilio-signature'] || ''), requestUrls(req), body)) return { status: 403 }
  if (body.AccountSid && body.AccountSid !== creds.account_sid) return { status: 403 }
  const callSid = String(body.CallSid || '')
  const say = await speakOpts(db, n)
  const speech = (text: string) => twilioSpeech(say, text)
  const lang = callLang(n)
  const gather = async (prompt: string | null): Promise<Verb> => ({ verb: 'gather', action: twilioUrl(token, 'gather'), language: lang, prompt: prompt ? await speech(prompt) : null, timeout: 6, hints: n.business_name || undefined })

  switch (event) {
    case 'incoming': {
      const b = await beginCall(db, n, { provider: 'twilio', providerCallId: callSid, from: String(body.From || ''), to: String(body.To || '') })
      const o = b.opening
      if (o.kind === 'unavailable') {
        return xml([{ verb: 'say', speech: await speech(b.line) }, ...(o.forward ? [dialVerb(n, token, o.forward)] : [{ verb: 'hangup' } as Verb])])
      }
      if (o.kind === 'forward') return xml([{ verb: 'say', speech: await speech(b.line) }, dialVerb(n, token, o.to)])
      if (o.kind === 'voicemail') {
        return xml([{ verb: 'say', speech: await speech(b.line) }, { verb: 'record', action: twilioUrl(token, 'voicemail'), maxLength: 120, recordingStatusCallback: twilioUrl(token, 'recording') }, { verb: 'hangup' }])
      }
      if (n.mode === 'stream') {
        const svc = await voiceServiceConfig()
        if (svc) {
          return xml([{ verb: 'say', speech: await speech(b.line) }, ...(n.record_calls ? [{ verb: 'redirect', url: `${twilioUrl(token, 'begin')}?then=stream` } as Verb] : [streamVerb(svc.wsUrl, b.call.id)])])
        }
      }
      // Disclosure first; the recording (if on) starts only after it was heard.
      return xml([{ verb: 'say', speech: await speech(b.line) }, n.record_calls ? { verb: 'redirect', url: twilioUrl(token, 'begin') } : await gather(null)])
    }
    case 'begin': {
      const call = await callByProviderId(db, 'twilio', callSid)
      if (call && n.record_calls && !call.state?.recording_started) {
        if (await twilioStartRecording(creds, callSid, twilioUrl(token, 'recording'))) await markRecordingStarted(db, call)
      }
      const svc = await voiceServiceConfig()
      if (req.query.then === 'stream' && svc && call) return xml([streamVerb(svc.wsUrl, call.id)])
      return xml([await gather(null)])
    }
    case 'gather': {
      const call = await callByProviderId(db, 'twilio', callSid)
      if (!call) return xml([{ verb: 'hangup' }])
      const text = String(body.SpeechResult || '').trim()
      const r = text ? await callerSaid(db, n, call, text) : await callerSilent(db, n, call)
      return xml(await turnVerbs(r, n, token, speech, gather))
    }
    case 'dial': {
      const call = await callByProviderId(db, 'twilio', callSid)
      if (!call) return xml([{ verb: 'hangup' }])
      const d = await dialFinished(db, n, call, String(body.DialCallStatus || ''))
      return xml(d.answered ? [{ verb: 'hangup' }] : d.listen ? [await gather(d.say)] : [{ verb: 'say', speech: await speech(d.say) }, { verb: 'hangup' }])
    }
    case 'voicemail': {
      const call = await callByProviderId(db, 'twilio', callSid)
      if (call && body.RecordingUrl) await voicemailLeft(db, n, call, { sid: body.RecordingSid, url: body.RecordingUrl, seconds: Number(body.RecordingDuration) || null })
      return xml([{ verb: 'say', speech: await speech(ctext(spokenLang(lang), 'voicemail_thanks')) }, { verb: 'hangup' }])
    }
    case 'recording': {
      if (body.RecordingStatus === 'completed' && body.RecordingUrl) {
        await recordingReady(db, 'twilio', callSid, { sid: body.RecordingSid, url: body.RecordingUrl, seconds: Number(body.RecordingDuration) || null })
      }
      return empty
    }
    case 'status': {
      const st = String(body.CallStatus || '')
      if (['completed', 'busy', 'failed', 'no-answer', 'canceled'].includes(st)) {
        await callEnded(db, 'twilio', callSid, { seconds: body.CallDuration === undefined ? null : Number(body.CallDuration), failed: st === 'failed' })
      }
      return empty
    }
  }
}

function dialVerb(n: NumberRow, token: string, to: string): Verb {
  return { verb: 'dial', number: to, action: twilioUrl(token, 'dial'), callerId: n.phone_number, timeout: 25 }
}

function streamVerb(wsUrl: string, callId: string): Verb {
  return { verb: 'stream', url: `${wsUrl}/twilio`, parameters: { call_id: callId } }
}

async function turnVerbs(r: TurnResult, n: NumberRow, token: string, speech: (t: string) => Promise<import('./twiml').Speech>, gather: (p: string | null) => Promise<Verb>): Promise<Verb[]> {
  if (r.next === 'listen') return [await gather(r.say)]
  if (r.next === 'end') return [{ verb: 'say', speech: await speech(r.say) }, { verb: 'hangup' }]
  if (r.plan.kind === 'forward') return [{ verb: 'say', speech: await speech(r.say) }, dialVerb(n, token, r.plan.to)]
  return [{ verb: 'say', speech: await speech(r.say) }, { verb: 'hangup' }]
}

/** TwiML that forwards a running stream call to the team (used by the real-time service handoff). */
export function forwardTwiml(n: NumberRow, token: string, say: string, to: string | null): string {
  const v = twilioVoice(callLang(n), n.voice)
  const verbs: Verb[] = [{ verb: 'say', speech: { text: say, voice: v.id, language: v.sayLanguage } }]
  verbs.push(to ? dialVerb(n, token, to) : { verb: 'hangup' })
  return twiml(verbs)
}
