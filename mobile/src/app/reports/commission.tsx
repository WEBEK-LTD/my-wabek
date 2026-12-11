// The signed-in person's commission statement (GET /api/reports/commissions/statement — allow_sales_goals, own data).
import React, { useState } from 'react'
import { View } from 'react-native'
import { useI18n } from '@/i18n'
import { useApi } from '@/lib/useApi'
import { useMoney } from '@/lib/money'
import { C } from '@/lib/theme'
import { useSalesT } from '@/i18n/sales'
import { Badge, Card, Ltr, Segmented, T } from '@/components/ui'
import { CardTitle } from '@/components/CrmKit'
import { AreaScreen, Grid, Kpi } from '@/components/SalesKit'

interface Statement {
  range: { from: string; to: string }; currency: string
  statement: { plan_name: string | null; total_value: number; total_commission: number; effective_rate: number | null; lines: { id: string; title: string; closed_at: string | null; value: number; commission: number; detail: string }[] }
  payout: { amount: number; currency: string; paid_at: string } | null
}
type Period = 'this' | 'last'

function monthRange(which: Period, now = new Date()) {
  const y = now.getFullYear(), m = now.getMonth() - (which === 'last' ? 1 : 0)
  const start = new Date(y, m, 1), end = new Date(y, m + 1, 0)
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  return { from: iso(start), to: iso(end) }
}

export default function Commission() {
  const { fmtDate, fmtNumber } = useI18n()
  const st = useSalesT()
  const money = useMoney()
  const [period, setPeriod] = useState<Period>('this')
  const r = useApi<Statement>('/api/reports/commissions/statement', { query: monthRange(period) })
  const d = r.data
  const s = d?.statement
  const m = (v: number) => money(v, d?.currency)

  return (
    <AreaScreen title={st('rp_commission')} subtitle={s?.plan_name || undefined} area={st('rp_commission')} loading={r.loading && !d} error={!d ? r.error : null}
      onRetry={r.reload} refreshing={r.refreshing} onRefresh={r.refresh}>
      <Segmented<Period> value={period} onChange={setPeriod} items={[{ key: 'this', label: st('rp_this_month') }, { key: 'last', label: st('rp_last_month') }]} />
      {s ? (
        <>
          <Grid>
            <Kpi label={st('rp_commission_total')} value={m(s.total_commission)} tone={C.success} />
            <Kpi label={st('rp_sales_total')} value={m(s.total_value)} />
            <Kpi label={st('rp_rate')} value={s.effective_rate == null ? '—' : `${fmtNumber(Math.round(s.effective_rate * 10) / 10)}%`} />
            <Kpi label={st('rp_deals_won')} value={fmtNumber(s.lines.length)} />
          </Grid>
          {d?.payout ? <Badge tone="success" dot label={st('rp_paid_on', { date: fmtDate(d.payout.paid_at), amount: money(d.payout.amount, d.payout.currency) })} /> : null}
          {!s.plan_name ? <T size={13} color={C.muted}>{st('rp_no_plan')}</T> : null}
          <Card>
            <CardTitle>{st('rp_lines')}</CardTitle>
            {s.lines.length === 0 ? <T size={13} color={C.muted}>{st('rp_no_lines')}</T> : s.lines.map((l, i) => (
              <View key={l.id} style={{ flexDirection: 'row', gap: 10, paddingVertical: 10, borderBottomWidth: i === s.lines.length - 1 ? 0 : 1, borderBottomColor: C.lineSoft }}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <T w="semibold" size={13.5} numberOfLines={1}>{l.title}</T>
                  <T size={11.5} color={C.muted} numberOfLines={1}>{[l.closed_at ? fmtDate(l.closed_at, { day: 'numeric', month: 'short' }) : '', l.detail].filter(Boolean).join(' · ')}</T>
                </View>
                <View style={{ alignItems: 'flex-end' }}>
                  <Ltr w="bold" size={13.5} color={C.success}>{m(l.commission)}</Ltr>
                  <Ltr size={11.5} color={C.muted}>{m(l.value)}</Ltr>
                </View>
              </View>
            ))}
          </Card>
        </>
      ) : null}
    </AreaScreen>
  )
}
