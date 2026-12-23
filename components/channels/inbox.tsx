// Unified inbox helpers for the live chat (pages/dashboard/chat.tsx): which
// channels are connected, the reply rules of a channel conversation, and the
// composer notice / counter. Pure UI; the server enforces the same rules.
import { useCallback, useId } from 'react'
import { useQuery } from 'react-query'
import axios from 'axios'
import { ClockIcon, EnvelopeIcon, InformationCircleIcon, LinkSlashIcon, NoSymbolIcon } from '@heroicons/react/24/outline'
import { Button, Input } from '@/components/ui'
import { cn } from '@/components/ui/utils'
import { usePermissions } from '@/components/layout/usePermissions'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/channels/inbox'
import { fitText, metaWindow, smsSegments, textApart, textSize } from '@/lib/channels/rules'
import { sendErrorText } from '@/lib/send-error-text'
import { CHANNEL_LIMITS, isExtraChannel, type Channel } from '@/lib/channels/types'

interface InboxChannels { enabled: boolean; accounts: { id: string; channel: Channel; name: string; status: string }[]; limits: typeof CHANNEL_LIMITS }

/** Connected channel accounts (for the filter) + limits; empty when the plan or database has none. */
export function useChannelInbox() {
  const { t, lang } = useT(messages)
  const { data } = useQuery<InboxChannels>('channels-inbox', () => axios.get('/api/channels/inbox').then(r => r.data), { staleTime: 60_000, retry: false })
  const accounts = data?.accounts || []
  const channels = Array.from(new Set(accounts.map(a => a.channel))).filter(c => c !== 'whatsapp') as Channel[]
  /** Why something was not sent: a failed request, or its answer's `text_error`. */
  const sendError = useCallback((e: any): string => {
    const d = e?.response?.data || e || {}
    switch (d.code) {
      case 'outside_window': return t('err_outside_window')
      case 'too_long': return t('err_too_long')
      case 'no_attachments': return t('err_no_attachments')
      case 'opted_out': return t('err_opted_out')
      case 'no_identity': return t('err_no_identity')
      case 'account_disabled': return t('err_account_disabled')
      case 'attachment_failed': return t('err_attachment_failed', { name: String(d.detail || '').slice(0, 80) })
      case 'file_too_large': return t('err_file_too_large', { max: Number(d.detail) || 0 })
      case 'account_suspended': return sendErrorText('account_suspended', lang)
      case 'plan_feature': return t('err_plan')
      case 'provider_error': return t('err_provider', { detail: String(d.detail || '').slice(0, 160) })
      default: return t('err_send')
    }
  }, [t, lang])
  return { enabled: !!data?.enabled, accounts, channels, limits: data?.limits || CHANNEL_LIMITS, sendError }
}

/** The channel decides, not the account: without one (it was removed) the thread must never turn into a WhatsApp chat. */
export const isChannelConv = (conv: any): boolean => isExtraChannel(conv?.channel)

export interface ChannelThreadState {
  channel: Channel | null
  maxText: number
  /** Characters over the limit, and (when it is near) left. */
  over: number
  left: number
  /** A file larger than this cannot be sent here. */
  maxBytes: number
  /** A text with a file goes out as a second message. */
  captionApart: (caption: string) => boolean
  /** Email the customer has not written in yet: `last` = the subject of our own last mail. */
  newThread: { last: string } | null
  /** Meta reply window (Instagram / Messenger). */
  window: { mode: 'standard' | 'human_agent' | 'closed'; msLeft: number } | null
  sms: ReturnType<typeof smsSegments> | null
  /** The channel account was removed: the thread can only be read. */
  disconnected: boolean
  /** Nothing can be sent, files included. */
  closed: boolean
  /** `closed`, or the text is too long. */
  blocked: boolean
  noAttachments: boolean
}

/** Reply rules for the open conversation, from its loaded messages and the draft. */
export function channelThreadState(conv: any, messages: any[], text: string, limits: typeof CHANNEL_LIMITS = CHANNEL_LIMITS): ChannelThreadState {
  if (!isChannelConv(conv)) return { channel: null, maxText: 0, over: 0, left: 0, maxBytes: 0, captionApart: () => false, newThread: null, window: null, sms: null, disconnected: false, closed: false, blocked: false, noAttachments: false }
  const channel = conv.channel as Channel
  const lim = limits[channel] || CHANNEL_LIMITS[channel]
  const typed = text.trim()
  const over = typed.length - fitText(channel, typed, lim.maxText).length
  // Instagram counts bytes: an Arabic letter takes two.
  const left = Math.max(0, Math.floor((lim.maxText - textSize(channel, typed)) / (typed ? textSize(channel, typed) / typed.length : 1)))
  let window: ChannelThreadState['window'] = null
  if (lim.window === 'meta_24h') {
    let last: string | null = null
    for (const m of messages) if (m.direction === 'inbound' && (!last || m.created_at > last)) last = m.created_at
    window = metaWindow(last)
  }
  const disconnected = !conv.channel_account_id
  const closed = disconnected || window?.mode === 'closed'
  return {
    channel, maxText: lim.maxText, over, left, window, maxBytes: lim.maxBytes,
    captionApart: caption => textApart(channel, caption),
    newThread: channel === 'email' && !messages.some(m => m.direction === 'inbound') ? { last: String([...messages].reverse().find(m => m.meta?.subject && m.status !== 'failed')?.meta.subject || '') } : null,
    sms: channel === 'sms' ? smsSegments(text) : null,
    disconnected, closed, blocked: closed || over > 0,
    noAttachments: !lim.attachments,
  }
}

