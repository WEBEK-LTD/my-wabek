import React, { useState } from 'react'
import { FlatList, RefreshControl, View } from 'react-native'
import { useI18n } from '@/i18n'
import { useGT, type GrowthKey } from '@/i18n/growth'
import { api, API_URL } from '@/lib/api'
import { useApi } from '@/lib/useApi'
import { useFeatures } from '@/lib/features'
import { useMoney } from '@/lib/money'
import { C } from '@/lib/theme'
import { WA_LINK_CHANNELS, conversionPct, waLinkUrl, type WaLinkChannel } from '@/lib/growth/core'
import type { WaLink, WaNumber } from '@/lib/growth/types'
import { Badge, Btn, Empty, Field, Loader, Screen, T, TopBar, useToast } from '@/components/ui'
import { GateView, useRunner } from '@/components/CrmKit'
import { Fab, Guard, LinkBox, OptionChips, Panel, Sheet, Tiles, useCanEdit } from '@/components/GrowthKit'

interface Answer { links: WaLink[]; numbers: WaNumber[]; plan: { allowed: boolean; limit: number; used: number } }
interface Report { locked: boolean; currency?: string; totals?: { leads: number; conversions: number; revenue: number; cost: number; roas: number | null }; from?: string; to?: string }

export default function Links() {
  const gt = useGT()
  return (
    <Screen>
      <TopBar title={gt('gr_links')} subtitle={gt('gr_links_sub')} />
      <Guard feature={['allow_wa_links', 'allow_ads_attribution']} perm="ads" area={gt('gr_links')}><Body /></Guard>
    </Screen>
  )
}

