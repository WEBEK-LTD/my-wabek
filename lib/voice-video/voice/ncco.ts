// Vonage Voice API NCCO builder (pure). https://developer.vonage.com/en/voice/voice-api/ncco-reference
// verify: field names of talk / input / connect / record against the current reference.
export type NccoAction = Record<string, unknown>

export const talk = (text: string, language: string, style = 0, bargeIn = false): NccoAction =>
  ({ action: 'talk', text: text.slice(0, 1500), language, style, bargeIn })

export const stream = (url: string): NccoAction => ({ action: 'stream', streamUrl: [url] })

export const speechInput = (eventUrl: string, language: string, opts: { endOnSilence?: number; maxDuration?: number; context?: string[] } = {}): NccoAction => ({
  action: 'input',
  type: ['speech'],
  eventUrl: [eventUrl],
  eventMethod: 'POST',
  speech: {
    language,
    endOnSilence: opts.endOnSilence ?? 1.2,
    maxDuration: opts.maxDuration ?? 30,
    ...(opts.context?.length ? { context: opts.context.slice(0, 50) } : {}),
  },
})

export const connectPhone = (number: string, from: string, eventUrl: string, timeout = 25): NccoAction => ({
  action: 'connect',
  from: from.replace(/^\+/, ''),
  timeout,
  eventType: 'synchronous',
  eventUrl: [eventUrl],
  endpoint: [{ type: 'phone', number: number.replace(/^\+/, '') }],
})

export const recordCall = (eventUrl: string): NccoAction =>
  ({ action: 'record', eventUrl: [eventUrl], eventMethod: 'POST', format: 'mp3', split: 'conversation', channels: 1, beepStart: false })

export const recordVoicemail = (eventUrl: string, maxSeconds: number): NccoAction =>
  ({ action: 'record', eventUrl: [eventUrl], eventMethod: 'POST', format: 'mp3', endOnSilence: 5, timeOut: Math.max(10, Math.min(300, maxSeconds)), beepStart: true })

export const websocketConnect = (uri: string, from: string, headers: Record<string, string>): NccoAction => ({
  action: 'connect',
  from: from.replace(/^\+/, ''),
  endpoint: [{ type: 'websocket', uri, 'content-type': 'audio/l16;rate=16000', headers }],
})
