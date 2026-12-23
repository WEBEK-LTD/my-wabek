// Small pieces of the inbox screens: channel badges, AI badges, the channel
// composer notes, voice-note transcripts and the AI summary sheet.
import React, { useEffect, useState } from 'react'
import { Pressable, ScrollView, View } from 'react-native'
import { Modal } from '@/components/AppModal'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useI18n } from '@/i18n'
import { useInboxT, type InboxKey } from '@/i18n/inbox'
import { api, ApiError } from '@/lib/api'
import { useErrorText } from '@/lib/useApi'
import { gateOf } from '@/lib/gate'
import { C } from '@/lib/theme'
import { CHANNEL_TINT, daysLeft, hoursLeft, minutesLeft, insightBadges, type Channel, type ComposerState, type Insight } from '@/lib/inbox/logic'
import type { Annotation, SummaryRow } from '@/lib/inbox/ai'
import { Btn, Loader, T } from '../ui'
import { Icon, type IconName } from '../Icon'

export const channelKey = (c: Channel): InboxKey => `ib_ch_${c}` as InboxKey
const CHANNEL_ICON: Record<Channel, IconName> = { whatsapp: 'whatsapp', instagram: 'image', messenger: 'chat', telegram: 'send', sms: 'phone', email: 'mail' }

export function ChannelBadge({ channel, label, small }: { channel: Channel; label?: string | null; small?: boolean }) {
  const ti = useInboxT()
  const { fg, bg } = CHANNEL_TINT[channel]
  return (
    <View style={{ height: small ? 18 : 22, paddingHorizontal: small ? 6 : 8, borderRadius: 7, backgroundColor: bg, flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 1 }}>
      <Icon name={CHANNEL_ICON[channel]} size={small ? 11 : 13} color={fg} stroke={2.2} />
      <T w="bold" size={small ? 10 : 11} color={fg} style={{ lineHeight: small ? 14 : 16 }} numberOfLines={1}>{label || ti(channelKey(channel))}</T>
    </View>
  )
}

function Pill({ label, fg, bg, icon }: { label: string; fg: string; bg: string; icon?: IconName }) {
  return (
    <View style={{ height: 20, paddingHorizontal: 7, borderRadius: 10, backgroundColor: bg, flexDirection: 'row', alignItems: 'center', gap: 3 }}>
      {icon ? <Icon name={icon} size={11} color={fg} stroke={2.3} /> : null}
      <T w="semibold" size={11} color={fg} style={{ lineHeight: 15 }}>{label}</T>
    </View>
  )
}

/** Sentiment (only when unhappy) and buying intent (medium / high) of a conversation. */
export function InsightBadges({ insight }: { insight: Insight | null | undefined }) {
  const ti = useInboxT()
  const b = insightBadges(insight)
  if (!b.sentiment && !b.intent) return null
  return (
    <>
      {b.sentiment ? <Pill label={ti(b.sentiment === 'angry' ? 'ib_sent_angry' : 'ib_sent_negative')} fg={C.danger} bg={C.dangerBg} icon="alert" /> : null}
      {b.intent ? <Pill label={ti(b.intent === 'high' ? 'ib_intent_high' : 'ib_intent_medium')} fg={b.intent === 'high' ? C.success : C.chipInk} bg={b.intent === 'high' ? C.successBg : C.chip} icon="trend" /> : null}
    </>
  )
}

/** Notes above a channel composer: Meta window, email thread, SMS text only. */
export function ChannelNote({ state, emailFrom }: { state: ComposerState; emailFrom?: string | null }) {
  const ti = useInboxT()
  const w = state.window
  const box = (tone: 'danger' | 'warning' | 'info', title: string, body?: string) => (
    <View style={{ marginHorizontal: 12, marginBottom: 6, padding: 10, borderRadius: 14, gap: 2, backgroundColor: tone === 'danger' ? C.dangerBg : tone === 'warning' ? C.warningBg : C.blueBg }}>
      <T w="semibold" size={12.5} color={tone === 'danger' ? C.danger : tone === 'warning' ? C.warning : C.blue}>{title}</T>
      {body ? <T size={12} color={tone === 'danger' ? C.danger : tone === 'warning' ? C.warning : C.blue}>{body}</T> : null}
    </View>
  )
  if (w?.mode === 'closed') return box('danger', ti('ib_win_closed'), ti('ib_win_closed_d'))
  if (w?.mode === 'human_agent') return box('warning', ti('ib_win_human', { d: daysLeft(w.msLeft) }), ti('ib_win_human_d'))
  if (state.channel === 'email' && emailFrom) return box('info', ti('ib_email_note', { address: emailFrom }))
  if (state.channel === 'sms') return box('info', ti('ib_sms_no_media'))
  return null
}

