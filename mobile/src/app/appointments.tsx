import React, { useMemo, useState } from 'react'
import { FlatList, Linking, Pressable, RefreshControl, View } from 'react-native'
import { router } from 'expo-router'
import { useI18n, type Key } from '@/i18n'
import { api } from '@/lib/api'
import { useApi } from '@/lib/useApi'
import { useFeatures } from '@/lib/features'
import { useMoney } from '@/lib/money'
import { C } from '@/lib/theme'
import {
  APPT_TONE, addDays, apptActions, dayRange, daySummary, primaryAction, sameDay, timeStates,
  type ApptAction, type ApptService, type ApptStaff, type Appointment, type TimeState,
} from '@/lib/appointments'
import { Badge, Btn, Empty, IconBtn, Loader, Ltr, Screen, T, TopBar, useToast } from '@/components/ui'
import { Icon } from '@/components/Icon'
import { showOptions } from '@/components/Crm'
import { GateView, Stat, usePrompt, useRunner } from '@/components/CrmKit'
import { dialDigits } from '@/lib/digits'
import { usePhone } from '@/lib/usePhone'

const ACTION_LABEL: Record<ApptAction, Key> = { confirm: 'appt_confirm', complete: 'appt_complete', no_show: 'appt_no_show', cancel: 'appt_cancel', resend: 'appt_resend' }
const ACTION_DONE: Record<ApptAction, Key> = { confirm: 'appt_confirmed_toast', complete: 'appt_completed_toast', no_show: 'appt_no_show_toast', cancel: 'appt_cancelled_toast', resend: 'appt_resent_toast' }

export default function Appointments() {
  const { t, fmtDate, fmtNumber } = useI18n()
  const { who } = usePhone()
  const toast = useToast()
  const { busy, run } = useRunner(toast)
  const [prompt, ask] = usePrompt()
  const canEdit = useFeatures().can({ perm: 'appointments', need: 'edit' })
  const [day, setDay] = useState(() => new Date())
  const range = useMemo(() => dayRange(day), [day])
  const list = useApi<{ appointments: Appointment[] }>('/api/appointments', { query: range, pollMs: 60000 })
  const services = useApi<{ services: ApptService[] }>(list.data ? '/api/appointments/services' : null)
  const staff = useApi<{ staff: ApptStaff[] }>(list.data ? '/api/appointments/staff' : null)
  const serviceOf = useMemo(() => new Map((services.data?.services || []).map(s => [s.id, s])), [services.data])
  const staffOf = useMemo(() => new Map((staff.data?.staff || []).map(s => [s.id, s])), [staff.data])

  const rows = useMemo(() => [...(list.data?.appointments || [])].sort((a, b) => a.starts_at.localeCompare(b.starts_at)), [list.data])
  const states = useMemo(() => timeStates(rows), [rows])
  const sum = daySummary(rows)
  const today = new Date()
  const isToday = sameDay(day, today)
  const dayLabel = isToday ? t('today') : sameDay(day, addDays(today, 1)) ? t('appt_tomorrow') : sameDay(day, addDays(today, -1)) ? t('yesterday') : fmtDate(day, { weekday: 'long' })

  const doAction = async (a: Appointment, action: ApptAction) => {
    let body: Record<string, unknown> = { action }
    if (action === 'cancel') {
      const r = await ask({ title: t('appt_cancel_title'), placeholder: t('appt_cancel_reason_ph'), toggle: { label: t('appt_notify'), initial: true }, confirm: t('appt_cancel'), destructive: true })
      if (!r) return
      body = { action, reason: r.text || undefined, notify: r.toggle }
    }
    await run(`${a.id}:${action}`, () => api(`/api/appointments/${a.id}`, { method: 'PATCH', body }), t(ACTION_DONE[action]), list.silentReload)
  }
  const options = (a: Appointment) => showOptions(who(a.customer_name, a.customer_phone, t('appt_customer')), [
    ...(canEdit ? apptActions(a.status) : []).map(x => ({ label: t(ACTION_LABEL[x]), destructive: x === 'cancel', run: () => void doAction(a, x) })),
    ...(dialDigits(a.customer_phone) ? [{ label: t('cx_call'), run: () => void Linking.openURL(`tel:+${dialDigits(a.customer_phone)}`) }] : []),
    ...(a.contact_id ? [{ label: t('task_open_customer'), run: () => router.push(`/contact/${a.contact_id}`) }] : []),
  ], t('cancel'))

  return (
    <Screen>
      <TopBar title={t('appt_title')} subtitle={fmtDate(day, { weekday: 'long', day: 'numeric', month: 'long' })} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16 }}>
        <IconBtn name="back" label={t('appt_prev_day')} size={40} onPress={() => setDay(d => addDays(d, -1))} />
        <Pressable accessibilityRole="button" accessibilityLabel={t('appt_go_today')} onPress={() => setDay(new Date())}
          style={{ flex: 1, height: 40, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: isToday ? C.deep : C.surface, borderWidth: isToday ? 0 : 1, borderColor: C.line }}>
          <T w="semibold" size={14} color={isToday ? C.onDeep : C.ink}>{dayLabel}</T>
        </Pressable>
        <IconBtn name="chevron" label={t('appt_next_day')} size={40} onPress={() => setDay(d => addDays(d, 1))} />
      </View>
      {list.error && !list.data ? (
        <GateView error={list.error} area={t('hub_appointments')} onRetry={list.reload} />
      ) : list.loading && !list.data ? <Loader /> : (
        <FlatList
          data={rows}
          keyExtractor={a => a.id}
          contentContainerStyle={{ padding: 16, gap: 10, paddingBottom: 48, flexGrow: 1 }}
          refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} tintColor={C.teal} />}
          ListHeaderComponent={rows.length ? (
            <View style={{ flexDirection: 'row', gap: 8, marginBottom: 4 }}>
              <Stat value={fmtNumber(sum.total)} label={t('appt_kpi_booked')} />
              <Stat value={fmtNumber(sum.toConfirm)} label={t('appt_kpi_to_confirm')} tone={sum.toConfirm ? 'warning' : 'ink'} />
              <Stat value={fmtNumber(sum.done)} label={t('appt_kpi_done')} tone="success" />
            </View>
          ) : undefined}
          renderItem={({ item }) => (
            <ApptCard a={item} state={isToday ? states[item.id] : 'later'} service={item.service_id ? serviceOf.get(item.service_id) : undefined} staff={item.staff_id ? staffOf.get(item.staff_id) : undefined}
              busy={busy} onPrimary={canEdit ? x => void doAction(item, x) : undefined}
              onMore={(canEdit && apptActions(item.status).length) || dialDigits(item.customer_phone) || item.contact_id ? () => options(item) : undefined} />
          )}
          ListEmptyComponent={<Empty icon="calendar" title={isToday ? t('appt_empty_today') : t('appt_empty_day')} subtitle={t('appt_empty_sub')} />}
        />
      )}
      {prompt}
    </Screen>
  )
}

