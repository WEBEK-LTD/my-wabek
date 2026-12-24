// The error of a WhatsApp send → one sentence for people: what happened and
// what to do. Takes whatever the senders return: a code (outside_window,
// no_instance, wa_web_*, a Meta code) or the text of a check or of Meta.
import { translate } from '@/lib/i18n-local'
import { failureReason } from '@/lib/message-logs/reasons'
import dict from '@/locales/dashboard/send-errors'

export function sendErrorText(error: unknown, lang: string): string {
  const raw = String(error ?? '').trim()
  // Already a reason of the dictionary (stored that way, or "stale").
  if (Object.prototype.hasOwnProperty.call(dict.en, raw)) return translate(dict, lang, raw as keyof typeof dict.en)
  const reason = failureReason(raw, raw)
  const text = translate(dict, lang, reason)
  // Nothing more precise is known: the raw code lets support find the cause.
  return raw && (reason === 'unknown' || reason === 'meta_generic') ? `${text} (${raw.slice(0, 200)})` : text
}