/** Small line under a channel composer: open window time, SMS parts, characters left / over. */
export function ChannelCounter({ state }: { state: ComposerState }) {
  const ti = useInboxT()
  const parts: { text: string; color: string }[] = []
  const w = state.window
  if (w?.mode === 'standard') parts.push({ text: w.msLeft >= 3600000 ? ti('ib_win_open', { h: hoursLeft(w.msLeft) }) : ti('ib_win_open_m', { m: minutesLeft(w.msLeft) }), color: C.success })
  if (state.smsParts > 1) parts.push({ text: ti('ib_sms_parts', { n: state.smsParts }), color: C.muted })
  if (state.over > 0) parts.push({ text: ti('ib_chars_over', { n: state.over }), color: C.danger })
  else if (state.nearLimit && state.length > 0) parts.push({ text: ti('ib_chars_left', { n: state.left }), color: C.warning })
  if (!parts.length) return null
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, paddingHorizontal: 18, paddingBottom: 4 }}>
      {parts.map(p => <T key={p.text} size={11.5} w="semibold" color={p.color}>{p.text}</T>)}
    </View>
  )
}

/** Error text for POST /api/channels/send codes. */
export function useChannelErrorText() {
  const ti = useInboxT()
  const errText = useErrorText()
  return (e: unknown) => {
    // A code alone: the text of a file that went out without it (`text_error`).
    const code = typeof e === 'string' ? e : e instanceof ApiError ? e.code || (typeof e.data.error === 'string' ? e.data.error : '') : ''
    const map: Record<string, InboxKey> = {
      outside_window: 'ib_err_outside_window', too_long: 'ib_err_too_long', no_attachments: 'ib_err_no_attachments',
      opted_out: 'ib_err_opted_out', account_disabled: 'ib_err_account_disabled', provider_error: 'ib_err_provider', no_identity: 'ib_err_no_identity',
      attachment_failed: 'ib_err_attachment', file_too_large: 'ib_err_file_large',
    }
    return map[code] ? ti(map[code]) : errText(e)
  }
}

/** Error text for CRM AI calls (quota, not configured, switched off, no messages). */
export function useAiErrorText() {
  const ti = useInboxT()
  const { t } = useI18n()
  const errText = useErrorText()
  return (e: unknown) => {
    if (!(e instanceof ApiError)) return errText(e)
    if (e.status === 429 || e.code === 'quota_exceeded') return ti('ib_quota')
    if (e.code === 'ai_not_configured' || e.code === 'stt_not_configured') return ti('ib_ai_not_ready')
    if (e.code === 'feature_off') return ti('ib_ai_off')
    if (e.code === 'no_messages') return ti('ib_no_messages')
    if (gateOf(e) === 'plan') return t('gate_plan_title')
    return errText(e)
  }
}

/** Transcript (or its state) under a voice-note bubble; translation under a text bubble. */
export function MessageAiExtra({ out, audio, ann, canTranscribe, onTranscribe, busy, translating }: { out: boolean; audio: boolean; ann?: Annotation; canTranscribe: boolean; onTranscribe: () => void; busy: boolean; translating: boolean }) {
  const ti = useInboxT()
  const color = out ? 'rgba(255,255,255,0.92)' : C.muted
  const line = (icon: IconName, text: string, italic?: boolean) => (
    <View style={{ flexDirection: 'row', gap: 5, marginTop: 6, paddingTop: 6, borderTopWidth: 1, borderTopColor: out ? 'rgba(255,255,255,0.25)' : C.lineSoft }}>
      <Icon name={icon} size={12} color={color} />
      <T size={12.5} color={color} style={[{ flex: 1 }, italic ? { fontStyle: 'italic' } : null]} selectable>{text}</T>
    </View>
  )
  if (audio) {
    if (ann?.transcript) return line('doc', ann.transcript)
    if (ann?.transcript_status === 'failed' || ann?.transcript_status === 'quota') return line('alert', ti('ib_transcript_failed'), true)
    if (ann?.transcript_status === 'too_large') return line('alert', ti('ib_transcript_too_large'), true)
    if (!canTranscribe) return null
    return (
      <Pressable accessibilityRole="button" onPress={onTranscribe} disabled={busy} hitSlop={8} style={{ flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 6, minHeight: 28 }}>
        <Icon name="doc" size={13} color={out ? '#FFFFFF' : C.chipInk} />
        <T w="semibold" size={12.5} color={out ? '#FFFFFF' : C.chipInk}>{busy ? ti('ib_transcribing') : ti('ib_transcribe')}</T>
      </Pressable>
    )
  }
  // Outbound sent in translation: show what the agent wrote; inbound: the translation.
  if (out && ann?.original_text) return line('globe', ti('ib_show_original', { text: ann.original_text }), true)
  if (!out && translating && ann?.translation) return line('globe', ann.translation)
  return null
}

