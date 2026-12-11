// Routing rules, read-only (GET /api/crm/automation/routing + meta for names). Editing stays on the web.
import React from 'react'
import { View } from 'react-native'
import { useI18n } from '@/i18n'
import { useApi } from '@/lib/useApi'
import { C } from '@/lib/theme'
import { useSalesT, type SalesKey } from '@/i18n/sales'
import { Badge, Card, Empty, Ltr, T } from '@/components/ui'
import { AreaScreen, Note, openWeb } from '@/components/SalesKit'

interface Route {
  id: string; name: string; position: number; is_active: boolean; match_type: string; match_config: Record<string, unknown> | null
  target_members: string[]; strategy: string | null; set_priority: string | null; hit_count: number; last_hit_at: string | null
}

const matchText = (c: Record<string, unknown> | null): string => {
  if (!c) return ''
  const vals = Object.values(c).flatMap(v => (Array.isArray(v) ? v : [v])).filter(v => typeof v === 'string' || typeof v === 'number')
  return vals.slice(0, 6).join(', ')
}

export default function Routing() {
  const { fmtNumber, fmtRelative } = useI18n()
  const st = useSalesT()
  const r = useApi<{ rules: Route[] }>('/api/crm/automation/routing')
  const meta = useApi<{ people: { id: string; name: string }[] }>('/api/crm/automation/meta')
  const nameOf = (id: string) => meta.data?.people.find(p => p.id === id)?.name || '—'
  const rules = r.data?.rules || []

  return (
    <AreaScreen title={st('au_routing')} area={st('au_routing')} loading={r.loading && !r.data} error={!r.data ? r.error : null}
      onRetry={r.reload} refreshing={r.refreshing} onRefresh={() => { r.refresh(); meta.refresh() }}>
      {rules.length === 0 ? <Empty icon="forward" title={st('ro_empty')} /> : rules.map((x, i) => (
        <Card key={x.id} style={{ gap: 6, opacity: x.is_active ? 1 : 0.65 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Ltr w="bold" size={13} color={C.muted}>{`${i + 1}.`}</Ltr>
            <T w="bold" size={15} style={{ flex: 1 }} numberOfLines={1}>{x.name}</T>
            <Badge tone={x.is_active ? 'success' : 'neutral'} dot label={x.is_active ? st('au_active') : st('au_paused')} />
          </View>
          <T size={13}>{`${st(`ro_match_${x.match_type}` as SalesKey)}${matchText(x.match_config) ? `: ${matchText(x.match_config)}` : ''}`}</T>
          <T size={12.5} color={C.muted}>{st('ro_to', { names: x.target_members.map(nameOf).join(', ') || '—' })}</T>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {x.set_priority && x.set_priority !== 'normal' ? <Badge tone="warning" label={st(`ro_priority_${x.set_priority}` as SalesKey)} /> : null}
            <Badge label={st('ro_hits', { n: fmtNumber(x.hit_count || 0) })} />
            {x.last_hit_at ? <Badge label={fmtRelative(x.last_hit_at)} /> : null}
          </View>
        </Card>
      ))}
      <Note text={st('ro_edit_web')} action={{ label: st('open_web'), onPress: () => openWeb('/dashboard/crm/assignment') }} />
    </AreaScreen>
  )
}
