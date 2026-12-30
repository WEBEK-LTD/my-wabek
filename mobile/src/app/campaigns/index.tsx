// Campaigns: one message to many customers. GET /api/campaigns; the figures move while one is sending.
import React, { useState } from 'react'
import { FlatList, Pressable, RefreshControl, View } from 'react-native'
import { router } from 'expo-router'
import { useI18n } from '@/i18n'
import { useWT, type WorkKey } from '@/i18n/work'
import { useApi } from '@/lib/useApi'
import { CAMPAIGN_FILTERS, CAMPAIGN_TONE, campaignFigures, campaignState, inFilter, isActive, type Campaign, type CampaignFilter } from '@/lib/work/core'
import { C } from '@/lib/theme'
import { Chips, Empty, Loader, Ltr, Screen, T, TopBar } from '@/components/ui'
import { GateView, SearchBox } from '@/components/CrmKit'
import { Fab, Guard, Notice, ToneBadge, useCanEdit } from '@/components/GrowthKit'
import { DeliveryBar, useTroubleText } from '@/components/work/Campaign'

export default function Campaigns() {
  const wt = useWT()
  return (
    <Screen>
      <TopBar title={wt('wk_cp_title')} subtitle={wt('wk_cp_sub')} />
      <Guard perm="campaigns" area={wt('wk_cp_title')}><Body /></Guard>
    </Screen>
  )
}

function Body() {
  const wt = useWT()
  const canEdit = useCanEdit('campaigns')
  const [filter, setFilter] = useState<CampaignFilter>('all')
  const [q, setQ] = useState('')
  const [live, setLive] = useState(false)
  const d = useApi<{ campaigns: Campaign[] }>('/api/campaigns', { pollMs: live ? 5000 : 30000 })
  const all = d.data?.campaigns || []
  const sending = all.some(c => isActive(c))
  if (sending !== live) setLive(sending)
  if (d.error && !d.data) return <GateView error={d.error} area={wt('wk_cp_title')} onRetry={d.reload} />
  if (!d.data) return <Loader />
  const text = q.trim().toLowerCase()
  const rows = all.filter(c => inFilter(c, filter) && (!text || c.name.toLowerCase().includes(text)))
  const create = () => router.push('/campaigns/new')
  return (
    <View style={{ flex: 1 }}>
      <Chips items={CAMPAIGN_FILTERS.map(f => ({ key: f, label: wt(`wk_cp_f_${f}` as WorkKey), count: f === 'all' ? undefined : all.filter(c => inFilter(c, f)).length }))} value={filter} onChange={setFilter} />
      <FlatList
        data={rows}
        keyExtractor={c => c.id}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingTop: 10, paddingBottom: 110, flexGrow: 1 }}
        refreshControl={<RefreshControl refreshing={d.refreshing} onRefresh={d.refresh} tintColor={C.teal} />}
        ItemSeparatorComponent={() => <View style={{ height: 10 }} />}
        ListHeaderComponent={all.length || !canEdit ? (
          <View style={{ gap: 10, paddingBottom: 10 }}>
            {canEdit ? null : <Notice tone="info" icon="eye" text={wt('wk_cp_view_only')} />}
            {all.length > 6 ? <View style={{ paddingHorizontal: 16 }}><SearchBox value={q} onChange={setQ} placeholder={wt('wk_cp_search')} /></View> : null}
          </View>
        ) : undefined}
        renderItem={({ item }) => <CampaignCard c={item} />}
        ListEmptyComponent={all.length
          ? <Empty icon="send" title={wt('wk_cp_empty_filter')} />
          : <Empty icon="send" title={wt('wk_cp_empty')} subtitle={wt('wk_cp_empty_sub')} action={canEdit ? { label: wt('wk_cp_new'), onPress: create } : undefined} />}
      />
      {canEdit && all.length ? <Fab label={wt('wk_cp_new')} onPress={create} /> : null}
    </View>
  )
}

function CampaignCard({ c }: { c: Campaign }) {
  const { fmtNumber, fmtDate, fmtTime } = useI18n()
  const wt = useWT()
  const trouble = useTroubleText()(c)
  const f = campaignFigures(c)
  const state = campaignState(c)
  const label = wt(`wk_cp_s_${state}` as WorkKey)
  const at = state === 'scheduled' && c.scheduled_at ? c.scheduled_at : c.started_at || c.created_at
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${c.name}, ${label}`} onPress={() => router.push(`/campaigns/${c.id}`)}
      style={({ pressed }) => [{ marginHorizontal: 16, padding: 14, borderRadius: 20, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line, gap: 10 }, pressed && { opacity: 0.8 }]}>
      <View style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start' }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <T w="semibold" size={15} numberOfLines={1} style={{ alignSelf: 'flex-start' }}>{c.name}</T>
          <T size={12.5} color={C.muted} numberOfLines={1}>{`${wt('wk_cp_recipients', { n: fmtNumber(f.total) })} · ${fmtDate(at)} ${fmtTime(at)}`}</T>
        </View>
        <ToneBadge label={label} tone={CAMPAIGN_TONE[state] || 'neutral'} />
      </View>
      {f.processed ? (
        <>
          <DeliveryBar c={c} />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 16, rowGap: 4 }}>
            <Figure label={wt('wk_cp_sent')} value={fmtNumber(f.sent)} />
            <Figure label={wt('wk_cp_delivered')} value={`${fmtNumber(f.deliveredPct)}%`} />
            <Figure label={wt('wk_cp_read')} value={`${fmtNumber(f.readPct)}%`} />
            {f.failed ? <Figure label={wt('wk_cp_failed')} value={fmtNumber(f.failed)} color={C.danger} /> : null}
          </View>
        </>
      ) : null}
      {trouble ? <T size={12.5} color={C.warning} numberOfLines={2}>{trouble}</T> : null}
    </Pressable>
  )
}

function Figure({ label, value, color = C.ink }: { label: string; value: string; color?: string }) {
  return <View style={{ flexDirection: 'row', gap: 5 }}><T size={12.5} color={C.muted}>{label}</T><Ltr w="semibold" size={12.5} color={color}>{value}</Ltr></View>
}
