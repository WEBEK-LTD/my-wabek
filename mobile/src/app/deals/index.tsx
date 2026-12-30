import React, { useEffect, useMemo, useState } from 'react'
import { ActivityIndicator, FlatList, Pressable, RefreshControl, ScrollView, View } from 'react-native'
import { router } from 'expo-router'
import { useI18n, type Key } from '@/i18n'
import { useLayout } from '@/lib/layout'
import { useApi } from '@/lib/useApi'
import { usePaged } from '@/lib/paged'
import { useMoney, sumByCurrency } from '@/lib/money'
import { C } from '@/lib/theme'
import { STATUS_TONE, bucketByStage, closeState, dateOnly, pickPipeline, weighted, type Deal, type DealStatus, type Pipeline, type Stage } from '@/lib/deals'
import { Avatar, Badge, Chips, Empty, Loader, Ltr, Screen, Segmented, T, TopBar } from '@/components/ui'
import { Icon } from '@/components/Icon'
import { showOptions } from '@/components/Crm'
import { GateView, PillButton, SearchBox, useDebounced } from '@/components/CrmKit'
import { usePhone } from '@/lib/usePhone'

type View_ = 'board' | 'list'
type ListStatus = DealStatus | 'all'

export default function Deals() {
  const { t, fmtNumber } = useI18n()
  const money = useMoney()
  const [view, setView] = useState<View_>('board')
  const [pipelineId, setPipelineId] = useState<string | null>(null)
  const [stageId, setStageId] = useState<string | null>(null)
  const [status, setStatus] = useState<ListStatus>('open')
  const [search, setSearch] = useState('')
  const q = useDebounced(search.trim())

  const pipes = useApi<{ pipelines: Pipeline[] }>('/api/crm/pipelines')
  const pipeline = pickPipeline(pipes.data?.pipelines || [], pipelineId)
  const stages = useMemo(() => pipeline?.stages || [], [pipeline])
  // The board holds the first 500 open deals (as on the web), the list goes on page by page.
  const board = useApi<{ deals: Deal[]; total: number }>(pipeline && view === 'board' ? '/api/crm/deals' : null, { query: { pipeline_id: pipeline?.id, status: 'open', limit: 500 }, pollMs: 60000 })
  const paged = usePaged<{ deals: Deal[]; total: number }, Deal>(pipeline && view === 'list' ? '/api/crm/deals' : null, { pipeline_id: pipeline?.id, status, q, sort: 'updated_at', order: 'desc' },
    { pick: r => r.deals, style: 'offset', size: 50, pollMs: 60000 })
  const deals = view === 'board' ? board : paged

  const columns = useMemo(() => bucketByStage(board.data?.deals || [], stages), [board.data, stages])
  // Board opens on the first stage that has deals.
  useEffect(() => {
    if (view !== 'board' || !stages.length) return
    if (stageId && stages.some(s => s.id === stageId)) return
    setStageId((stages.find(s => (columns[s.id] || []).length) || stages[0]).id)
  }, [view, stages, columns, stageId])

  const stage = stages.find(s => s.id === stageId) || null
  const stageDeals = stage ? columns[stage.id] || [] : []
  const stageById = useMemo(() => new Map(stages.map(s => [s.id, s])), [stages])
  const error = pipes.error || deals.error
  const loading = (pipes.loading && !pipes.data) || (deals.loading && !deals.data)

  const choosePipeline = () => showOptions(t('deals_pipeline'), (pipes.data?.pipelines || []).map(p => ({ label: p.name, run: () => { setPipelineId(p.id); setStageId(null) } })), t('cancel'))
  const refresh = () => { void pipes.refresh(); void deals.refresh() }
  const statusItems: { key: ListStatus; label: string }[] = [
    { key: 'open', label: t('deal_st_open') }, { key: 'won', label: t('deal_st_won') }, { key: 'lost', label: t('deal_st_lost') }, { key: 'all', label: t('cx_all') },
  ]

  const { tablet } = useLayout()
  // A tablet has room for the stages side by side, as on the web.
  const kanban = tablet && view === 'board'

  return (
    <Screen>
      <TopBar title={t('deals_title')} subtitle={pipeline?.name} />
      {error && !deals.data ? (
        <GateView error={error} area={t('hub_deals')} onRetry={() => { void pipes.reload(); void deals.reload() }} />
      ) : (
        <>
          <View style={{ paddingHorizontal: 16, gap: 10 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <View style={{ flex: 1 }}>
                <Segmented<View_> value={view} onChange={setView} items={[{ key: 'board', label: t('deals_board') }, { key: 'list', label: t('deals_list') }]} />
              </View>
              {(pipes.data?.pipelines.length || 0) > 1 ? <PillButton label={t('deals_pipeline')} icon="board" onPress={choosePipeline} /> : null}
            </View>
            {view === 'list' ? <SearchBox value={search} onChange={setSearch} placeholder={t('deals_search')} /> : null}
          </View>

          {kanban ? null : view === 'board' ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0, flexShrink: 0, marginTop: 12 }} contentContainerStyle={{ gap: 8, paddingHorizontal: 16 }}>
              {stages.map(s => {
                const on = s.id === stage?.id
                const n = (columns[s.id] || []).length
                return (
                  <Pressable key={s.id} accessibilityRole="tab" accessibilityState={{ selected: on }} accessibilityLabel={`${s.name} ${n}`} onPress={() => setStageId(s.id)}
                    style={{ height: 38, paddingHorizontal: 12, borderRadius: 12, flexDirection: 'row', alignItems: 'center', gap: 7, backgroundColor: on ? C.deep : C.surface, borderWidth: on ? 0 : 1, borderColor: C.line }}>
                    <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: s.color }} />
                    <T w={on ? 'semibold' : 'medium'} size={13} color={on ? C.onDeep : C.ink} numberOfLines={1}>{s.name}</T>
                    <View style={{ paddingHorizontal: 7, borderRadius: 99, backgroundColor: on ? C.green : C.lineSoft }}>
                      <T w="semibold" size={11} color={on ? C.deep : C.muted}>{fmtNumber(n)}</T>
                    </View>
                  </Pressable>
                )
              })}
            </ScrollView>
          ) : (
            <View style={{ marginTop: 12 }}><Chips<ListStatus> items={statusItems} value={status} onChange={setStatus} /></View>
          )}

          {loading ? <Loader /> : kanban ? (
            <ScrollView horizontal style={{ flex: 1 }} contentContainerStyle={{ gap: 12, padding: 16 }}>
              {stages.map(s => (
                <View key={s.id} style={{ width: 300, borderRadius: 22, backgroundColor: C.lineSoft, padding: 8 }}>
                  <StageHead stage={s} deals={columns[s.id] || []} currency={pipeline?.currency} named />
                  <FlatList
                    data={columns[s.id] || []}
                    keyExtractor={d => d.id}
                    showsVerticalScrollIndicator={false}
                    contentContainerStyle={{ gap: 8, paddingTop: 8, paddingBottom: 24 }}
                    refreshControl={<RefreshControl refreshing={pipes.refreshing || deals.refreshing} onRefresh={refresh} tintColor={C.teal} />}
                    renderItem={({ item }) => <DealCard deal={item} stage={s} showStage={false} />}
                    ListEmptyComponent={<T size={12.5} color={C.muted} style={{ textAlign: 'center', paddingVertical: 24 }}>{t('deals_stage_empty')}</T>}
                  />
                </View>
              ))}
            </ScrollView>
          ) : (
            <FlatList
              data={view === 'board' ? stageDeals : paged.items}
              onEndReachedThreshold={0.4}
              onEndReached={() => { if (view === 'list') void paged.loadMore() }}
              ListFooterComponent={view === 'list' && paged.loadingMore ? <ActivityIndicator color={C.teal} style={{ marginTop: 12 }} />
                : view === 'board' && (board.data?.total || 0) > 500 ? <T size={12} color={C.muted} style={{ textAlign: 'center' }}>{t('deals_first_n', { n: fmtNumber(500), total: fmtNumber(board.data!.total) })}</T> : undefined}
              keyExtractor={d => d.id}
              contentContainerStyle={{ padding: 16, paddingTop: 12, gap: 10, paddingBottom: 48, flexGrow: 1 }}
              refreshControl={<RefreshControl refreshing={pipes.refreshing || deals.refreshing} onRefresh={refresh} tintColor={C.teal} />}
              ListHeaderComponent={view === 'board' && stage ? (
                <StageHead stage={stage} deals={stageDeals} currency={pipeline?.currency} />
              ) : undefined}
              renderItem={({ item }) => <DealCard deal={item} stage={stageById.get(item.stage_id) || null} showStage={view === 'list'} />}
              ListEmptyComponent={view === 'board'
                ? <Empty icon="trend" title={t('deals_stage_empty')} subtitle={t('deals_empty_sub')} />
                : <Empty icon="trend" title={q ? t('cx_no_results') : t('deals_empty')} subtitle={q ? undefined : t('deals_empty_sub')} />}
            />
          )}
        </>
      )}
    </Screen>
  )
}

