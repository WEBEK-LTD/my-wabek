import React from 'react'
import { Linking, RefreshControl, ScrollView, View } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import * as Clipboard from 'expo-clipboard'
import { Image } from 'expo-image'
import { useI18n, type Key } from '@/i18n'
import { api, ApiError } from '@/lib/api'
import { useApi } from '@/lib/useApi'
import { useFeatures } from '@/lib/features'
import { useMoney } from '@/lib/money'
import { C } from '@/lib/theme'
import {
  ORDER_TONE, PAYMENT_TONE, PROVIDER_NAMES, addressLine, amountDue, canRequestPayment, isDestructive, mapsUrl, payOptions,
  type OrderDetail, type OrderEvent, type OrderStatus, type PayMethods,
} from '@/lib/orders'
import { Avatar, Badge, Btn, Card, Divider, IconBtn, Loader, Ltr, Screen, T, TopBar, useToast } from '@/components/ui'
import { Icon, type IconName } from '@/components/Icon'
import { showOptions } from '@/components/Crm'
import { ActionBar, CardTitle, GateView, InfoRow, TimelineItem, usePrompt, useRunner } from '@/components/CrmKit'
import { usePhone } from '@/lib/usePhone'
import { dialDigits } from '@/lib/digits'

const EV_ICON: Record<string, IconName> = { created: 'sparkle', status: 'flag', payment: 'card', notification: 'whatsapp', address: 'pin', approval: 'shieldCheck', installments: 'calendar' }

