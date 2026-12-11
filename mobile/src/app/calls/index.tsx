// AI phone bot: call log with this month's numbers, outcome filters and callbacks (crm/voice-video).
import React, { useEffect, useState } from 'react'
import { FlatList, RefreshControl, View } from 'react-native'
import { router } from 'expo-router'
import { useI18n } from '@/i18n'
import { useOpsT, type OpsKey } from '@/i18n/ops'
import { api } from '@/lib/api'
import { useApi } from '@/lib/useApi'
import { callbackCalls, fmtDuration, type Tone } from '@/lib/ops/logic'
import type { CallItem, CallsPage } from '@/lib/ops/types'
import { C } from '@/lib/theme'
import { Badge, Card, Chips, Empty, IconBtn, Loader, Screen, T, TopBar } from '@/components/ui'
import { GateView, Stat } from '@/components/CrmKit'
import { Guard, MoreButton, Row } from '@/components/ops/OpsKit'

type Filter = 'all' | 'callbacks' | 'voicemail' | 'booked' | 'order' | 'lead' | 'forwarded'
const FILTERS: Filter[] = ['all', 'callbacks', 'voicemail', 'booked', 'order', 'lead', 'forwarded']
const OUTCOME_TONE: Record<string, Tone | 'brand'> = {
  answered: 'brand', booked: 'success', order: 'success', lead: 'success', forwarded: 'neutral', callback: 'warning', voicemail: 'warning',
  cap_reached: 'danger', disabled: 'neutral', abandoned: 'neutral',
}

export default function Calls() {
  const o = useOpsT()
  return (
    <Screen>
      <TopBar title={o('calls_title')} subtitle={o('calls_sub')}
        right={<IconBtn name="phone" label={o('calls_numbers')} size={40} onPress={() => router.push('/calls/numbers')} />} />
      <Guard feature="allow_voice_bot" perm="voice_video" area={o('calls_title')}><CallList /></Guard>
    </Screen>
  )
}

function CallList() {
  const o = useOpsT()
  const { fmtNumber, fmtRelative } = useI18n()
  const [filter, setFilter] = useState<Filter>('all')
  const query = filter === 'all' || filter === 'callbacks' ? { limit: filter === 'callbacks' ? 100 : 30 } : { outcome: filter, limit: 30 }
  const q = useApi<CallsPage>('/api/voice/calls', { query, pollMs: 30000 })
  const [extra, setExtra] = useState<CallItem[]>([])
  const [cursor, setCursor] = useState<string | null>(null)
  const [more, setMore] = useState(false)

  useEffect(() => { setExtra([]); setCursor(q.data?.next_before ?? null) }, [q.data])

  const loadMore = async () => {
    if (!cursor || more) return
    setMore(true)
    try {
      const r = await api<CallsPage>('/api/voice/calls', { query: { ...query, before: cursor } })
      setExtra(x => [...x, ...r.calls])
      setCursor(r.next_before)
    } catch { /* tap again */ } finally { setMore(false) }
  }

  if (q.loading && !q.data) return <Loader />
  if (q.error && !q.data) return <GateView error={q.error} area={o('calls_title')} onRetry={q.reload} />
  const all = [...(q.data?.calls || []), ...extra]
  const rows = filter === 'callbacks' ? callbackCalls(all) : all
  const s = q.data?.stats

  return (
    <FlatList
      data={rows}
      keyExtractor={c => c.id}
      refreshControl={<RefreshControl refreshing={q.refreshing} onRefresh={q.refresh} tintColor={C.teal} />}
      contentContainerStyle={{ paddingBottom: 40 }}
      ListHeaderComponent={
        <View style={{ gap: 12, paddingBottom: 12 }}>
          {s ? (
            <View style={{ paddingHorizontal: 16, gap: 8 }}>
              <T w="semibold" size={13} color={C.muted}>{o('calls_this_month')}</T>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Stat value={fmtNumber(s.calls)} label={o('calls_stat_calls')} />
                <Stat value={fmtNumber(Math.round(s.minutes))} label={o('calls_stat_minutes')} />
              </View>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Stat value={fmtNumber(s.booked)} label={o('calls_stat_booked')} tone="success" />
                <Stat value={fmtNumber(s.handed_off)} label={o('calls_stat_handoff')} tone="warning" />
                <Stat value={fmtDuration(s.avg_seconds)} label={o('calls_stat_avg')} />
              </View>
            </View>
          ) : null}
          <Chips items={FILTERS.map(f => ({ key: f, label: o(`calls_f_${f}` as OpsKey) }))} value={filter} onChange={setFilter} />
        </View>
      }
      ListEmptyComponent={<Empty icon="call" title={filter === 'callbacks' ? o('calls_no_callbacks') : o('calls_empty')} subtitle={o('calls_empty_sub')} />}
      renderItem={({ item: c, index }) => (
        <View style={{ marginHorizontal: 16 }}>
          <Card padded={false} style={{ overflow: 'hidden', marginBottom: index === rows.length - 1 ? 0 : 8 }}>
            <Row
              icon={c.voicemail ? 'mail' : 'call'}
              tone={c.outcome ? OUTCOME_TONE[c.outcome] : c.status === 'failed' ? 'danger' : 'brand'}
              title={c.contact?.name || c.from_number || o('calls_unknown')}
              ltrTitle={!c.contact?.name}
              subtitle={c.summary || (c.status === 'in_progress' ? o('calls_live') : o('calls_no_summary'))}
              meta={`${fmtRelative(c.started_at)} · ${fmtDuration(c.duration_seconds)}${c.number?.label ? ` · ${c.number.label}` : ''}`}
              right={<View style={{ alignItems: 'flex-end', gap: 4 }}>
                {c.outcome ? <Badge label={o(`calls_o_${c.outcome}` as OpsKey)} tone={toneToBadge(OUTCOME_TONE[c.outcome])} /> : c.status === 'in_progress' ? <Badge label={o('calls_live')} tone="brand" dot /> : null}
                {c.callback_task_id ? <Badge label={o('calls_callback_task')} tone="warning" /> : null}
              </View>}
              onPress={() => router.push(`/calls/${c.id}`)}
              last
            />
          </Card>
        </View>
      )}
      ListFooterComponent={cursor ? <MoreButton onPress={() => void loadMore()} loading={more} /> : undefined}
    />
  )
}

const toneToBadge = (tone: Tone | 'brand' | undefined): 'neutral' | 'success' | 'danger' | 'warning' | 'brand' => (tone || 'neutral')
