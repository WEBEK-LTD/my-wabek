// Branches: cards with open-now status and 30-day KPIs.
// GET /api/crm/branches + /api/crm/branches/report?days= (b2b section, allow_branches; scoped to the member's branches).
import React, { useState } from 'react'
import { Linking, View } from 'react-native'
import { useI18n } from '@/i18n'
import { useApi } from '@/lib/useApi'
import { useMoney } from '@/lib/money'
import { C } from '@/lib/theme'
import { isOpenNow, localDayTime, type Hours } from '@/lib/sales/logic'
import { useSalesT } from '@/i18n/sales'
import { Badge, Card, Empty, IconBtn, Ltr, Segmented, T } from '@/components/ui'
import { AreaScreen, Grid, Kpi } from '@/components/SalesKit'

interface Branch { id: string; name: string; code: string | null; region: string | null; address: { line?: string; city?: string; map_url?: string } | null; hours: Hours | null; timezone: string | null; phone: string | null; is_active: boolean }
interface Kpis { contacts: number; open_deals: number; open_value: number; won_value: number; orders: number; revenue: number; upcoming: number; no_shows: number; past_appointments: number; open_totals?: Amount[]; won_totals?: Amount[]; revenue_totals?: Amount[] }
interface Amount { currency: string; value: number }
type Days = '7' | '30' | '90'

export default function Branches() {
  const { fmtNumber } = useI18n()
  const st = useSalesT()
  const money = useMoney()
  const [days, setDays] = useState<Days>('30')
  const b = useApi<{ branches: Branch[] }>('/api/crm/branches')
  const rep = useApi<{ currency: string; branches: Record<string, Kpis> }>('/api/crm/branches/report', { query: { days } })
  const list = b.data?.branches || []
  const cur = rep.data?.currency || ''
  const now = new Date()
  // Different currencies are never added up; an older server sends one sum.
  const sum = (list: Amount[] | undefined, one: number) => (list?.length ? list : [{ currency: cur, value: one }]).map(a => money(a.value, a.currency, { compact: true })).join(' + ')

  return (
    <AreaScreen title={st('br_title')} area={st('br_title')} loading={b.loading && !b.data} error={!b.data ? b.error : null}
      onRetry={b.reload} refreshing={b.refreshing || rep.refreshing} onRefresh={() => { b.refresh(); rep.refresh() }}>
      <Segmented<Days> value={days} onChange={setDays} items={(['7', '30', '90'] as Days[]).map(k => ({ key: k, label: st('last_n_days', { n: k }) }))} />
      {list.length === 0 ? <Empty icon="building" title={st('br_empty')} /> : list.map(x => {
        const open = x.is_active ? isOpenNow(x.hours, x.timezone || 'UTC', now) : false
        const k = rep.data?.branches[x.id]
        const today = x.hours ? x.hours[localDayTime(now, x.timezone || 'UTC').day] || [] : []
        return (
          <Card key={x.id} style={{ gap: 10, opacity: x.is_active ? 1 : 0.6 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <T w="bold" size={15.5} numberOfLines={1}>{x.name}</T>
                <T size={12} color={C.muted} numberOfLines={1}>{[x.code, x.region, x.address?.city].filter(Boolean).join(' · ') || ' '}</T>
              </View>
              {!x.is_active ? <Badge label={st('br_inactive')} /> : open === null ? <Badge label={st('br_no_hours')} /> : <Badge tone={open ? 'success' : 'danger'} dot label={open ? st('br_open') : st('br_closed')} />}
            </View>
            {today.length ? <Ltr size={12} color={C.muted}>{`${st('br_today')}: ${today.map(h => `${h.open}–${h.close}`).join(', ')}`}</Ltr> : null}
            {k ? (
              <Grid>
                <Kpi label={st('co_won')} value={sum(k.won_totals, k.won_value)} tone={C.success} />
                <Kpi label={st('co_open_deals')} value={`${fmtNumber(k.open_deals)} · ${sum(k.open_totals, k.open_value)}`} />
                <Kpi label={st('br_orders')} value={`${fmtNumber(k.orders)} · ${sum(k.revenue_totals, k.revenue)}`} />
                <Kpi label={st('br_upcoming')} value={fmtNumber(k.upcoming)} />
                {k.past_appointments ? <Kpi label={st('br_noshows')} value={`${fmtNumber(k.no_shows)} / ${fmtNumber(k.past_appointments)}`} tone={k.no_shows ? C.warning : undefined} /> : null}
                <Kpi label={st('br_customers')} value={fmtNumber(k.contacts)} />
              </Grid>
            ) : null}
            {x.phone || x.address?.map_url ? (
              <View style={{ flexDirection: 'row', gap: 8 }}>
                {x.phone ? <IconBtn name="call" label={st('call')} size={40} onPress={() => void Linking.openURL(`tel:${x.phone}`)} /> : null}
                {x.address?.map_url ? <IconBtn name="pin" label={st('br_map')} size={40} onPress={() => void Linking.openURL(x.address!.map_url!)} /> : null}
              </View>
            ) : null}
          </Card>
        )
      })}
    </AreaScreen>
  )
}
