// Opt-out / opt-in keyword matching — pure (no I/O), shared by the WhatsApp
// handling in lib/opt-out.ts and the SMS channel (lib/channels/sms-compliance.ts).
// Unit-tested in tests/channels/sms-compliance.test.ts.
//
// The whole message (trimmed, case-insensitive, surrounding punctuation and
// Arabic tatweel ignored) must be a keyword:
//   opt-out: STOP, UNSUBSCRIBE, إلغاء, الغاء, توقف, إيقاف
//   opt-in : START, اشتراك
// SMS adds the carrier-standard keywords (CTIA / Twilio): STOPALL, CANCEL,
// END, QUIT (+ French ARRÊT, Turkish İPTAL) to opt out; UNSTOP, YES to opt in.

export const OPT_OUT_KEYWORDS = ['stop', 'unsubscribe', 'إلغاء', 'الغاء', 'توقف', 'إيقاف']
export const OPT_IN_KEYWORDS = ['start', 'اشتراك']
export const SMS_OPT_OUT_KEYWORDS = ['stopall', 'stop all', 'cancel', 'end', 'quit', 'arrêt', 'arret', 'iptal']
export const SMS_OPT_IN_KEYWORDS = ['unstop', 'yes']

export type OptKeyword = 'opt_out' | 'opt_in'

export function normalizeOptText(text: string): string {
  // Trim, lower-case (Turkish dotted İ → i), drop surrounding punctuation and Arabic tatweel
  return String(text || '').trim().replace(/İ/g, 'i').toLowerCase().replace(/ـ/g, '')
    .replace(/^[\s.!؟?،,]+|[\s.!؟?،,]+$/g, '').replace(/\s+/g, ' ')
}

export function matchOptKeyword(text: unknown, opts: { channel?: 'whatsapp' | 'sms' } = {}): OptKeyword | null {
  if (typeof text !== 'string' || text.length > 40) return null
  const t = normalizeOptText(text)
  if (!t) return null
  if (OPT_OUT_KEYWORDS.includes(t)) return 'opt_out'
  if (OPT_IN_KEYWORDS.includes(t)) return 'opt_in'
  if (opts.channel === 'sms') {
    if (SMS_OPT_OUT_KEYWORDS.includes(t)) return 'opt_out'
    if (SMS_OPT_IN_KEYWORDS.includes(t)) return 'opt_in'
  }
  return null
}

export const isArabicText = (s: string) => /[؀-ۿ]/.test(s)
