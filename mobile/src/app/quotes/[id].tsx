import React from 'react'
import { RefreshControl, ScrollView, View } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import { useI18n } from '@/i18n'
import { useGT, type GrowthKey } from '@/i18n/growth'
import { api } from '@/lib/api'
import { useApi } from '@/lib/useApi'
import { useMoney } from '@/lib/money'
import { C } from '@/lib/theme'
import { QUOTE_TONE, quoteDecided } from '@/lib/growth/core'
import type { QuoteRow } from '@/lib/growth/types'
import { Btn, Loader, Ltr, Screen, T, TopBar, useToast } from '@/components/ui'
import { showOptions } from '@/components/Crm'
import { ActionBar, GateView, InfoRow, TimelineItem, usePrompt, useRunner } from '@/components/CrmKit'
import { Guard, LinkBox, Panel, ToneBadge, useCanEdit } from '@/components/GrowthKit'
import { usePhone } from '@/lib/usePhone'
import { dialDigits } from '@/lib/digits'

interface Detail { quote: QuoteRow; link: string; views: { id: string; started_at: string; seconds: number; device: string | null }[] }

export default function QuoteDetail() {
  const gt = useGT()
  return (
    <Screen edges={['top']}>
      <Guard feature="allow_quotes" perm="growth" area={gt('gr_quotes')}><Body /></Guard>
    </Screen>
  )
}