function StageHead({ stage, deals, currency, named }: { stage: Stage; deals: Deal[]; currency?: string | null; named?: boolean }) {
  const { t, fmtNumber } = useI18n()
  const money = useMoney()
  const totals = sumByCurrency(deals)
  const weightedTotals = sumByCurrency(deals.map(d => ({ value: weighted(d, stage), currency: d.currency })))
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 20, backgroundColor: C.deep, marginBottom: named ? 0 : 2 }}>
      <View style={{ width: 4, alignSelf: 'stretch', borderRadius: 2, backgroundColor: stage.color }} />
      <View style={{ flex: 1, minWidth: 0 }}>
        {named ? <T w="semibold" size={14} color={C.onDeep} numberOfLines={1}>{stage.name}</T> : null}
        <T size={12} color={C.onDeepMuted} numberOfLines={1}>{t('deals_in_stage', { n: fmtNumber(deals.length), p: fmtNumber(stage.probability) })}</T>
        <Ltr w="bold" size={named ? 18 : 22} color={C.onDeep} numberOfLines={1}>{totals.length ? totals.map(x => money(x.total, x.currency)).join(' · ') : money(0, currency)}</Ltr>
      </View>
      {weightedTotals.length ? (
        <View style={{ alignItems: 'flex-end' }}>
          <T size={11} color={C.onDeepMuted}>{t('deals_weighted')}</T>
          <Ltr w="semibold" size={13.5} color={C.green} numberOfLines={1}>{weightedTotals.map(x => money(x.total, x.currency, { compact: true })).join(' · ')}</Ltr>
        </View>
      ) : null}
    </View>
  )
}

