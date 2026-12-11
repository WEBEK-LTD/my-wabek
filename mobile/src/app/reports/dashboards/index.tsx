// Custom dashboards this person can see (GET /api/reports/dashboards — allow_custom_dashboards + reports). Read-only here.
import React from 'react'
import { router } from 'expo-router'
import { useI18n } from '@/i18n'
import { useApi } from '@/lib/useApi'
import { C } from '@/lib/theme'
import { useSalesT } from '@/i18n/sales'
import { Empty } from '@/components/ui'
import { AreaScreen, NavCard, Note, openWeb } from '@/components/SalesKit'

interface Dash { id: string; name: string; description: string | null; visibility: string; widgets: unknown[]; mine: boolean }

export default function Dashboards() {
  const { fmtNumber } = useI18n()
  const st = useSalesT()
  const r = useApi<{ dashboards: Dash[]; default_id: string | null }>('/api/reports/dashboards')
  const list = r.data?.dashboards || []
  return (
    <AreaScreen title={st('rp_dashboards')} area={st('rp_dashboards')} loading={r.loading && !r.data} error={!r.data ? r.error : null}
      onRetry={r.reload} refreshing={r.refreshing} onRefresh={r.refresh}>
      {list.length === 0 ? <Empty icon="grid" title={st('db_empty')} /> : (
        <NavCard items={list.map(d => ({
          key: d.id, icon: 'grid' as const, title: d.id === r.data?.default_id ? `${d.name} ★` : d.name,
          subtitle: [d.description, st('db_n_widgets', { n: fmtNumber(d.widgets.length) }), d.visibility === 'team' ? st('db_team') : st('db_private')].filter(Boolean).join(' · '),
          tone: d.visibility === 'team' ? [C.violetBg, C.violet] as [string, string] : undefined,
          onPress: () => router.push({ pathname: '/reports/dashboards/[id]', params: { id: d.id } }),
        }))} />
      )}
      <Note text={st('db_edit_web')} action={{ label: st('open_web'), onPress: () => openWeb('/dashboard/reports/dashboards') }} />
    </AreaScreen>
  )
}
