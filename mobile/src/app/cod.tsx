import React, { useMemo, useState } from 'react'
import { ActivityIndicator, FlatList, Linking, RefreshControl, View } from 'react-native'
import { router } from 'expo-router'
import { useI18n, type Key } from '@/i18n'
import { api } from '@/lib/api'
import { usePaged } from '@/lib/paged'
import { useFeatures } from '@/lib/features'
import { useMoney } from '@/lib/money'
import { LOGS_DICTS, useLogsT, type LogsKey } from '@/i18n/logs'
import { C } from '@/lib/theme'
import { COD_FILTERS, COD_TONE, canSend, isUndecided, isoDay, itemsSummary, riskLevel, type CodFilter, type CodList, type CodOrder } from '@/lib/cod'
import { Badge, Btn, Chips, Empty, IconBtn, Loader, Ltr, Screen, T, TopBar, useToast } from '@/components/ui'
import { Icon } from '@/components/Icon'
import { showOptions } from '@/components/Crm'
import { GateView, SearchBox, Stat, useDebounced, usePrompt, useRunner } from '@/components/CrmKit'
import { dialDigits } from '@/lib/digits'
import { usePhone } from '@/lib/usePhone'

export default function CodQueue() {
  const { t, fmtNumber } = useI18n()
  const { who } = usePhone()
  const toast = useToast()
  const { busy, run } = useRunner(toast)
  const [prompt, ask] = usePrompt()
  const [filter, setFilter] = useState<CodFilter>('waiting')
  const [search, setSearch] = useState('')
  const q = useDebounced(search.trim())
  const range = useMemo(() => ({ from: isoDay(29), to: isoDay(0) }), [])
  const canEdit = useFeatures().can({ feature: 'allow_cod_confirm', perm: 'orders', need: 'edit' })
  const lt = useLogsT()
  // A search looks through all orders, not only this period (older servers need the dates left out for that).
  const list = usePaged<CodList, CodOrder>('/api/crm/cod/orders', { ...(q ? { days: 365 } : range), status: filter === 'all' ? undefined : filter, q }, { pick: r => r.orders, style: 'page0', size: 25, pollMs: 30000 })
  const k = q ? undefined : list.data?.kpis // the counts are those of the period, not of a search

  const counts: Partial<Record<CodFilter, number>> = k ? { waiting: k.awaiting, attention: k.flagged + k.failed + k.noAnswer, confirmed: k.confirmed, cancelled: k.cancelled } : {}
  const label = (f: CodFilter) => (f === 'all' ? t('cx_all') : t(`cod_f_${f}` as Key))

  const act = (o: CodOrder, action: string, extra: Record<string, unknown>, ok: string) =>
    run(`${o.id}:${action}`, async () => {
      const r = await api<{ outcome?: { sent: boolean | null; reason?: string | null; store?: string | null } }>(`/api/crm/cod/orders/${o.id}`, { method: 'POST', body: { action, ...extra } })
      const out = r.outcome
      if (out?.sent === false) {
        const key = `logs_r_${out.reason}`
        toast(out.reason && out.reason !== 'unknown' && key in LOGS_DICTS.en ? t('cod_not_sent_why', { why: lt(key as LogsKey) }) : t('cod_not_sent'), 'error')
      } else if (out?.store === 'failed') toast(t('cod_store_failed'), 'error')
      // An older server does not say whether the message went out.
      else toast(action === 'send' && !out ? t('saved') : ok)
    }, undefined, list.silentReload)

  const ref = (o: CodOrder) => (o.order_number ? `#${o.order_number}` : who(o.customer_name, o.phone))

  const confirm = async (o: CodOrder) => {
    const r = await ask({ title: t('cod_confirm_title', { ref: ref(o) }), message: t('cod_confirm_sub'), noInput: true, toggle: { label: t('cod_notify'), initial: true }, confirm: t('cod_confirm') })
    if (r) await act(o, 'confirm', { notify: r.toggle }, t('cod_confirmed_toast'))
  }
  const cancel = async (o: CodOrder) => {
    const r = await ask({ title: t('cod_cancel_title', { ref: ref(o) }), placeholder: t('cod_reason_ph'), toggle: { label: t('cod_notify'), initial: false }, confirm: t('cod_cancel'), destructive: true })
    if (r) await act(o, 'cancel', { notify: r.toggle, reason: r.text || undefined }, t('cod_cancelled_toast'))
  }
  const flag = async (o: CodOrder) => {
    const r = await ask({ title: t('cod_flag_title'), placeholder: t('cod_reason_ph'), confirm: t('cod_flag') })
    if (r) await act(o, 'flag', { reason: r.text || undefined }, t('cod_flagged_toast'))
  }
  const more = (o: CodOrder) => showOptions(ref(o), [
    ...(canEdit && canSend(o.status) ? [{ label: o.status === 'awaiting_reply' ? t('cod_resend') : t('cod_send'), run: () => void act(o, 'send', {}, t('cod_sent_toast')) }] : []),
    ...(canEdit && o.status !== 'flagged' && isUndecided(o.status) ? [{ label: t('cod_flag'), run: () => void flag(o) }] : []),
    ...(dialDigits(o.phone) ? [{ label: t('cx_call'), run: () => void Linking.openURL(`tel:+${dialDigits(o.phone)}`) }] : []),
    ...(o.contact_id ? [{ label: t('task_open_customer'), run: () => router.push(`/contact/${o.contact_id}`) }] : []),
  ], t('cancel'))

  return (
    <Screen>
      <TopBar title={t('cod_title')} subtitle={q ? undefined : t('cod_period')} />
      {list.error && !list.data ? (
        <GateView error={list.error} area={t('hub_cod')} onRetry={list.reload} />
      ) : (
        <FlatList
          data={list.items}
          keyExtractor={o => o.id}
          contentContainerStyle={{ paddingBottom: 48, flexGrow: 1 }}
          refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} tintColor={C.teal} />}
          onEndReachedThreshold={0.4}
          onEndReached={() => void list.loadMore()}
          ListHeaderComponent={
            <View style={{ gap: 12, paddingBottom: 4 }}>
              {k ? (
                <View style={{ flexDirection: 'row', gap: 8, paddingHorizontal: 16 }}>
                  <Stat value={fmtNumber(k.awaiting)} label={t('cod_kpi_waiting')} tone={k.awaiting ? 'brand' : 'ink'} />
                  <Stat value={fmtNumber(k.confirmed)} label={t('cod_kpi_confirmed')} tone="success" />
                  <Stat value={k.confirmationRate === null ? '—' : `${fmtNumber(k.confirmationRate)}%`} label={t('cod_kpi_rate')} />
                </View>
              ) : null}
              {list.data && !list.data.enabled ? (
                <View style={{ marginHorizontal: 16, flexDirection: 'row', gap: 10, alignItems: 'center', padding: 12, borderRadius: 16, backgroundColor: C.warningBg }}>
                  <Icon name="alert" size={17} color={C.warning} />
                  <T size={12.5} color={C.warning} style={{ flex: 1 }}>{t('cod_auto_off')}</T>
                </View>
              ) : null}
              <View style={{ paddingHorizontal: 16 }}><SearchBox value={search} onChange={setSearch} placeholder={t('cod_search')} /></View>
              <Chips<CodFilter> value={filter} onChange={setFilter} items={COD_FILTERS.map(f => ({ key: f, label: label(f), count: counts[f] || undefined }))} />
              {list.loading && !list.data ? <Loader /> : null}
            </View>
          }
          ItemSeparatorComponent={() => <View style={{ height: 10 }} />}
          renderItem={({ item }) => <CodCard order={item} busy={busy} canEdit={canEdit} onConfirm={() => void confirm(item)} onCancel={() => void cancel(item)} onMore={canEdit && (canSend(item.status) || isUndecided(item.status)) || dialDigits(item.phone) || item.contact_id ? () => more(item) : undefined} />}
          ListFooterComponent={list.loadingMore ? <ActivityIndicator color={C.teal} style={{ marginTop: 12 }} /> : undefined}
          ListEmptyComponent={list.loading && !list.data ? undefined : (
            filter === 'waiting' && !q ? <Empty icon="checkCircle" title={t('cod_empty_waiting')} subtitle={t('cod_empty_waiting_sub')} />
              : <Empty icon="cash" title={q ? t('cx_no_results') : t('cod_empty')} />
          )}
        />
      )}
      {prompt}
    </Screen>
  )
}

