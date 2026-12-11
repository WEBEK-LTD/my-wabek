// Recycle bin: restore deleted deals, customers, tasks and tickets (owner / team admin).
import React, { useState } from 'react'
import { FlatList, RefreshControl, View } from 'react-native'
import { useI18n } from '@/i18n'
import { useOpsT, type OpsKey } from '@/i18n/ops'
import { api, ApiError } from '@/lib/api'
import { useApi, useErrorText } from '@/lib/useApi'
import { useManager } from '@/lib/ops/useManager'
import type { BinItem, BinType, Person } from '@/lib/ops/types'
import { C } from '@/lib/theme'
import { Btn, Card, Chips, Empty, Loader, Screen, TopBar, useToast } from '@/components/ui'
import { GateView } from '@/components/CrmKit'
import { Guard, Row } from '@/components/ops/OpsKit'

type Filter = 'all' | BinType
const ICON = { deal: 'trend', contact: 'user', task: 'tasks', ticket: 'ticket' } as const
const ERRORS = ['not_found', 'expired', 'invalid', 'restore_conflict', 'restore_failed']

export default function RecycleBin() {
  const o = useOpsT()
  const { isManager } = useManager()
  return (
    <Screen>
      <TopBar title={o('rb_title')} subtitle={o('rb_sub')} />
      <Guard feature="allow_backups" area={o('rb_title')}>{isManager ? <Body /> : <Empty icon="shield" title={o('ops_owner_only')} />}</Guard>
    </Screen>
  )
}

function Body() {
  const o = useOpsT()
  const { fmtRelative, fmtDate } = useI18n()
  const toast = useToast()
  const errText = useErrorText()
  const [filter, setFilter] = useState<Filter>('all')
  const [busy, setBusy] = useState<string | null>(null)
  const q = useApi<{ items: BinItem[]; people: Person[] }>('/api/governance/recycle-bin', { query: { type: filter === 'all' ? undefined : filter } })
  const items = q.data?.items || []

  const restore = async (it: BinItem) => {
    setBusy(it.id)
    try {
      await api(`/api/governance/recycle-bin/${it.id}`, { method: 'POST' })
      q.setData(d => (d ? { ...d, items: d.items.filter(x => x.id !== it.id) } : d))
      toast(o('rb_restored', { name: it.label || o(`rb_t_${it.entity_type}` as OpsKey) }))
    } catch (e) {
      toast(e instanceof ApiError && e.code && ERRORS.includes(e.code) ? o(`rb_err_${e.code}` as OpsKey) : errText(e), 'error')
    } finally { setBusy(null) }
  }
  const by = (id: string | null) => q.data?.people.find(p => p.id === id)?.name

  return (
    <FlatList data={items} keyExtractor={i => i.id}
      refreshControl={<RefreshControl refreshing={q.refreshing} onRefresh={q.refresh} tintColor={C.teal} />}
      contentContainerStyle={{ paddingBottom: 40 }}
      ListHeaderComponent={<View style={{ paddingBottom: 12 }}><Chips items={(['all', 'deal', 'contact', 'task', 'ticket'] as Filter[]).map(k => ({ key: k, label: o(`rb_f_${k}` as OpsKey) }))} value={filter} onChange={setFilter} /></View>}
      ListEmptyComponent={q.loading ? <Loader /> : q.error ? <GateView error={q.error} area={o('rb_title')} onRetry={q.reload} /> : <Empty icon="trash" title={o('rb_empty')} />}
      renderItem={({ item: it, index }) => (
        <View style={{ marginHorizontal: 16 }}>
          <Card padded={false} style={{ overflow: 'hidden', marginBottom: index === items.length - 1 ? 0 : 6 }}>
            <Row icon={ICON[it.entity_type] || 'trash'} tone="neutral"
              title={it.label || o(`rb_t_${it.entity_type}` as OpsKey)}
              subtitle={`${o(`rb_t_${it.entity_type}` as OpsKey)} · ${o('rb_deleted', { when: fmtRelative(it.deleted_at) })}${by(it.deleted_by) ? ` · ${by(it.deleted_by)}` : ''}`}
              meta={o('rb_expires', { date: fmtDate(it.expires_at) })}
              right={<Btn title={o('rb_restore')} size="sm" variant="outline" loading={busy === it.id} onPress={() => void restore(it)} />}
              last />
          </Card>
        </View>
      )} />
  )
}
