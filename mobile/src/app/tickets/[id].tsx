import React, { useState } from 'react'
import { KeyboardAvoidingView, Platform, Pressable, RefreshControl, ScrollView, TextInput, View } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import { SafeAreaView } from 'react-native-safe-area-context'
import { LinearGradient } from 'expo-linear-gradient'
import { useI18n, type Key } from '@/i18n'
import { api } from '@/lib/api'
import { useApi } from '@/lib/useApi'
import { useFeatures } from '@/lib/features'
import { C, F, shadow } from '@/lib/theme'
import { PRIORITY_TONE, TICKET_PRIORITIES, TICKET_STATUSES, TICKET_TONE, isClosed, slaState, threadKind, type TicketDetail, type TicketEvent } from '@/lib/helpdesk'
import { Card, IconBtn, Loader, Ltr, Screen, T, TopBar, useToast } from '@/components/ui'
import { Icon } from '@/components/Icon'
import { showOptions } from '@/components/Crm'
import { GateView, InfoRow, PillButton, useRunner } from '@/components/CrmKit'
import { useKbSheet } from '@/components/ops/KbSheet' // track M4: knowledge base in the reply box
import { useOpsT } from '@/i18n/ops' // track M4
import { usePhone } from '@/lib/usePhone'

type Mode = 'reply' | 'note'