function Body() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { t, fmtDate, fmtRelative, fmtNumber } = useI18n()
  const gt = useGT()
  const money = useMoney()
  const { phoneText } = usePhone()
  const toast = useToast()
  const { busy, run } = useRunner(toast)
  const [prompt, ask] = usePrompt()
  const canEdit = useCanEdit('growth')
  const d = useApi<Detail>(id ? `/api/growth/quotes/${id}` : null)
  const q = d.data?.quote

  if (d.error && !d.data) return <><TopBar title={gt('gr_quotes')} /><GateView error={d.error} area={gt('gr_quotes')} onRetry={d.reload} notFound="gate_not_found" /></>
  if (!q) return <><TopBar title={gt('gr_quotes')} /><Loader /></>

  const decided = quoteDecided(q.status)
  const send = async () => {
    if (!dialDigits(q.customer_phone)) { toast(gt('gr_q_need_phone'), 'error'); return }
    const r = await ask({ title: gt('gr_q_send_title', { number: q.number }), message: gt('gr_q_send_sub', { phone: phoneText(q.customer_phone) }), noInput: true, confirm: gt('gr_send') })
    if (r) await run('send', () => api(`/api/growth/quotes/${q.id}/send`, { method: 'POST' }), gt('gr_q_sent_toast'), d.silentReload)
  }
  const more = () => showOptions(q.number, [
    ...(q.contact_id ? [{ label: gt('gr_open_contact'), run: () => router.push(`/contact/${q.contact_id}`) }] : []),
    ...(q.deal_id ? [{ label: gt('gr_open_deal'), run: () => router.push(`/deals/${q.deal_id}`) }] : []),
    ...(canEdit ? [{ label: gt('gr_delete'), destructive: true, run: () => void remove() }] : []),
  ], t('cancel'))
  const remove = async () => {
    const r = await ask({ title: gt('gr_q_delete_title', { number: q.number }), noInput: true, confirm: gt('gr_delete'), destructive: true })
    if (r) await run('delete', () => api(`/api/growth/quotes/${q.id}`, { method: 'DELETE' }), gt('gr_deleted'), () => router.back())
  }

  const timeline: { icon: 'doc' | 'send' | 'eye' | 'checkCircle' | 'xCircle'; tone: 'neutral' | 'brand' | 'violet' | 'success' | 'danger'; title: string; at: string; body?: string | null }[] = [
    { icon: 'doc', tone: 'neutral', title: gt('gr_q_ev_created'), at: q.created_at },
    ...(q.sent_at ? [{ icon: 'send' as const, tone: 'brand' as const, title: gt('gr_q_ev_sent'), at: q.sent_at }] : []),
    ...(q.first_viewed_at ? [{ icon: 'eye' as const, tone: 'violet' as const, title: gt('gr_q_ev_viewed', { n: q.view_count, s: fmtNumber(Math.round(q.view_seconds / 60)) }), at: q.first_viewed_at }] : []),
    ...(q.accepted_at ? [{ icon: 'checkCircle' as const, tone: 'success' as const, title: gt('gr_q_ev_accepted'), at: q.accepted_at, body: q.decision_name }] : []),
    ...(q.declined_at ? [{ icon: 'xCircle' as const, tone: 'danger' as const, title: gt('gr_q_ev_declined'), at: q.declined_at, body: q.decline_reason }] : []),
  ]

  return (
    <View style={{ flex: 1 }}>
      <TopBar title={q.number} subtitle={q.title || undefined} right={<Btn title={t('cx_more')} variant="outline" size="sm" onPress={more} />} />
      <ScrollView contentContainerStyle={{ paddingBottom: 24, gap: 14 }} refreshControl={<RefreshControl refreshing={d.refreshing} onRefresh={d.refresh} tintColor={C.teal} />}>
        <Panel>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <View style={{ flex: 1, gap: 4 }}>
              <T size={12.5} color={C.muted}>{gt('gr_q_total')}</T>
              <Ltr w="bold" size={26} style={{ alignSelf: 'flex-start' }}>{money(q.total, q.currency)}</Ltr>
            </View>
            <ToneBadge label={gt(`gr_qs_${q.status}` as GrowthKey)} tone={QUOTE_TONE[q.status] || 'neutral'} />
          </View>
          <View>
            <InfoRow icon="user" label={gt('gr_q_customer')} value={q.customer_name || q.customer_company || '—'} />
            {q.customer_phone ? <InfoRow icon="phone" label={gt('gr_q_customer_phone')} value={phoneText(q.customer_phone)} ltr /> : null}
            <InfoRow icon="calendar" label={gt('gr_q_valid')} value={q.valid_until ? fmtDate(q.valid_until) : '—'} last />
          </View>
        </Panel>

        {q.items?.length ? (
          <Panel title={gt('gr_q_items')}>
            {q.items.map((it, i) => (
              <View key={i} style={{ flexDirection: 'row', gap: 10, paddingVertical: 6, borderBottomWidth: i === q.items!.length - 1 ? 0 : 1, borderBottomColor: C.lineSoft }}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <T size={14} numberOfLines={2}>{it.name}</T>
                  <Ltr size={12} color={C.muted} style={{ alignSelf: 'flex-start' }}>{`${fmtNumber(it.qty)} × ${money(it.unit_price, q.currency)}`}</Ltr>
                </View>
                <Ltr w="semibold" size={14}>{money(it.net, q.currency)}</Ltr>
              </View>
            ))}
            {q.tax_total ? <InfoRow label={gt('gr_q_tax')} value={money(q.tax_total, q.currency)} ltr last /> : null}
          </Panel>
        ) : null}

        <Panel title={gt('gr_q_link')}>
          <LinkBox url={d.data!.link} shareText={gt('gr_q_share_text', { number: q.number })} />
          <T size={12} color={C.muted}>{gt('gr_q_link_hint')}</T>
        </Panel>

        <Panel title={gt('gr_q_activity')}>
          {timeline.map((e, i) => <TimelineItem key={i} icon={e.icon} tone={e.tone} title={e.title} when={`${fmtDate(e.at)} · ${fmtRelative(e.at)}`} body={e.body} last={i === timeline.length - 1} />)}
        </Panel>
      </ScrollView>
      {canEdit && !decided ? (
        <ActionBar>
          <Btn title={q.sent_at ? gt('gr_q_resend') : gt('gr_q_send_wa')} icon="whatsapp" variant="teal" size="md" style={{ flex: 1 }} loading={busy === 'send'} onPress={() => void send()} />
        </ActionBar>
      ) : null}
      {prompt}
    </View>
  )
}