function Body() {
  const { fmtNumber } = useI18n()
  const gt = useGT()
  const money = useMoney()
  const { hasFeature } = useFeatures()
  const canEdit = useCanEdit('ads')
  const [creating, setCreating] = useState(false)
  const d = useApi<Answer>('/api/crm/wa-links')
  const report = useApi<Report>(hasFeature('allow_ads_attribution') ? '/api/crm/ads/report' : null)
  const tot = report.data && !report.data.locked ? report.data.totals : null
  if (d.error && !d.data) return <GateView error={d.error} area={gt('gr_links')} onRetry={d.reload} />
  const p = d.data?.plan
  return (
    <View style={{ flex: 1 }}>
      <FlatList
        data={d.data?.links || []}
        keyExtractor={l => l.id}
        contentContainerStyle={{ paddingBottom: 110, flexGrow: 1 }}
        refreshControl={<RefreshControl refreshing={d.refreshing} onRefresh={() => { void d.refresh(); void report.refresh() }} tintColor={C.teal} />}
        ListHeaderComponent={
          <View style={{ gap: 12, paddingBottom: 10 }}>
            {d.loading && !d.data ? <Loader /> : null}
            {tot ? (
              <>
                <T w="semibold" size={13} color={C.muted} style={{ paddingHorizontal: 22 }}>{gt('gr_k_ads_30d')}</T>
                <Tiles items={[
                  { label: gt('gr_k_leads'), value: fmtNumber(tot.leads), tone: 'brand' },
                  { label: gt('gr_k_conversions'), value: fmtNumber(tot.conversions), tone: 'success' },
                  { label: gt('gr_k_revenue'), value: money(tot.revenue, report.data?.currency || null, { compact: true }) },
                ]} />
              </>
            ) : null}
            {p && p.limit >= 0 ? <T size={12} color={C.muted} style={{ paddingHorizontal: 18 }}>{gt('gr_k_usage', { n: fmtNumber(p.used), max: fmtNumber(p.limit) })}</T> : null}
          </View>
        }
        ItemSeparatorComponent={() => <View style={{ height: 10 }} />}
        renderItem={({ item }) => {
          const conv = conversionPct(item.leads, item.conversions)
          return (
            <Panel style={{ gap: 8 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <T w="semibold" size={15} style={{ flex: 1 }} numberOfLines={1}>{item.name}</T>
                <Badge label={gt(`gr_kc_${item.channel}` as GrowthKey)} tone="brand" />
                {!item.is_active ? <Badge label={gt('gr_paused')} /> : null}
              </View>
              <View style={{ flexDirection: 'row', gap: 14, flexWrap: 'wrap' }}>
                <T size={12.5} color={C.muted}>{gt('gr_k_clicks_n', { n: fmtNumber(item.clicks ?? 0) })}</T>
                <T size={12.5} color={C.muted}>{gt('gr_k_leads_n', { n: fmtNumber(item.leads) })}</T>
                <T size={12.5} color={C.muted}>{gt('gr_k_conv_n', { n: fmtNumber(item.conversions), pct: conv === null ? '—' : `${fmtNumber(conv)}%` })}</T>
              </View>
              <LinkBox url={waLinkUrl(API_URL, item.code)} shareText={item.prefilled_text || undefined} />
            </Panel>
          )
        }}
        ListEmptyComponent={d.loading && !d.data ? undefined : <Empty icon="link" title={gt('gr_k_empty')} subtitle={gt('gr_k_empty_sub')} />}
      />
      {canEdit && hasFeature('allow_wa_links') ? <Fab label={gt('gr_k_new')} onPress={() => setCreating(true)} /> : null}
      <CreateSheet visible={creating} numbers={d.data?.numbers || []} onClose={() => setCreating(false)} onDone={d.silentReload} />
    </View>
  )
}

function CreateSheet({ visible, numbers, onClose, onDone }: { visible: boolean; numbers: WaNumber[]; onClose: () => void; onDone: () => void }) {
  const gt = useGT()
  const toast = useToast()
  const { busy, run } = useRunner(toast)
  const [name, setName] = useState('')
  const [channel, setChannel] = useState<WaLinkChannel>('ad')
  const [text, setText] = useState('')
  const [num, setNum] = useState<string | null>(null)
  const [shareTitle, setShareTitle] = useState('')
  const [shareDesc, setShareDesc] = useState('')
  const chosen = num || numbers.find(n => n.is_default)?.id || numbers[0]?.id || null
  const [created, setCreated] = useState<WaLink | null>(null)
  const submit = () => run('create', async () => {
    const r = await api<{ link: WaLink }>('/api/crm/wa-links', { method: 'POST', body: { name: name.trim(), channel, prefilled_text: text.trim() || undefined, instance_id: chosen, share_title: shareTitle.trim() || undefined, share_description: shareDesc.trim() || undefined } })
    setCreated(r.link)
  }, gt('gr_k_created'), onDone)
  const close = () => { setCreated(null); setName(''); setText(''); setShareTitle(''); setShareDesc(''); onClose() }
  return (
    <Sheet visible={visible} title={created ? created.name : gt('gr_k_new')} onClose={close}>
      {created ? (
        <View style={{ gap: 12, paddingBottom: 12 }}>
          <T size={13} color={C.muted}>{gt('gr_k_created_sub')}</T>
          <LinkBox url={waLinkUrl(API_URL, created.code)} shareText={created.prefilled_text || undefined} />
          <Btn title={gt('gr_done')} variant="teal" size="md" onPress={close} />
        </View>
      ) : numbers.length === 0 ? (
        <Empty icon="phone" title={gt('gr_k_no_number')} />
      ) : (
        <View style={{ gap: 12, paddingBottom: 12 }}>
          <Field label={gt('gr_k_name')} value={name} onChangeText={setName} maxLength={120} placeholder={gt('gr_k_name_ph')} />
          <T w="semibold" size={13}>{gt('gr_k_channel')}</T>
          <OptionChips<WaLinkChannel> value={channel} onChange={setChannel} items={WA_LINK_CHANNELS.map(c => ({ key: c, label: gt(`gr_kc_${c}` as GrowthKey) }))} />
          {numbers.length > 1 ? (
            <>
              <T w="semibold" size={13}>{gt('gr_k_number')}</T>
              <OptionChips<string> value={chosen} onChange={setNum} items={numbers.map(n => ({ key: n.id, label: n.display_name || n.name || `+${n.phone_number}` }))} />
            </>
          ) : null}
          <Field label={gt('gr_k_text')} value={text} onChangeText={setText} maxLength={500} multiline placeholder={gt('gr_k_text_ph')} />
          <T w="semibold" size={13}>{gt('gr_k_share')}</T>
          <T size={12} color={C.muted}>{gt('gr_k_share_hint')}</T>
          <Field label={gt('gr_k_share_title')} value={shareTitle} onChangeText={setShareTitle} maxLength={100} />
          <Field label={gt('gr_k_share_desc')} value={shareDesc} onChangeText={setShareDesc} maxLength={200} multiline placeholder={gt('gr_k_share_desc_ph')} />
          <Btn title={gt('gr_k_create')} variant="teal" size="md" disabled={!name.trim() || !chosen} loading={busy === 'create'} onPress={() => void submit()} />
        </View>
      )}
    </Sheet>
  )
}