/** Notice above the composer: removed account, Meta reply window, SMS / email rules. */
export function ChannelComposerNote({ state, conv }: { state: ChannelThreadState; conv: any }) {
  const { t } = useT(messages)
  const { can } = usePermissions()
  if (!state.channel) return null
  const box = (tone: 'info' | 'warning' | 'danger', Icon: React.ElementType, title: string, body?: string, action?: React.ReactNode) => (
    <div role="status" className={cn('mb-2 flex items-start gap-2.5 rounded-2xl border px-3.5 py-2.5 text-[13px]',
      tone === 'info' ? 'border-line bg-surface-2 text-body' : tone === 'warning' ? 'border-warning/25 bg-warning-bg text-warning' : 'border-danger/25 bg-danger-bg text-danger')}>
      <Icon className="mt-0.5 h-[18px] w-[18px] shrink-0" aria-hidden="true" />
      <p className="min-w-0 flex-1 leading-relaxed"><span className="font-semibold">{title}</span>{body ? <> · {body}</> : null}</p>
      {action}
    </div>
  )
  if (state.disconnected) {
    return box('danger', LinkSlashIcon, t('disconnected_account'), t('disconnected_account_d', { channel: t(`ch_${state.channel}` as 'ch_sms') }),
      can('channels', 'view') ? <Button size="xs" variant="secondary" href="/dashboard/channels">{t('open_channels')}</Button> : null)
  }
  if (state.window) {
    if (state.window.mode === 'closed') return box('danger', NoSymbolIcon, t('meta_window_closed'), t('meta_window_closed_d'))
    if (state.window.mode === 'human_agent') return box('warning', ClockIcon, t('meta_window_human', { d: Math.max(1, Math.ceil(state.window.msLeft / 86400000)) }), t('meta_window_human_d'))
    return null
  }
  if (state.newThread) return box('info', EnvelopeIcon, t('email_new_note', { address: conv?.channel_account?.name || '' }))
  if (state.channel === 'email') return box('info', EnvelopeIcon, t('email_reply_note', { address: conv?.channel_account?.name || '' }))
  if (state.channel === 'sms') return box('info', InformationCircleIcon, t('sms_no_media'))
  return null
}

/** Subject of a mail that starts a thread; a reply keeps the customer's. */
export function EmailSubject({ state, value, onChange }: { state: ChannelThreadState; value: string; onChange: (v: string) => void }) {
  const { t } = useT(messages)
  const id = useId()
  if (!state.newThread || state.closed) return null
  return (
    <div className="mb-2 flex items-center gap-2.5">
      <label htmlFor={id} className="shrink-0 text-[13px] font-medium text-body">{t('email_subject')}</label>
      <Input id={id} size="sm" dir="auto" maxLength={200} wrapperClassName="min-w-0 flex-1" value={value} onChange={e => onChange(e.target.value)} placeholder={state.newThread.last || t('email_subject_ph')} />
    </div>
  )
}

/** Characters left (and SMS parts) under the composer. */
export function ChannelCounter({ state }: { state: ChannelThreadState }) {
  const { t } = useT(messages)
  if (!state.channel || state.disconnected) return null
  const hours = state.window?.mode === 'standard' ? state.window.msLeft / 3600000 : null
  return (
    <span className="tabular flex items-center gap-2">
      {hours !== null && (
        <span className="text-success">{hours >= 1 ? t('meta_window_open', { h: Math.floor(hours) }) : t('meta_window_open_m', { m: Math.max(1, Math.floor(hours * 60)) })}</span>
      )}
      {state.sms && state.sms.segments > 1 && <span>{t('sms_parts', { n: state.sms.segments })}</span>}
      {(state.over > 0 || state.left <= Math.min(200, state.maxText * 0.15)) && (
        <span className={state.over > 0 ? 'font-semibold text-danger' : 'text-warning'}>
          {state.over > 0 ? t('chars_over', { n: state.over }) : t('chars_left', { n: state.left })}
        </span>
      )}
    </span>
  )
}
