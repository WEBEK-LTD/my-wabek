// Last full week's report (GET /api/reports/weekly-preview — allow_weekly_report + reports section). Nothing is sent.
import React from 'react'
import { Share, View } from 'react-native'
import { useI18n } from '@/i18n'
import { useApi } from '@/lib/useApi'
import { C } from '@/lib/theme'
import { useSalesT } from '@/i18n/sales'
import { Btn, Card, T } from '@/components/ui'
import { CardTitle } from '@/components/CrmKit'
import { AreaScreen, Grid, Kpi } from '@/components/SalesKit'

interface Weekly {
  values: { period: string; leads: string; won: string; revenue: string; response: string; top: string; issues: string[] }
  whatsapp: string
}

export default function WeeklyReport() {
  const { lang } = useI18n()
  const st = useSalesT()
  const r = useApi<Weekly>('/api/reports/weekly-preview', { query: { lang } })
  const v = r.data?.values
  return (
    <AreaScreen title={st('rp_weekly')} subtitle={v?.period} area={st('rp_weekly')} loading={r.loading && !r.data} error={!r.data ? r.error : null}
      onRetry={r.reload} refreshing={r.refreshing} onRefresh={r.refresh}>
      {v ? (
        <>
          <Grid>
            <Kpi label={st('wk_leads')} value={v.leads} />
            <Kpi label={st('rp_deals_won')} value={v.won} />
            <Kpi label={st('rp_revenue')} value={v.revenue} tone={C.success} />
            <Kpi label={st('wk_response')} value={v.response} />
          </Grid>
          <Card>
            <T size={13} color={C.muted}>{st('wk_top')}</T>
            <T w="bold" size={16}>{v.top}</T>
          </Card>
          <Card>
            <CardTitle>{st('wk_issues')}</CardTitle>
            {v.issues.length === 0 ? <T size={13} color={C.success}>{st('wk_no_issues')}</T>
              : v.issues.map(x => <View key={x} style={{ flexDirection: 'row', gap: 8, paddingVertical: 4 }}><T color={C.warning}>•</T><T size={13.5} style={{ flex: 1 }}>{x}</T></View>)}
          </Card>
          <Btn title={st('wk_share')} icon="send" variant="teal" onPress={() => void Share.share({ message: r.data!.whatsapp })} />
        </>
      ) : null}
    </AreaScreen>
  )
}