function ApptCard({ a, state, service, staff, busy, onPrimary, onMore }: { a: Appointment; state: TimeState; service?: ApptService; staff?: ApptStaff; busy: string | null; onPrimary?: (x: ApptAction) => void; onMore?: () => void }) {
  const { t, fmtTime } = useI18n()
  const money = useMoney()
  const { who } = usePhone()
  const primary = onPrimary ? primaryAction(a.status) : null
  const accent = service?.color || C.teal
  const live = state === 'now' && a.status !== 'cancelled'
  const dim = a.status === 'cancelled' || a.status === 'no_show'
  return (
    <View style={{ flexDirection: 'row', gap: 12, padding: 14, borderRadius: 22, backgroundColor: C.surface, borderWidth: live ? 2 : 1, borderColor: live ? C.teal : C.line, opacity: dim ? 0.72 : 1 }}>
      <View style={{ width: 68, alignItems: 'center', gap: 2 }}>
        <Ltr w="bold" size={14.5} numberOfLines={1}>{fmtTime(a.starts_at)}</Ltr>
        <Ltr size={11.5} color={C.muted} numberOfLines={1}>{fmtTime(a.ends_at)}</Ltr>
        <View style={{ flex: 1, width: 3, minHeight: 18, marginTop: 4, borderRadius: 2, backgroundColor: accent }} />
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <View style={{ flex: 1, minWidth: 0 }}><T w="semibold" size={15} style={{ alignSelf: 'flex-start', maxWidth: '100%' }} numberOfLines={1}>{who(a.customer_name, a.customer_phone, t('appt_customer'))}</T></View>
          {live ? <Badge label={t('appt_now')} tone="brand" dot /> : state === 'next' && a.status !== 'cancelled' ? <Badge label={t('appt_next')} tone="violet" /> : null}
        </View>
        {service || staff ? (
          <T size={12.5} color={C.muted} numberOfLines={1}>{[service?.name, staff?.name].filter(Boolean).join(' · ')}</T>
        ) : null}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <Badge label={t(`appt_st_${a.status}` as Key)} tone={APPT_TONE[a.status]} dot />
          {a.risk_level === 'high' && (a.status === 'pending' || a.status === 'confirmed') ? <Badge label={t('appt_risk_high')} tone="danger" /> : null}
          {a.deposit_amount > 0 ? <Badge label={t(a.deposit_status === 'paid' ? 'appt_deposit_paid' : 'appt_deposit_due', { amount: money(a.deposit_amount, a.currency) })} tone={a.deposit_status === 'paid' ? 'success' : 'warning'} /> : null}
          {a.customer_confirmed_at && a.status === 'confirmed' ? <Icon name="checkCircle" size={15} color={C.success} /> : null}
        </View>
        {a.notes ? <T size={12.5} color={C.muted} numberOfLines={2}>{a.notes}</T> : null}
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 2 }}>
          {primary ? (
            <Btn title={t(primary === 'confirm' ? 'appt_confirm' : 'appt_checkin')} icon={primary === 'confirm' ? 'check' : 'checkCircle'} variant="teal" size="sm" style={{ flex: 1 }}
              loading={busy === `${a.id}:${primary}`} onPress={() => onPrimary?.(primary)} />
          ) : <View style={{ flex: 1 }} />}
          {onMore ? <IconBtn name="more" label={t('cx_more')} size={38} onPress={onMore} /> : null}
        </View>
      </View>
    </View>
  )
}
