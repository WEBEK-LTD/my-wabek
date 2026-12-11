// Audit trail: who changed what, read-only, with search, record type and period filters (crm/governance).
import React, { useEffect, useMemo, useState } from 'react'
import { Alert, FlatList, RefreshControl, View } from 'react-native'
import { useI18n } from '@/i18n'
import { useOpsT, type OpsKey } from '@/i18n/ops'
import { api } from '@/lib/api'
import { useApi } from '@/lib/useApi'
import { auditQuery, daysAgo } from '@/lib/ops/logic'
import type { AuditAnswer, AuditEvent } from '@/lib/ops/types'
import { C } from '@/lib/theme'
import { Card, Chips, Empty, Loader, Screen, TopBar } from '@/components/ui'
import { GateView, SearchBox, useDebounced } from '@/components/CrmKit'
import { Guard, MoreButton, Row } from '@/components/ops/OpsKit'

type Entity = 'all' | 'deal' | 'contact' | 'task' | 'ticket' | 'order' | 'settings' | 'team' | 'security' | 'session'
const ENTITIES: Entity[] = ['all', 'deal', 'contact', 'task', 'ticket', 'order', 'settings', 'team', 'security', 'session']
type Period = '1' | '7' | '30' | 'all'
const VIA_ICON = { dashboard: 'globe', api: 'key', mobile: 'phone', system: 'bolt', agency: 'building' } as const

export default function Audit() {
  const o = useOpsT()
  return (
    <Screen>
      <TopBar title={o('au_title')} subtitle={o('au_sub')} />
      <Guard feature="allow_audit_log" perm="governance" area={o('au_title')}><Body /></Guard>
    </Screen>
  )
}

function Body() {
  const o = useOpsT()
  const { fmtRelative, fmtDate, fmtTime } = useI18n()
  const [text, setText] = useState('')
  const q = useDebounced(text)
  const [entity, setEntity] = useState<Entity>('all')
  const [period, setPeriod] = useState<Period>('30')
  const filters = useMemo(() => ({ q, entity: entity === 'all' ? undefined : entity, from: period === 'all' ? undefined : daysAgo(Number(period)) }), [q, entity, period])
  const first = useApi<AuditAnswer>('/api/governance/audit', { query: auditQuery({ ...filters, page: 1 }) })
  const [extra, setExtra] = useState<AuditEvent[]>([])
  const [page, setPage] = useState(1)
  const [more, setMore] = useState(false)
  useEffect(() => { setExtra([]); setPage(1) }, [first.data])

  const events = [...(first.data?.events || []), ...extra]
  const total = first.data?.total ?? 0
  const loadMore = async () => {
    if (more || events.length >= total) return
    setMore(true)
    try {
      const r = await api<AuditAnswer>('/api/governance/audit', { query: auditQuery({ ...filters, page: page + 1 }) })
      setExtra(x => [...x, ...r.events]); setPage(p => p + 1)
    } catch { /* tap again */ } finally { setMore(false) }
  }
  const who = (e: AuditEvent) => e.actor_label || first.data?.people.find(p => p.id === e.actor_id)?.name || o('au_system')
  const details = (e: AuditEvent) => Alert.alert(e.summary || e.action, [
    `${o('au_by')}: ${who(e)}`,
    `${o('au_when')}: ${fmtDate(e.created_at)} ${fmtTime(e.created_at)}`,
    `${o('au_action')}: ${e.action}`,
    `${o('au_record')}: ${e.entity_type}${e.entity_id ? ` · ${e.entity_id}` : ''}`,
    `${o('au_via')}: ${o(`au_via_${e.via}` as OpsKey)}`,
    e.ip_address ? `IP: ${e.ip_address}` : '',
  ].filter(Boolean).join('\n'))

  return (
    <FlatList data={events} keyExtractor={e => e.id}
      refreshControl={<RefreshControl refreshing={first.refreshing} onRefresh={first.refresh} tintColor={C.teal} />}
      contentContainerStyle={{ paddingBottom: 40 }}
      ListHeaderComponent={
        <View style={{ gap: 10, paddingBottom: 12 }}>
          <SearchBox value={text} onChange={setText} placeholder={o('au_search')} style={{ marginHorizontal: 16 }} />
          <Chips items={ENTITIES.map(k => ({ key: k, label: o(`au_e_${k}` as OpsKey) }))} value={entity} onChange={setEntity} />
          <Chips items={(['1', '7', '30', 'all'] as Period[]).map(k => ({ key: k, label: o(`au_p_${k}` as OpsKey) }))} value={period} onChange={setPeriod} />
        </View>
      }
      ListEmptyComponent={first.loading ? <Loader /> : first.error ? <GateView error={first.error} area={o('au_title')} onRetry={first.reload} /> : <Empty icon="list" title={o('au_empty')} />}
      renderItem={({ item: e, index }) => (
        <View style={{ marginHorizontal: 16 }}>
          <Card padded={false} style={{ overflow: 'hidden', marginBottom: index === events.length - 1 ? 0 : 6 }}>
            <Row icon={VIA_ICON[e.via] || 'list'} title={e.summary || e.action} subtitle={`${who(e)} · ${e.entity_type}`} meta={fmtRelative(e.created_at)} onPress={() => details(e)} last />
          </Card>
        </View>
      )}
      ListFooterComponent={events.length < total ? <MoreButton onPress={() => void loadMore()} loading={more} /> : undefined} />
  )
}
