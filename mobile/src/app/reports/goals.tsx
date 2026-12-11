// Sales goals with progress (GET /api/reports/goals — allow_sales_goals + reports section). Creating goals stays on the web.
import React, { useState } from 'react'
import { View } from 'react-native'
import { useI18n } from '@/i18n'
import { useApi } from '@/lib/useApi'
import { useMoney } from '@/lib/money'
import { C } from '@/lib/theme'
import { paceTone } from '@/lib/sales/logic'
import { useSalesT, type SalesKey } from '@/i18n/sales'
import { Badge, Card, Empty, Ltr, Segmented, T } from '@/components/ui'
import { AreaScreen, Note, Progress, openWeb } from '@/components/SalesKit'

interface Goal {
  id: string; name: string | null; scope: 'member' | 'team'; member_id: string | null; member_name: string | null
  metric: string; period: string; period_start: string; period_end: string; target: number; currency: string | null
  progress: { actual: number; target: number; pct: number; expected_pct: number; projected: number; pace: string; days_left: number }
}
type Scope = 'current' | 'past'
const TONE_COLOR = { success: C.successDot, brand: C.teal, warning: '#E8A33D', danger: C.dangerDot, neutral: C.lineStrong } as const

export default function Goals() {
  const { fmtNumber, fmtDate } = useI18n()
  const st = useSalesT()
  const money = useMoney()
  const [scope, setScope] = useState<Scope>('current')
  const r = useApi<{ goals: Goal[]; currency: string; today: string }>('/api/reports/goals', { query: { scope } })
  const goals = r.data?.goals || []
  const val = (g: Goal, v: number) => (g.metric === 'revenue' ? money(v, g.currency || r.data?.currency, { compact: true }) : fmtNumber(Math.round(v)))
  const day = (d: string) => fmtDate(`${d}T12:00:00`, { day: 'numeric', month: 'short' })

  return (
    <AreaScreen title={st('rp_goals')} area={st('rp_goals')} loading={r.loading && !r.data} error={!r.data ? r.error : null}
      onRetry={r.reload} refreshing={r.refreshing} onRefresh={r.refresh}>
      <Segmented<Scope> value={scope} onChange={setScope} items={[{ key: 'current', label: st('rp_goals_current') }, { key: 'past', label: st('rp_goals_past') }]} />
      {goals.length === 0 ? <Empty icon="trophy" title={st('rp_goals_empty')} subtitle={st('rp_goals_empty_sub')} /> : goals.map(g => {
        const tone = paceTone(g.progress.pace)
        return (
          <Card key={g.id} style={{ gap: 8 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <T w="bold" size={15} numberOfLines={1}>{g.name || st(`rp_metric_${g.metric}` as SalesKey)}</T>
                <T size={12} color={C.muted} numberOfLines={1}>{`${g.scope === 'team' ? st('rp_team_goal') : g.member_name || ''} · ${day(g.period_start)} – ${day(g.period_end)}`}</T>
              </View>
              <Badge label={st(`rp_pace_${g.progress.pace}` as SalesKey)} tone={tone} />
            </View>
            <Progress pct={g.progress.pct} expected={g.progress.pace === 'done' || g.progress.pace === 'missed' ? null : g.progress.expected_pct} color={TONE_COLOR[tone]} />
            <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 6 }}>
              <Ltr w="bold" size={14}>{`${val(g, g.progress.actual)} / ${val(g, g.target)}`}</Ltr>
              <Ltr size={12} color={C.muted} style={{ flex: 1 }}>{`${fmtNumber(g.progress.pct)}%`}</Ltr>
              {g.progress.days_left > 0 ? <T size={12} color={C.muted}>{st('rp_days_left', { n: fmtNumber(g.progress.days_left) })}</T> : null}
            </View>
            {g.progress.pace !== 'done' && g.progress.days_left > 0 ? <T size={12} color={C.muted}>{st('rp_projected', { v: val(g, g.progress.projected) })}</T> : null}
          </Card>
        )
      })}
      <Note text={st('rp_goals_web')} action={{ label: st('open_web'), onPress: () => openWeb('/dashboard/reports/goals') }} />
    </AreaScreen>
  )
}
