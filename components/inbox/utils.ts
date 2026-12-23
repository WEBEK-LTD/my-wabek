import { isToday, isYesterday } from 'date-fns'
import { localeFor } from '@/lib/i18n-local'
import type { MessageKey as InboxCopyKey } from '@/locales/dashboard/inbox'
import { isExtraChannel } from '@/lib/channels/types'
import { errorFromMeta, failureReason } from '@/lib/message-logs/reasons'
import { sendErrorText } from '@/lib/send-error-text'

type C = (k: InboxCopyKey, v?: Record<string, string | number>) => string

export const MEDIA_PLACEHOLDER = /^\[(image|video|audio|document|sticker|ptt)\]$/
/** WhatsApp gave no content for this message (a kind it does not pass on). */
export const isUnsupported = (msg: any): boolean => msg?.content === '[unsupported]'

/** List / bubble time: HH:mm today, "Yesterday", otherwise a short date. */
export function formatTime(d: string | number | Date | null | undefined, lang: string, c: C): string {
  if (!d) return ''
  const date = new Date(d)
  if (Number.isNaN(date.getTime())) return ''
  if (isToday(date)) return new Intl.DateTimeFormat(localeFor(lang), { hour: '2-digit', minute: '2-digit', hour12: false }).format(date)
  if (isYesterday(date)) return c('yesterday')
  return new Intl.DateTimeFormat(localeFor(lang), { day: 'numeric', month: 'short' }).format(date)
}

export function clockTime(d: string | Date, lang: string): string {
  return new Intl.DateTimeFormat(localeFor(lang), { hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(d))
}

/** Day separator label. */
export function dayLabel(d: string | Date, lang: string, c: C): string {
  const date = new Date(d)
  if (isToday(date)) return c('today')
  if (isYesterday(date)) return c('yesterday')
  return new Intl.DateTimeFormat(localeFor(lang), { weekday: 'long', day: 'numeric', month: 'long', year: date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' }).format(date)
}

export function dateTime(d: string | null | undefined, lang: string): string {
  if (!d) return '—'
  return new Intl.DateTimeFormat(localeFor(lang), { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(d))
}

export function formatBytes(bytes: number): string {
  if (!bytes) return ''
  const units = ['B', 'KB', 'MB', 'GB']
  let i = 0
  let n = bytes
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++ }
  return `${n.toFixed(n < 10 && i > 0 ? 1 : 0)} ${units[i]}`
}

/** A name or phone number inside a sentence: keeps its own writing direction. */
export const isolate = (s: string): string => `\u2068${s}\u2069`

/** Short preview of a message for the conversation list. */
export function previewText(msg: any, c: C): string {
  if (!msg) return c('no_messages_yet')
  if (isUnsupported(msg)) return c('media_unsupported')
  const content = typeof msg.content === 'string' ? msg.content : ''
  const mediaKey = `media_${msg.type}` as InboxCopyKey
  const isMedia = ['image', 'video', 'audio', 'ptt', 'document', 'sticker'].includes(msg.type)
  if (isMedia && (!content || MEDIA_PLACEHOLDER.test(content))) return c(mediaKey)
  if (!content) return isMedia ? c(mediaKey) : c('no_messages_yet')
  return content
}

const DAY = 24 * 60 * 60 * 1000

export type WindowState =
  | { kind: 'na' }                      // WA Web numbers: no 24h rule
  | { kind: 'open'; msLeft: number; lastInbound: string }
  | { kind: 'closed'; lastInbound: string | null }

/**
 * 24-hour customer-service window for THIS number (instance): opened only by
 * the customer's own messages to it. Based on the loaded messages.
 */
export function windowState(messages: any[], instance: { id?: string; instance_type?: string | null; type?: string | null } | null | undefined): WindowState {
  const kind = instance?.instance_type || instance?.type
  if (kind === 'wa_web') return { kind: 'na' }
  let last: string | null = null
  for (const m of messages) {
    if (m.direction !== 'inbound') continue
    if (instance?.id && m.instance_id && m.instance_id !== instance.id) continue
    if (!last || new Date(m.created_at) > new Date(last)) last = m.created_at
  }
  if (!last) return { kind: 'closed', lastInbound: null }
  const left = DAY - (Date.now() - new Date(last).getTime())
  return left > 0 ? { kind: 'open', msLeft: left, lastInbound: last } : { kind: 'closed', lastInbound: last }
}

export function isAiMessage(m: any): boolean {
  return m?.type === 'ai_reply' || m?.meta?.source === 'ai_assistant'
}

const ERROR_CODES: Record<string, InboxCopyKey> = {
  templates_cloud_only: 'err_templates_cloud_only',
  template_not_approved: 'err_template_not_approved',
  template_incomplete: 'err_template_changed',
  template_unsupported: 'err_template_changed',
  invalid_media: 'tpl_https_only',
  no_inbound: 'err_no_inbound',
  opted_out: 'err_blocked',
  blocked: 'err_blocked',
  plan_limit: 'err_plan_limit',
}

const SEND_FAILED: InboxCopyKey[] = ['send_failed', 'attachment_failed', 'tpl_send_failed']

/** Why WhatsApp or this server did not send a message, in the language of the page. */
export function sendFailureText(code: unknown, message: unknown, c: C, lang: string): string {
  const reason = failureReason(code, message)
  // The shared text sends people to the settings for a template; here the button is next to the box.
  if (reason === 'outside_window') return c('err_131047')
  return sendErrorText(failureReason(code) !== 'unknown' ? code : message || code, lang)
}

/** Text under a message that was not delivered; '' when nothing is known. */
export function messageFailure(msg: any, c: C, lang: string, channelText: (detail: string) => string): string {
  if (msg._error) return msg._error
  const { code, message } = errorFromMeta(msg.meta)
  if (!code && !message) return ''
  return isExtraChannel(msg.channel) ? channelText((message || code || '').slice(0, 160)) : sendFailureText(code, message, c, lang)
}

/**
 * Localized text for a failed inbox API call: known error codes and HTTP
 * statuses are translated, a failed send says why; otherwise the server's
 * (English) message is shown only in the English UI and other languages get
 * the translated fallback.
 */
export function apiErrorText(e: any, c: C, lang: string, fallback: InboxCopyKey): string {
  const data = e?.response?.data ?? e
  const code = typeof data?.code === 'string' ? data.code : ''
  if (code && ERROR_CODES[code]) return c(ERROR_CODES[code])
  if (e?.response?.status === 429) return c('err_rate_limit')
  const raw = typeof data?.error === 'string' ? data.error : ''
  if (raw && SEND_FAILED.includes(fallback)) return sendFailureText(code, raw, c, lang)
  return lang === 'en' && raw ? raw : c(fallback)
}