function CodCard({ order: o, busy, canEdit, onConfirm, onCancel, onMore }: { order: CodOrder; busy: string | null; canEdit: boolean; onConfirm: () => void; onCancel: () => void; onMore?: () => void }) {
  const { t, fmtRelative } = useI18n()
  const money = useMoney()
  const { phoneText, who } = usePhone()
  const items = itemsSummary(o.items)
  const risk = riskLevel(o.risk_score || 0)
  const undecided = isUndecided(o.status)
  return (
    <View style={{ marginHorizontal: 16, padding: 14, borderRadius: 22, backgroundColor: C.surface, borderWidth: 1, borderColor: risk === 'high' && undecided ? '#F2C6BF' : C.line, gap: 10 }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <T w="semibold" size={15} numberOfLines={1} style={{ flexShrink: 1 }}>{who(o.customer_name, o.phone)}</T>
            {o.order_number ? <Ltr size={12} color={C.muted}>{`#${o.order_number}`}</Ltr> : null}
          </View>
          <Ltr size={12.5} color={C.muted} style={{ alignSelf: 'flex-start' }}>{phoneText(o.phone)}</Ltr>
        </View>
        <View style={{ alignItems: 'flex-end', gap: 4 }}>
          <Ltr w="bold" size={16}>{money(o.total, o.currency)}</Ltr>
          <T size={11.5} color={C.muted}>{fmtRelative(o.created_at)}</T>
        </View>
      </View>
      {items.text ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Icon name="bag" size={14} color={C.muted} />
          <T size={12.5} color={C.ink} numberOfLines={1} style={{ flex: 1 }}>{items.more ? `${items.text} ${t('cod_more_items', { n: String(items.more) })}` : items.text}</T>
        </View>
      ) : null}
      {o.reply_text ? (
        <View style={{ flexDirection: 'row', gap: 8, padding: 10, borderRadius: 14, backgroundColor: C.chip }}>
          <Icon name="whatsapp" size={15} color={C.chipInk} />
          <T size={13} color={C.chipInk} style={{ flex: 1 }} numberOfLines={3}>{o.reply_text}</T>
        </View>
      ) : null}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
        <Badge label={t(`cod_st_${o.status}` as Key)} tone={COD_TONE[o.status]} dot />
        {risk !== 'low' && undecided ? <Badge label={t(`cod_risk_${risk}` as Key)} tone={risk === 'high' ? 'danger' : 'warning'} /> : null}
        {o.payment_status === 'paid' ? <Badge label={t('pay_st_paid')} tone="success" /> : null}
        {o.rescheduled_to ? <T size={12} color={C.muted}>· {o.rescheduled_to}</T> : null}
      </View>
      {undecided && canEdit ? (
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Btn title={t('cod_cancel')} variant="outline" size="sm" style={{ flex: 1 }} loading={busy === `${o.id}:cancel`} onPress={onCancel} />
          <Btn title={t('cod_confirm')} icon="check" variant="teal" size="sm" style={{ flex: 1.4 }} loading={busy === `${o.id}:confirm`} onPress={onConfirm} />
          <IconBtn name="more" label={t('cx_more')} size={38} onPress={onMore} />
        </View>
      ) : onMore ? (
        <View style={{ flexDirection: 'row', justifyContent: 'flex-end' }}>
          <IconBtn name="more" label={t('cx_more')} size={36} onPress={onMore} />
        </View>
      ) : null}
    </View>
  )
}