function DealCard({ deal, stage, showStage }: { deal: Deal; stage: Stage | null; showStage: boolean }) {
  const { t, fmtDate } = useI18n()
  const money = useMoney()
  const close = deal.status === 'open' ? closeState(deal.expected_close_date) : null
  const closeColor = close === 'overdue' ? C.danger : close === 'soon' ? C.warning : C.muted
  const { who } = usePhone()
  const contact = deal.contact ? who(deal.contact.name, deal.contact.phone, '') : ''
  const owner = deal.owner_member?.name || deal.owner_member?.email || ''
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={deal.title} onPress={() => router.push(`/deals/${deal.id}`)}
      style={({ pressed }) => [{ padding: 14, borderRadius: 20, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line, gap: 8 }, pressed && { backgroundColor: C.surface2 }]}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
        <T w="semibold" size={15} style={{ flex: 1 }} numberOfLines={2}>{deal.title}</T>
        <Ltr w="bold" size={15} color={deal.status === 'lost' ? C.muted : C.ink}>{money(deal.value, deal.currency)}</Ltr>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        {showStage && stage ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
            <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: stage.color }} />
            <T size={12} color={C.muted} numberOfLines={1}>{stage.name}</T>
          </View>
        ) : null}
        {contact ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, maxWidth: '55%' }}>
            <Icon name="user" size={13} color={C.chipInk} />
            <T size={12} color={C.chipInk} numberOfLines={1}>{contact}</T>
          </View>
        ) : null}
        {deal.expected_close_date && deal.status === 'open' ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            <Icon name="clock" size={13} color={closeColor} />
            <T size={12} w={close === 'overdue' ? 'semibold' : 'regular'} color={closeColor}>{fmtDate(dateOnly(deal.expected_close_date), { day: 'numeric', month: 'short' })}</T>
          </View>
        ) : null}
        <View style={{ flex: 1 }} />
        {deal.status !== 'open' ? <Badge label={t(`deal_st_${deal.status}` as Key)} tone={STATUS_TONE[deal.status]} /> : null}
        {owner ? <Avatar name={owner} size={24} /> : null}
      </View>
    </Pressable>
  )
}
