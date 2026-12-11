// Morning brief: the person's day; owners and admins also see the team and suggestions.
// GET /api/reports/brief (allow_morning_brief, any person of the account).
import React from 'react'
import { View } from 'react-native'
import { router } from 'expo-router'
import { useI18n } from '@/i18n'
import { useApi } from '@/lib/useApi'
import { C } from '@/lib/theme'
import { useFeatures } from '@/lib/features'
import { useSalesT, type SalesKey } from '@/i18n/sales'
import { Avatar, Card, Ltr, T } from '@/components/ui'
import { CardTitle } from '@/components/CrmKit'
import { AreaScreen, Grid, Kpi, NavCard } from '@/components/SalesKit'
import type { IconName } from '@/components/Icon'

interface Day {
  member_id: string; name: string; tasks_today: number; tasks_overdue: number; appointments_today: number; hot_leads: number
  unanswered: number; deals_overdue: number; deals_stalled: number; goal_pct?: number | null; goal_expected_pct?: number | null; goal_days_left?: number | null
}
interface Brief {
  day: string; manager: boolean; me: Day | null
  team: { totals: Omit<Day, 'member_id' | 'name'> & { unanswered_unassigned: number }; people: Day[]; suggestions: { code: string; params: Record<string, string | number>; link: string }[] } | null
}

const SUGGEST_ICON: Record<string, IconName> = {
  reply_waiting: 'chat', reassign_unanswered: 'users', clear_overdue_tasks: 'tasks', follow_hot_leads: 'star',
  unstick_deals: 'trend', update_overdue_deals: 'clock', goal_behind: 'trophy', all_clear: 'checkCircle',
}
/** Web dashboard link → app screen. */
const ROUTE: Record<string, string> = { '/dashboard/chat': '/inbox', '/dashboard/crm/tasks': '/tasks', '/dashboard/crm/deals': '/deals', '/dashboard/reports/goals': '/reports/goals', '/dashboard/reports': '/reports' }

export default function MorningBrief() {
  const { fmtNumber, fmtDate } = useI18n()
  const st = useSalesT()
  const { can } = useFeatures()
  const r = useApi<Brief>('/api/reports/brief')
  const d = r.data
  const n = (v: number | null | undefined) => fmtNumber(v || 0)
  const tiles = (x: Omit<Day, 'member_id' | 'name'>) => (
    <Grid>
      <Kpi label={st('br_unanswered')} value={n(x.unanswered)} tone={x.unanswered ? C.danger : undefined} />
      <Kpi label={st('br_tasks_today')} value={n(x.tasks_today)} />
      <Kpi label={st('br_tasks_overdue')} value={n(x.tasks_overdue)} tone={x.tasks_overdue ? C.danger : undefined} />
      <Kpi label={st('br_appointments')} value={n(x.appointments_today)} />
      <Kpi label={st('br_hot_leads')} value={n(x.hot_leads)} tone={x.hot_leads ? C.warning : undefined} />
      <Kpi label={st('br_deals_attention')} value={n((x.deals_overdue || 0) + (x.deals_stalled || 0))} />
    </Grid>
  )

  return (
    <AreaScreen title={st('rp_brief')} subtitle={d ? fmtDate(`${d.day}T12:00:00`, { weekday: 'long', day: 'numeric', month: 'long' }) : undefined}
      area={st('rp_brief')} loading={r.loading && !d} error={!d ? r.error : null} onRetry={r.reload} refreshing={r.refreshing} onRefresh={r.refresh}>
      {d?.me ? (
        <>
          <T w="bold" size={16}>{st('br_your_day')}</T>
          {tiles(d.me)}
          {d.me.goal_pct != null ? (
            <Card>
              <T size={13}>{st('br_goal_line', { pct: fmtNumber(Math.round(d.me.goal_pct)), expected: fmtNumber(Math.round(d.me.goal_expected_pct || 0)), days: fmtNumber(d.me.goal_days_left || 0) })}</T>
            </Card>
          ) : null}
        </>
      ) : null}
      {d?.team ? (
        <>
          <NavCard items={d.team.suggestions.map((s, i) => ({
            key: `${s.code}${i}`, icon: SUGGEST_ICON[s.code] || 'sparkle',
            title: st(`br_s_${s.code}` as SalesKey, Object.fromEntries(Object.entries(s.params).map(([k, v]) => [k, typeof v === 'number' ? fmtNumber(v) : v]))),
            onPress: () => router.push((ROUTE[s.link] || '/reports') as never),
          }))} />
          <T w="bold" size={16}>{st('br_team_day')}</T>
          {tiles(d.team.totals)}
          {d.team.totals.unanswered_unassigned ? <T size={12.5} color={C.danger}>{st('br_unassigned', { n: n(d.team.totals.unanswered_unassigned) })}</T> : null}
          <Card>
            <CardTitle>{st('br_people')}</CardTitle>
            {d.team.people.map((p, i) => (
              <View key={p.member_id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 9, borderBottomWidth: i === d.team!.people.length - 1 ? 0 : 1, borderBottomColor: C.lineSoft }}>
                <Avatar name={p.name} size={32} />
                <T w="medium" size={13.5} style={{ flex: 1 }} numberOfLines={1}>{p.name}</T>
                <Ltr size={12} color={p.unanswered ? C.danger : C.muted}>{`💬 ${n(p.unanswered)}`}</Ltr>
                <Ltr size={12} color={p.tasks_overdue ? C.danger : C.muted}>{`✓ ${n(p.tasks_today)}/${n(p.tasks_overdue)}`}</Ltr>
              </View>
            ))}
          </Card>
        </>
      ) : null}
      {d && can({ feature: 'allow_sales_goals' }) ? (
        <NavCard items={[{ key: 'comm', icon: 'cash', title: st('rp_commission'), subtitle: st('rp_commission_sub'), onPress: () => router.push('/reports/commission') }]} />
      ) : null}
    </AreaScreen>
  )
}