/** Summary + next step of a conversation: latest (manual or automatic), refresh on demand. */
export function SummarySheet({ contactId, instanceId, onClose }: { contactId: string; instanceId?: string | null; onClose: () => void }) {
  const { t, lang, fmtRelative } = useI18n()
  const ti = useInboxT()
  const aiErr = useAiErrorText()
  const [rows, setRows] = useState<SummaryRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    api<{ summaries: SummaryRow[] }>('/api/ai-crm/summary', { query: { contact_id: contactId } })
      .then(r => setRows(r.summaries || []))
      .catch(e => { setRows([]); setError(aiErr(e)) })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contactId])

  const make = async () => {
    setBusy(true)
    setError(null)
    try {
      const r = await api<{ summary: SummaryRow }>('/api/ai-crm/summary', { method: 'POST', body: { contact_id: contactId, ...(instanceId ? { instance_id: instanceId } : {}), lang } })
      setRows(rs => [r.summary, ...(rs || [])])
    } catch (e) {
      setError(aiErr(e))
    } finally {
      setBusy(false)
    }
  }

  const s = rows?.[0]
  return (
    <Modal transparent animationType="slide" onRequestClose={onClose}>
      <Pressable accessibilityLabel={t('close')} onPress={onClose} style={{ flex: 1, backgroundColor: 'rgba(2,26,29,0.55)' }} />
      <SafeAreaView edges={['bottom']} style={{ maxHeight: '82%', backgroundColor: C.surface, borderTopLeftRadius: 30, borderTopRightRadius: 30, padding: 20, gap: 12 }}>
        <View style={{ alignSelf: 'center', width: 44, height: 5, borderRadius: 3, backgroundColor: C.line }} />
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Icon name="sparkle" size={18} color={C.chipInk} />
          <T w="bold" size={18} style={{ flex: 1 }} accessibilityRole="header">{ti('ib_summary_title')}</T>
          {s ? <T size={12} color={C.muted}>{(s.trigger === 'auto' ? `${ti('ib_summary_auto')} · ` : '') + fmtRelative(s.created_at)}</T> : null}
        </View>
        <ScrollView contentContainerStyle={{ gap: 12 }}>
          {rows === null ? <Loader /> : s ? (
            <>
              <T size={14.5} selectable>{s.summary}</T>
              {s.next_step ? (
                <View style={{ padding: 12, borderRadius: 14, backgroundColor: C.chip, gap: 3 }}>
                  <T w="bold" size={12} color={C.chipInk}>{ti('ib_next_step')}</T>
                  <T size={14} color={C.ink} selectable>{s.next_step}</T>
                </View>
              ) : null}
              {(s.key_points || []).length ? (
                <View style={{ gap: 4 }}>
                  <T w="bold" size={12} color={C.muted}>{ti('ib_key_points')}</T>
                  {(s.key_points || []).map((p, i) => <T key={i} size={13.5}>{`• ${p}`}</T>)}
                </View>
              ) : null}
            </>
          ) : !error ? (
            <View style={{ alignItems: 'center', gap: 4, paddingVertical: 12 }}>
              <T w="semibold" size={15}>{ti('ib_summary_none')}</T>
              <T size={13} color={C.muted} style={{ textAlign: 'center' }}>{ti('ib_summary_none_sub')}</T>
            </View>
          ) : null}
          {error ? <T size={13} color={C.danger}>{error}</T> : null}
        </ScrollView>
        <Btn title={s ? ti('ib_summary_again') : ti('ib_summary_new')} icon="sparkle" variant="teal" loading={busy} onPress={make} />
      </SafeAreaView>
    </Modal>
  )
}