export default function TicketScreen() {
  const { t, fmtDate, fmtTime, fmtRelative, isRTL } = useI18n()
  const toast = useToast()
  const { busy, run } = useRunner(toast)
  const { id } = useLocalSearchParams<{ id: string }>()
  const d = useApi<TicketDetail>(id ? `/api/crm/tickets/${id}` : null, { pollMs: 20000 })
  const [mode, setMode] = useState<Mode>('reply')
  const [text, setText] = useState('')
  const [kbSheet, openKb, kbOn] = useKbSheet() // track M4
  const o = useOpsT() // track M4
  const { who } = usePhone()
  const canEdit = useFeatures().can({ feature: 'allow_helpdesk', perm: 'support', need: 'edit' })

  const x = d.data?.ticket
  if (d.loading && !x) return <Screen><TopBar title={t('tk_ticket')} /><Loader /></Screen>
  if (!d.data || !x) return <Screen><TopBar title={t('tk_ticket')} /><GateView error={d.error} area={t('hub_tickets')} onRetry={d.reload} notFound="tk_not_found" /></Screen>

  const { people, categories, me } = d.data
  const nameOf = (uid: string | null) => (!uid ? t('unassigned') : uid === me ? t('you') : people.find(p => p.id === uid)?.name || '—')
  // Instagram, Messenger, Telegram and e-mail customers carry a placeholder ("x-ig-…"): no number to send to.
  const phone = /^\+?\d/.test(x.contact?.phone || '') ? x.contact!.phone!.replace(/^\+/, '') : ''
  const contact = who(x.contact?.name, x.contact?.phone, '')
  const sla = slaState(x)
  const closed = isClosed(x.status)

  const patch = (key: string, body: Record<string, unknown>, ok: string) => run(key, () => api(`/api/crm/tickets/${x.id}`, { method: 'PATCH', body }), ok, d.silentReload)
  const setStatus = (s: string) => patch('status', { status: s }, t('tk_status_changed', { status: t(`tk_st_${s}` as Key) }))
  const pickStatus = () => showOptions(t('tk_status'), TICKET_STATUSES.filter(s => s !== x.status).map(s => ({ label: t(`tk_st_${s}` as Key), run: () => void setStatus(s) })), t('cancel'))
  const pickPriority = () => showOptions(t('task_priority'), TICKET_PRIORITIES.filter(p => p !== x.priority).map(p => ({ label: t(`prio_${p}` as Key), run: () => void patch('priority', { priority: p }, t('tk_updated')) })), t('cancel'))
  const pickAssignee = () => showOptions(t('task_assignee'), [
    ...people.filter(p => p.id !== x.assignee_id).map(p => ({ label: p.id === me ? `${p.name} (${t('you')})` : p.name, run: () => void patch('assignee', { assignee_id: p.id }, t('tk_updated')) })),
    ...(x.assignee_id ? [{ label: t('unassigned'), run: () => void patch('assignee', { assignee_id: null }, t('tk_updated')) }] : []),
  ], t('cancel'))
  const pickCategory = () => showOptions(t('tk_category'), [
    ...categories.filter(c => c.id !== x.category_id).map(c => ({ label: c.name, run: () => void patch('category', { category_id: c.id }, t('tk_updated')) })),
    ...(x.category_id ? [{ label: t('tk_no_category'), run: () => void patch('category', { category_id: null }, t('tk_updated')) }] : []),
  ], t('cancel'))

  const sendToCustomer = mode === 'reply' && !!phone
  const send = () => run('send', async () => {
    const r = await api<{ sent: boolean; send_error: string | null }>(`/api/crm/tickets/${x.id}/comments`, { method: 'POST', body: { body: text.trim(), internal: mode === 'note', send_to_customer: sendToCustomer } })
    setText('')
    if (sendToCustomer && !r.sent) toast(r.send_error === 'outside_window' ? t('tk_outside_window') : t('tk_not_sent'), 'error')
    else toast(mode === 'note' ? t('crm_note_added') : sendToCustomer ? t('tk_reply_sent') : t('tk_reply_saved'))
  }, undefined, d.silentReload)

  const systemText = (e: TicketEvent): string => {
    const data = e.data || {}
    const by = e.actor_id ? ` · ${nameOf(e.actor_id)}` : ''
    switch (e.type) {
      case 'status': return t('tk_ev_status', { status: t(`tk_st_${data.to}` as Key) }) + by
      case 'priority': return t('tk_ev_priority', { priority: t(`prio_${data.to}` as Key) }) + by
      case 'assignee': return (data.to === me ? t('tk_ev_assigned_you') : data.to ? t('tk_ev_assigned', { name: nameOf(String(data.to)) }) : t('tk_ev_unassigned')) + by
      case 'category': return t('tk_ev_category', { name: categories.find(c => c.id === data.to)?.name || t('tk_no_category') }) + by
      case 'escalated': return t('tk_ev_escalated')
      case 'survey': return t('tk_ev_survey')
      default: return t('tk_ev_updated') + by
    }
  }

  return (
    <Screen>
      <TopBar title={t('tk_ticket')} subtitle={[`#${x.number}`, x.category?.name].filter(Boolean).join(' · ')}
        right={!canEdit ? undefined : closed
          ? <IconBtn name="refresh" label={t('tk_reopen')} size={40} onPress={() => void setStatus('open')} />
          : <IconBtn name="checkCircle" label={t('tk_resolve')} tone="teal" size={40} onPress={() => void setStatus('resolved')} />} />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 24 }} keyboardShouldPersistTaps="handled"
          refreshControl={<RefreshControl refreshing={d.refreshing} onRefresh={d.refresh} tintColor={C.teal} />}>
          <Card style={{ gap: 12 }}>
            <T w="bold" size={18} selectable>{x.subject}</T>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              <PillButton label={t(`tk_st_${x.status}` as Key)} tone={TICKET_TONE[x.status]} icon="flag" onPress={canEdit ? pickStatus : undefined} />
              <PillButton label={t(`prio_${x.priority}` as Key)} tone={PRIORITY_TONE[x.priority]} icon="alert" onPress={canEdit ? pickPriority : undefined} />
              {sla.state && sla.due ? (
                <PillButton label={sla.state === 'breached' ? t('tk_sla_breached') : t('tk_sla_due', { when: fmtRelativeFuture(sla.due, fmtDate, fmtTime) })} tone={sla.state === 'breached' ? 'danger' : sla.state === 'due_soon' ? 'warning' : 'neutral'} icon="clock" />
              ) : null}
            </View>
            <View>
              <InfoRow icon="user" label={t('task_customer')} value={contact || '—'} onPress={x.contact ? () => router.push(`/contact/${x.contact!.id}`) : undefined} />
              <InfoRow icon="users" label={t('task_assignee')} value={nameOf(x.assignee_id)} onPress={canEdit ? pickAssignee : undefined} />
              <InfoRow icon="grid" label={t('tk_category')} value={x.category?.name || t('tk_no_category')} onPress={canEdit && categories.length ? pickCategory : undefined} />
              <InfoRow icon="clock" label={t('tk_opened')} value={`${fmtDate(x.created_at)} · ${fmtTime(x.created_at)}`} last />
            </View>
          </Card>

          <View style={{ gap: 12 }}>
            {d.data.events.map(e => {
              const kind = threadKind(e.type)
              if (kind === 'system') {
                return (
                  <View key={e.id} style={{ alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 5, borderRadius: 99, backgroundColor: C.lineSoft, maxWidth: '92%' }}>
                    <T size={11.5} color={C.muted} numberOfLines={2} style={{ textAlign: 'center' }}>{systemText(e)} · {fmtRelative(e.created_at)}</T>
                  </View>
                )
              }
              if (kind === 'note') {
                return (
                  <View key={e.id} style={{ alignSelf: 'stretch', padding: 12, borderRadius: 16, backgroundColor: C.warningBg, borderWidth: 1, borderColor: '#F5D9B8', gap: 4 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <Icon name="lock" size={13} color={C.warning} />
                      <T w="semibold" size={12} color={C.warning} style={{ flex: 1 }}>{t('tk_internal_by', { name: nameOf(e.actor_id) })}</T>
                      <Ltr size={11} color={C.warning}>{`${fmtDate(e.created_at, { day: 'numeric', month: 'short' })} ${fmtTime(e.created_at)}`}</Ltr>
                    </View>
                    <T size={14} selectable>{e.body}</T>
                  </View>
                )
              }
              const mine = e.type === 'comment' && e.actor_id === me
              const auto = e.type === 'customer_notified'
              const opened = e.type === 'created'
              if (opened && !e.body) return null
              const failed = e.type === 'comment' && e.data && e.data.sent === false && !!e.data.error
              const sent = (e.type === 'comment' || auto) && e.data && (e.data.sent === true || e.data.ok === true)
              return (
                <View key={e.id} style={{ alignSelf: mine ? 'flex-end' : 'flex-start', maxWidth: '86%', gap: 3 }}>
                  <T w="semibold" size={11.5} color={C.muted}>{opened ? t('tk_ev_opened') : auto ? t('tk_auto_update') : nameOf(e.actor_id)}</T>
                  <View style={[{ paddingHorizontal: 12, paddingVertical: 9, borderRadius: 18 }, mine ? { backgroundColor: C.deep2, borderBottomEndRadius: 6 } : { backgroundColor: C.surface, borderBottomStartRadius: 6, borderWidth: 1, borderColor: C.line }]}>
                    <T size={14.5} color={mine ? '#FFFFFF' : C.ink} selectable>{e.body}</T>
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 5, marginTop: 2 }}>
                      {sent ? <Icon name="whatsapp" size={11} color={mine ? 'rgba(255,255,255,0.8)' : C.success} /> : null}
                      {failed ? <Icon name="alert" size={11} color={mine ? '#FFD2CC' : C.danger} /> : null}
                      <Ltr size={10.5} color={mine ? 'rgba(255,255,255,0.75)' : C.muted}>{`${fmtDate(e.created_at, { day: 'numeric', month: 'short' })} ${fmtTime(e.created_at)}`}</Ltr>
                    </View>
                  </View>
                  {failed ? <T size={11} color={C.danger} style={{ alignSelf: mine ? 'flex-end' : 'flex-start' }}>{e.data?.error === 'outside_window' ? t('tk_outside_window') : t('tk_not_sent')}</T> : null}
                </View>
              )
            })}
          </View>
        </ScrollView>

        {canEdit ? <SafeAreaView edges={['bottom']} style={{ paddingHorizontal: 12, paddingTop: 8, paddingBottom: 10, gap: 8, borderTopWidth: 1, borderTopColor: C.line, backgroundColor: C.surface }}>
          <View style={{ flexDirection: 'row', gap: 6 }}>
            {(['reply', 'note'] as Mode[]).map(m => {
              const on = m === mode
              return (
                <Pressable key={m} accessibilityRole="tab" accessibilityState={{ selected: on }} onPress={() => setMode(m)}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 6, height: 30, paddingHorizontal: 11, borderRadius: 10, backgroundColor: on ? (m === 'note' ? C.warningBg : C.chip) : 'transparent' }}>
                  <Icon name={m === 'note' ? 'lock' : phone ? 'whatsapp' : 'note'} size={13} color={on ? (m === 'note' ? C.warning : C.chipInk) : C.muted} />
                  <T w={on ? 'semibold' : 'medium'} size={12.5} color={on ? (m === 'note' ? C.warning : C.chipInk) : C.muted}>{m === 'note' ? t('tk_mode_note') : phone ? t('tk_mode_reply') : t('tk_mode_comment')}</T>
                </Pressable>
              )
            })}
            {/* track M4: search the knowledge base and insert an article into the reply */}
            {kbOn ? (
              <Pressable accessibilityRole="button" accessibilityLabel={o('kb_button')} onPress={() => void openKb(x.subject).then(a => { if (a) setText(cur => (cur.trim() ? `${cur.trim()}\n\n${a}` : a)) })}
                style={{ marginStart: 'auto', flexDirection: 'row', alignItems: 'center', gap: 6, height: 30, paddingHorizontal: 11, borderRadius: 10, backgroundColor: C.blueBg }}>
                <Icon name="book" size={13} color={C.blue} />
                <T w="medium" size={12.5} color={C.blue}>{o('kb_short')}</T>
              </Pressable>
            ) : null}
          </View>
          {kbSheet}
          <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8 }}>
            <TextInput value={text} onChangeText={setText} multiline maxLength={4000}
              placeholder={mode === 'note' ? t('crm_note_ph') : sendToCustomer ? t('tk_reply_ph') : t('tk_comment_ph')} placeholderTextColor="#8AA0A2"
              accessibilityLabel={mode === 'note' ? t('crm_note_ph') : t('tk_reply_ph')}
              style={[{ flex: 1, minHeight: 46, maxHeight: 140, paddingHorizontal: 14, paddingVertical: 12, borderRadius: 23, backgroundColor: mode === 'note' ? '#FFF8EF' : C.bg, fontFamily: F.regular, fontSize: 15, color: C.ink }, Platform.OS === 'web' ? ({ textAlign: isRTL ? 'right' : 'left', outlineStyle: 'none' } as object) : null]} />
            <Pressable accessibilityRole="button" accessibilityLabel={t('send')} onPress={() => void send()} disabled={busy === 'send' || !text.trim()}
              style={[{ width: 46, height: 46, borderRadius: 23, overflow: 'hidden', opacity: busy === 'send' || !text.trim() ? 0.5 : 1 }, shadow.glow]}>
              <LinearGradient colors={mode === 'note' ? ['#F0A54A', C.warning] : [C.teal, C.deep2]} style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
                <Icon name={mode === 'note' ? 'note' : 'send'} size={18} color="#FFFFFF" />
              </LinearGradient>
            </Pressable>
          </View>
        </SafeAreaView> : null}
      </KeyboardAvoidingView>
    </Screen>
  )
}

/** "14 Dec · 16:30" for a future due time (today: just the time). */
function fmtRelativeFuture(iso: string, fmtDate: (v: string, o?: Intl.DateTimeFormatOptions) => string, fmtTime: (v: string) => string) {
  const d = new Date(iso)
  return new Date().toDateString() === d.toDateString() ? fmtTime(iso) : `${fmtDate(iso, { day: 'numeric', month: 'short' })} · ${fmtTime(iso)}`
}
