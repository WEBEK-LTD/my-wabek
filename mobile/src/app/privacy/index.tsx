// Privacy center: consent log (searchable by phone) and data requests (DSR) — read-only (crm/governance).
import React, { useEffect, useState } from 'react'
import { FlatList, RefreshControl, View } from 'react-native'
import { router } from 'expo-router'
import { useI18n } from '@/i18n'
import { useOpsT, type OpsKey } from '@/i18n/ops'
import { api } from '@/lib/api'
import { useApi } from '@/lib/useApi'
import type { ConsentAnswer, ConsentRecord, DataRequest, Person } from '@/lib/ops/types'
import { C } from '@/lib/theme'
import { Badge, Card, Chips, Empty, Loader, Screen, Segmented, TopBar } from '@/components/ui'
import { GateView, SearchBox, useDebounced } from '@/components/CrmKit'
import { Guard, MoreButton, Row } from '@/components/ops/OpsKit'

type Tab = 'consent' | 'requests'
type Status = 'all' | 'granted' | 'withdrawn'

export default function Privacy() {
  const o = useOpsT()
  const [tab, setTab] = useState<Tab>('consent')
  return (
    <Screen>
      <TopBar title={o('pv_title')} subtitle={o('pv_sub')} />
      <Guard feature="allow_privacy_center" perm="governance" area={o('pv_title')}>
        <View style={{ paddingHorizontal: 16, paddingBottom: 10 }}>
          <Segmented items={[{ key: 'consent', label: o('pv_consent') }, { key: 'requests', label: o('pv_requests') }]} value={tab} onChange={setTab} />
        </View>
        {tab === 'consent' ? <ConsentLog /> : <Requests />}
      </Guard>
    </Screen>
  )
}

function ConsentLog() {
  const o = useOpsT()
  const { fmtRelative } = useI18n()
  const [text, setText] = useState('')
  const phone = useDebounced(text.replace(/\D/g, ''))
  const [status, setStatus] = useState<Status>('all')
  const query = { limit: 30, page: 1, status: status === 'all' ? undefined : status, phone: phone.length >= 4 ? phone : undefined }
  const q = useApi<ConsentAnswer>('/api/governance/privacy/consent', { query })
  const [extra, setExtra] = useState<ConsentRecord[]>([])
  const [page, setPage] = useState(1)
  const [more, setMore] = useState(false)
  useEffect(() => { setExtra([]); setPage(1) }, [q.data])
  const rows = [...(q.data?.records || []), ...extra]
  const loadMore = async () => {
    if (more) return
    setMore(true)
    try {
      const r = await api<ConsentAnswer>('/api/governance/privacy/consent', { query: { ...query, page: page + 1 } })
      setExtra(x => [...x, ...r.records]); setPage(p => p + 1)
    } catch { /* tap again */ } finally { setMore(false) }
  }
  return (
    <FlatList data={rows} keyExtractor={r => r.id}
      refreshControl={<RefreshControl refreshing={q.refreshing} onRefresh={q.refresh} tintColor={C.teal} />}
      contentContainerStyle={{ paddingBottom: 40 }}
      ListHeaderComponent={
        <View style={{ gap: 10, paddingBottom: 12 }}>
          <SearchBox value={text} onChange={setText} placeholder={o('pv_search_phone')} style={{ marginHorizontal: 16 }} />
          <Chips items={(['all', 'granted', 'withdrawn'] as Status[]).map(k => ({ key: k, label: o(`pv_s_${k}` as OpsKey) }))} value={status} onChange={setStatus} />
        </View>
      }
      ListEmptyComponent={q.loading ? <Loader /> : q.error ? <GateView error={q.error} area={o('pv_title')} onRetry={q.reload} /> : <Empty icon="shield" title={o('pv_consent_empty')} />}
      renderItem={({ item: r, index }) => (
        <View style={{ marginHorizontal: 16 }}>
          <Card padded={false} style={{ overflow: 'hidden', marginBottom: index === rows.length - 1 ? 0 : 6 }}>
            <Row icon={r.status === 'granted' ? 'checkCircle' : 'xCircle'} tone={r.status === 'granted' ? 'success' : 'danger'}
              title={r.contact?.name || r.contact?.phone || r.phone || '—'}
              subtitle={`${o(`pv_purpose_${r.purpose}` as OpsKey)} · ${o(`pv_ch_${r.channel}` as OpsKey)}${r.law ? ` · ${o(`pv_law_${r.law}` as OpsKey)}` : ''}`}
              meta={fmtRelative(r.created_at)}
              right={<Badge label={o(`pv_s_${r.status}` as OpsKey)} tone={r.status === 'granted' ? 'success' : 'danger'} />}
              onPress={r.contact_id ? () => router.push(`/privacy/contact/${r.contact_id}`) : undefined} last />
          </Card>
        </View>
      )}
      ListFooterComponent={rows.length < (q.data?.total ?? 0) ? <MoreButton onPress={() => void loadMore()} loading={more} /> : undefined} />
  )
}

function Requests() {
  const o = useOpsT()
  const { fmtRelative } = useI18n()
  const q = useApi<{ requests: DataRequest[]; people: Person[] }>('/api/governance/privacy/requests')
  const list = q.data?.requests || []
  const by = (id: string | null) => q.data?.people.find(p => p.id === id)?.name
  return (
    <FlatList data={list} keyExtractor={r => r.id}
      refreshControl={<RefreshControl refreshing={q.refreshing} onRefresh={q.refresh} tintColor={C.teal} />}
      contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 40 }}
      ListEmptyComponent={q.loading ? <Loader /> : q.error ? <GateView error={q.error} area={o('pv_title')} onRetry={q.reload} /> : <Empty icon="doc" title={o('pv_requests_empty')} subtitle={o('pv_requests_empty_sub')} />}
      renderItem={({ item: r, index }) => (
        <Card padded={false} style={{ overflow: 'hidden', marginBottom: index === list.length - 1 ? 0 : 6 }}>
          <Row icon={r.kind === 'export' ? 'download' : 'trash'} tone={r.status === 'failed' ? 'danger' : r.kind === 'export' ? 'brand' : 'warning'}
            title={r.contact_label || '—'} subtitle={`${o(`pv_k_${r.kind}` as OpsKey)}${by(r.requested_by) ? ` · ${by(r.requested_by)}` : ''}`}
            meta={fmtRelative(r.created_at)}
            right={<Badge label={o(r.status === 'completed' ? 'pv_done' : 'pv_failed')} tone={r.status === 'completed' ? 'success' : 'danger'} />}
            onPress={r.contact_id ? () => router.push(`/privacy/contact/${r.contact_id}`) : undefined} last />
        </Card>
      )} />
  )
}
