// TwiML builder (pure). Only the verbs the bot uses:
// Say, Play, Gather (speech), Dial (Number), Record, Redirect, Hangup, Pause,
// Connect>Stream. https://www.twilio.com/docs/voice/twiml
export const xmlEscape = (s: unknown) => String(s ?? '')
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')

type Attrs = Record<string, string | number | boolean | null | undefined>
const attrs = (a: Attrs) => Object.entries(a).filter(([, v]) => v !== undefined && v !== null && v !== '')
  .map(([k, v]) => ` ${k}="${xmlEscape(v)}"`).join('')

export type Speech = { text: string; voice: string; language: string } | { audioUrl: string }

export type Verb =
  | { verb: 'say'; speech: Speech }
  | { verb: 'gather'; action: string; language: string; prompt?: Speech | null; timeout?: number; speechModel?: string; hints?: string }
  | { verb: 'dial'; number: string; action: string; callerId?: string | null; timeout?: number; record?: boolean }
  | { verb: 'record'; action: string; maxLength: number; recordingStatusCallback?: string }
  | { verb: 'redirect'; url: string }
  | { verb: 'pause'; seconds: number }
  | { verb: 'stream'; url: string; parameters: Record<string, string>; statusCallback?: string }
  | { verb: 'hangup' }

function speechXml(s: Speech): string {
  if ('audioUrl' in s) return `<Play>${xmlEscape(s.audioUrl)}</Play>`
  const text = s.text.trim()
  return text ? `<Say${attrs({ voice: s.voice, language: s.language })}>${xmlEscape(text)}</Say>` : ''
}

function verbXml(v: Verb): string {
  switch (v.verb) {
    case 'say': return speechXml(v.speech)
    case 'gather':
      return `<Gather${attrs({
        input: 'speech', action: v.action, method: 'POST', language: v.language,
        speechTimeout: 'auto', timeout: v.timeout ?? 6, actionOnEmptyResult: 'true',
        speechModel: v.speechModel, hints: v.hints,
      })}>${v.prompt ? speechXml(v.prompt) : ''}</Gather>`
    case 'dial':
      return `<Dial${attrs({ action: v.action, method: 'POST', callerId: v.callerId, timeout: v.timeout ?? 25, record: v.record ? 'record-from-answer' : undefined })}><Number>${xmlEscape(v.number)}</Number></Dial>`
    case 'record':
      return `<Record${attrs({ action: v.action, method: 'POST', maxLength: v.maxLength, playBeep: 'true', recordingStatusCallback: v.recordingStatusCallback, recordingStatusCallbackMethod: v.recordingStatusCallback ? 'POST' : undefined })}/>`
    case 'redirect': return `<Redirect method="POST">${xmlEscape(v.url)}</Redirect>`
    case 'pause': return `<Pause${attrs({ length: Math.max(1, Math.min(10, Math.round(v.seconds))) })}/>`
    case 'stream':
      return `<Connect><Stream${attrs({ url: v.url, statusCallback: v.statusCallback })}>${Object.entries(v.parameters)
        .map(([name, value]) => `<Parameter${attrs({ name, value })}/>`).join('')}</Stream></Connect>`
    case 'hangup': return '<Hangup/>'
  }
}

export function twiml(verbs: Verb[]): string {
  return `<?xml version="1.0" encoding="UTF-8"?><Response>${verbs.map(verbXml).join('')}</Response>`
}