export default function OrderScreen() {
  const { t, fmtDate, fmtTime } = useI18n()
  const money = useMoney()
  const { phoneText, who } = usePhone()
  const toast = useToast()
  const { busy, run } = useRunner(toast)
  const [prompt, ask] = usePrompt()
  const { id } = useLocalSearchParams<{ id: string }>()
  const d = useApi<OrderDetail>(id ? `/api/commerce/orders/${id}` : null)
  const canEdit = useFeatures().can({ feature: 'allow_commerce', perm: 'commerce', need: 'edit' })
  const data = d.data
  const order = data?.order

  if (d.loading && !order) return <Screen><TopBar title={t('orders_title')} /><Loader /></Screen>
  if (!data || !order) return <Screen><TopBar title={t('orders_title')} /><GateView error={d.error} area={t('hub_orders')} onRetry={d.reload} notFound="order_not_found" /></Screen>

  const st = (s: string) => t(`ord_st_${s}` as Key)
  const methodLabel = (m: string | null | undefined) => (m ? t(`pay_m_${m}` as Key) : '—')
  const name = who(order.customer_name, order.customer_phone, t('orders_no_name'))
  const dial = dialDigits(order.customer_phone)
  const due = amountDue(order)
  const address = addressLine(order.address)
  const map = mapsUrl(order.address)
  const payable = canRequestPayment(order) && !data.hold
  const windowError = (e: unknown) => (e instanceof ApiError && e.code === 'outside_window' ? t('ord_outside_window') : null)

  const moveTo = () => showOptions(t('ord_move_to'), data.next_statuses.map(s => ({
    label: st(s), destructive: isDestructive(s), run: () => void confirmMove(s),
  })), t('cancel'))

  const confirmMove = async (to: OrderStatus) => {
    const r = await ask({ title: t('ord_move_title', { status: st(to) }), message: t('ord_move_sub', { n: String(order.number) }), noInput: true, toggle: { label: t('ord_notify'), initial: true }, confirm: st(to), destructive: isDestructive(to) })
    if (!r) return
    await run('status', () => api(`/api/commerce/orders/${order.id}`, { method: 'PATCH', body: { status: to, notify: r.toggle } }), t('ord_status_changed', { status: st(to) }), d.silentReload)
  }

  const requestPayment = async () => {
    let methods: PayMethods | null = null
    try { methods = (await api<{ methods: PayMethods }>('/api/commerce/payment-accounts')).methods } catch (e) { toast(t('error_generic'), 'error'); return }
    const options = payOptions(methods, order.currency)
    if (!options.length) { toast(t('pay_none'), 'error'); return }
    showOptions(t('pay_link_title'), options.map(o => ({
      label: o.manual ? methodLabel(o.method) : `${methodLabel(o.method)} · ${PROVIDER_NAMES[o.provider] || o.provider}`,
      run: () => void sendPayment(o.provider, o.method),
    })), t('cancel'), t('pay_link_sub', { amount: money(due, order.currency) }))
  }

  const sendPayment = (provider: string, method: string) => run('pay', async () => {
    const r = await api<{ url: string | null; sent: { ok: boolean; error?: string } | null }>(`/api/commerce/orders/${order.id}/pay`, { method: 'POST', body: { provider, method, send: true } })
    if (r.url) await Clipboard.setStringAsync(r.url).catch(() => undefined)
    if (r.sent && r.sent.ok === false) toast(r.sent.error === 'outside_window' ? t('ord_outside_window') : t('pay_not_sent'), 'error')
    else toast(r.url ? t('pay_sent_copied') : t('pay_sent'))
  }, undefined, d.silentReload)

  const sendSummary = async () => {
    try {
      await api(`/api/commerce/orders/${order.id}/send`, { method: 'POST' })
      toast(t('ord_summary_sent'))
      d.silentReload()
    } catch (e) {
      const w = windowError(e)
      if (w) toast(w, 'error')
      else await run('summary', () => Promise.reject(e))
    }
  }

  const more = () => showOptions(t('order_n', { n: String(order.number) }), [
    ...(data.hold || !canEdit ? [] : [{ label: t('ord_send_summary'), run: () => void sendSummary() }]),
    ...(order.contact_id ? [{ label: t('task_open_customer'), run: () => router.push(`/contact/${order.contact_id}`) }] : []),
    ...(dial ? [{ label: t('cx_call'), run: () => void Linking.openURL(`tel:+${dial}`) }] : []),
  ], t('cancel'))

  const evText = (e: OrderEvent): string => {
    const details = e.details || {}
    switch (e.type) {
      case 'created': return t('ord_ev_created')
      case 'status': return t('ord_ev_status', { from: st(String(e.from_value)), to: st(String(e.to_value)) })
      case 'payment': return e.to_value === 'link'
        ? t('ord_ev_pay_link', { method: `${methodLabel(details.method as string)}${details.provider ? ` · ${PROVIDER_NAMES[String(details.provider)] || details.provider}` : ''}` })
        : t('ord_ev_payment', { status: t(`pay_st_${e.to_value}` as Key) })
      case 'notification': return details.ok === false ? t('ord_ev_notify_failed') : t('ord_ev_notified', { what: e.to_value === 'summary' ? t('ord_summary') : e.to_value?.startsWith('installment_') ? t('ord_installment_reminder') : st(String(e.to_value)) })
      case 'address': return t('ord_ev_address')
      case 'approval': return e.to_value === 'approved' ? t('ord_ev_approved') : t('ord_ev_rejected')
      case 'full_price': return t('ord_ev_full_price')
      case 'installments': return t('ord_ev_installments')
      default: return t('ev_note')
    }
  }
  const evTone = (e: OrderEvent) => (e.type === 'payment' ? 'success' : e.type === 'notification' ? (e.details?.ok === false ? 'danger' : 'brand') : e.type === 'status' ? (isDestructive(e.to_value as OrderStatus) ? 'danger' : 'violet') : 'brand') as 'success' | 'danger' | 'brand' | 'violet'

  const totals: { k: Key; v: number; neg?: boolean }[] = [
    { k: 'ord_subtotal', v: Number(order.subtotal) },
    ...(Number(order.discount_total) > 0 ? [{ k: 'ord_discount' as Key, v: Number(order.discount_total), neg: true }] : []),
    ...(Number(order.vat_total) > 0 ? [{ k: 'ord_vat' as Key, v: Number(order.vat_total) }] : []),
    ...(Number(order.delivery_fee) > 0 ? [{ k: 'ord_delivery' as Key, v: Number(order.delivery_fee) }] : []),
  ]

  return (
    <Screen>
      <TopBar title={t('order_n', { n: String(order.number) })} subtitle={`${fmtDate(order.created_at)} · ${fmtTime(order.created_at)}`}
        right={canEdit && !data.hold || order.contact_id || dial ? <IconBtn name="more" label={t('cx_more')} size={40} onPress={more} /> : undefined} />
      <ScrollView contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 32 }}
        refreshControl={<RefreshControl refreshing={d.refreshing} onRefresh={d.refresh} tintColor={C.teal} />}>
        <Card style={{ gap: 12 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <Badge label={st(order.status)} tone={ORDER_TONE[order.status]} dot />
            <Badge label={t(`pay_st_${order.payment_status}` as Key)} tone={PAYMENT_TONE[order.payment_status] || 'neutral'} />
            {order.approval_status === 'pending' ? <Badge label={t('ord_needs_approval')} tone="warning" /> : data.hold ? <Badge label={t('ord_ev_rejected')} tone="danger" /> : null}
          </View>
          {data.hold ? <T size={13} color={C.muted}>{t(data.hold === 'approval_pending' ? 'ord_hold_pending' : 'ord_hold_rejected')}</T> : null}
          {data.hold === 'approval_rejected' && canEdit ? (
            <Btn title={t('ord_full_price')} variant="outline" size="md" loading={busy === 'full_price'}
              onPress={() => void run('full_price', () => api(`/api/commerce/orders/${order.id}`, { method: 'PATCH', body: { approval: 'full_price' } }), t('ord_ev_full_price'), d.silentReload)} />
          ) : null}
          <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 12 }}>
            <View style={{ flex: 1 }}>
              <T size={12.5} color={C.muted}>{t('ord_total')}</T>
              <Ltr w="bold" size={30} style={{ lineHeight: 40, alignSelf: 'flex-start' }}>{money(order.total, order.currency)}</Ltr>
            </View>
            {due > 0 && order.status !== 'cancelled' ? (
              <View style={{ alignItems: 'flex-end' }}>
                <T size={12} color={C.muted}>{t('ord_due')}</T>
                <Ltr w="bold" size={16} color={C.warning}>{money(due, order.currency)}</Ltr>
              </View>
            ) : null}
          </View>
        </Card>

        <Card>
          <CardTitle>{t('task_customer')}</CardTitle>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <Avatar name={name} size={44} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <T w="semibold" size={15} numberOfLines={1}>{name}</T>
              {order.customer_phone ? <Ltr size={13} color={C.muted} style={{ alignSelf: 'flex-start' }}>{phoneText(order.customer_phone)}</Ltr> : null}
            </View>
            {dial ? <IconBtn name="call" label={t('cx_call')} size={40} onPress={() => void Linking.openURL(`tel:+${dial}`)} /> : null}
            {order.contact_id ? <IconBtn name="user" label={t('task_open_customer')} size={40} onPress={() => router.push(`/contact/${order.contact_id}`)} /> : null}
          </View>
          {address || data.zone ? (
            <View style={{ marginTop: 12, gap: 2 }}>
              <Divider />
              {address ? <InfoRow icon="pin" label={t('ord_address')} value={address} onPress={map ? () => void Linking.openURL(map) : undefined} last={!data.zone} /> : null}
              {data.zone ? <InfoRow icon="truck" label={t('ord_zone')} value={data.zone.name} last /> : null}
            </View>
          ) : null}
        </Card>

        <Card>
          <CardTitle>{t('ord_items', { n: String(data.items.length) })}</CardTitle>
          {data.items.map((it, i) => (
            <View key={it.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, borderBottomWidth: i === data.items.length - 1 ? 0 : 1, borderBottomColor: C.lineSoft }}>
              {it.image_url ? (
                <Image source={{ uri: it.image_url }} style={{ width: 44, height: 44, borderRadius: 12, backgroundColor: C.bg }} contentFit="cover" accessibilityIgnoresInvertColors />
              ) : (
                <View style={{ width: 44, height: 44, borderRadius: 12, backgroundColor: C.violetBg, alignItems: 'center', justifyContent: 'center' }}><Icon name="bag" size={18} color={C.violet} /></View>
              )}
              <View style={{ flex: 1, minWidth: 0 }}>
                <T w="medium" size={14} numberOfLines={2}>{it.name}</T>
                <Ltr size={12} color={C.muted}>{`${it.quantity} × ${money(it.unit_price, order.currency)}`}</Ltr>
              </View>
              <Ltr w="semibold" size={14}>{money(it.line_total, order.currency)}</Ltr>
            </View>
          ))}
          <View style={{ marginTop: 8, paddingTop: 10, borderTopWidth: 1, borderTopColor: C.line, gap: 6 }}>
            {totals.map(x => (
              <View key={x.k} style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <T size={13} color={C.muted}>{t(x.k)}</T>
                <Ltr size={13}>{`${x.neg ? '−' : ''}${money(x.v, order.currency)}`}</Ltr>
              </View>
            ))}
            <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
              <T w="bold" size={14.5}>{t('ord_total')}</T>
              <Ltr w="bold" size={14.5}>{money(order.total, order.currency)}</Ltr>
            </View>
            {Number(order.amount_paid) > 0 ? (
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <T size={13} color={C.success}>{t('ord_paid')}</T>
                <Ltr size={13} color={C.success}>{money(order.amount_paid, order.currency)}</Ltr>
              </View>
            ) : null}
          </View>
        </Card>

        {data.payments.length ? (
          <Card>
            <CardTitle>{t('ord_payments')}</CardTitle>
            {data.payments.map((p, i) => (
              <View key={p.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, borderBottomWidth: i === data.payments.length - 1 ? 0 : 1, borderBottomColor: C.lineSoft }}>
                <View style={{ width: 34, height: 34, borderRadius: 11, backgroundColor: C.successBg, alignItems: 'center', justifyContent: 'center' }}><Icon name="card" size={16} color={C.success} /></View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <T w="medium" size={13.5} numberOfLines={1}>{p.provider === 'manual' ? methodLabel(p.method) : `${methodLabel(p.method)} · ${PROVIDER_NAMES[p.provider] || p.provider}`}</T>
                  <T size={11.5} color={C.muted}>{fmtDate(p.paid_at || p.created_at, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</T>
                </View>
                <View style={{ alignItems: 'flex-end', gap: 3 }}>
                  <Ltr w="semibold" size={13.5}>{money(p.amount, p.currency)}</Ltr>
                  <Badge label={t(`pay_st_${p.status}` as Key)} tone={PAYMENT_TONE[p.status] || 'neutral'} />
                </View>
                {p.url && p.status === 'pending' ? <IconBtn name="copy" label={t('copy')} size={36} onPress={async () => { await Clipboard.setStringAsync(p.url!); toast(t('copied')) }} /> : null}
              </View>
            ))}
          </Card>
        ) : null}

        {order.notes ? (
          <Card>
            <CardTitle>{t('deal_notes')}</CardTitle>
            <T size={14} selectable>{order.notes}</T>
          </Card>
        ) : null}

        <Card>
          <CardTitle>{t('ord_timeline')}</CardTitle>
          {data.events.length === 0 ? <T size={13} color={C.muted}>{t('crm_no_activity')}</T> : [...data.events].reverse().map((e, i, arr) => (
            <TimelineItem key={e.id} icon={EV_ICON[e.type] || 'sparkle'} tone={evTone(e)} title={evText(e)}
              when={`${fmtDate(e.created_at, { day: 'numeric', month: 'short' })} · ${fmtTime(e.created_at)}${e.actor_id && data.actors[e.actor_id] ? ` · ${data.actors[e.actor_id]}` : ''}`}
              last={i === arr.length - 1} />
          ))}
        </Card>
      </ScrollView>
      {canEdit && (data.next_statuses.length || payable) ? (
        <ActionBar>
          {payable ? <Btn title={t('pay_link')} icon="card" variant="outline" size="md" style={{ flex: 1 }} loading={busy === 'pay'} onPress={() => void requestPayment()} /> : null}
          {data.next_statuses.length ? <Btn title={t('ord_move_to')} variant="teal" size="md" style={{ flex: 1.15 }} loading={busy === 'status'} onPress={moveTo} /> : null}
        </ActionBar>
      ) : null}
      {prompt}
    </Screen>
  )
}
