// RFM segments with counts (GET /api/crm/insights/overview) and "create audience" (POST /api/segments — contacts section).
import React from 'react'
import { View } from 'react-native'
import { useI18n } from '@/i18n'
import { api } from '@/lib/api'
import { useApi } from '@/lib/useApi'
import { useMoney } from '@/lib/money'
import { useFeatures } from '@/lib/features'
import { C } from '@/lib/theme'
import { maxOf, pctOf } from '@/lib/sales/logic'
import { useSalesT, type SalesKey } from '@/i18n/sales'
import { Btn, Card, Empty, T, useToast } from '@/components/ui'
import { usePrompt, useRunner } from '@/components/CrmKit'
import { AreaScreen, BarRow } from '@/components/SalesKit'

const ORDER = ['champions', 'loyal', 'potential_loyalists', 'new_customers', 'promising', 'need_attention', 'about_to_sleep', 'at_risk', 'cant_lose', 'hibernating', 'lost']
const COLOR: Record<string, string> = { champions: C.successDot, loyal: C.success, potential_loyalists: C.teal, new_customers: C.blue, promising: C.tealLight, need_attention: '#E8A33D', about_to_sleep: C.warning, at_risk: C.dangerDot, cant_lose: C.danger, hibernating: C.faint, lost: C.lineStrong }

export default function Segments() {
  const { fmtNumber } = useI18n()
  const st = useSalesT()
  const money = useMoney()
  const toast = useToast()
  const { can } = useFeatures()
  const { run, busy } = useRunner(toast)
  const [prompt, ask] = usePrompt()
  const r = useApi<{ run: { currency: string | null; segments: Record<string, { count: number; revenue: number }> } | null }>('/api/crm/insights/overview')
  const segs = r.data?.run?.segments || {}
  const keys = ORDER.filter(k => segs[k]?.count)
  const mx = maxOf(keys.map(k => segs[k].count))
  const canAudience = can({ perm: 'contacts', need: 'edit' })

  const create = async (k: string) => {
    const label = st(`rfm_${k}` as SalesKey)
    const res = await ask({ title: st('in_audience'), message: st('in_audience_msg', { name: label }), initial: st('in_audience_name', { name: label }), required: true, confirm: st('in_audience_create') })
    if (!res) return
    void run(k, () => api('/api/segments', { method: 'POST', body: { name: res.text, description: label, operator: 'AND', conditions: [{ field: 'rfm_segment', operator: 'equals', value: k }] } }), st('in_audience_done'))
  }

  return (
    <AreaScreen title={st('in_segments')} subtitle={st('in_segments_sub')} area={st('in_title')} loading={r.loading && !r.data} error={!r.data ? r.error : null}
      onRetry={r.reload} refreshing={r.refreshing} onRefresh={r.refresh} footer={prompt}>
      {keys.length === 0 ? <Empty icon="users" title={st('in_segments_empty')} /> : keys.map(k => (
        <Card key={k} style={{ gap: 4 }}>
          <BarRow label={st(`rfm_${k}` as SalesKey)} value={fmtNumber(segs[k].count)} pct={pctOf(segs[k].count, mx)} color={COLOR[k] || C.teal}
            sub={st('in_seg_revenue', { v: money(segs[k].revenue, r.data?.run?.currency, { compact: true }) })} />
          <T size={12} color={C.muted}>{st(`rfm_${k}_hint` as SalesKey)}</T>
          {canAudience ? (
            <View style={{ flexDirection: 'row', marginTop: 4 }}>
              <Btn title={st('in_audience')} icon="userPlus" size="sm" variant="ghost" loading={busy === k} onPress={() => void create(k)} />
            </View>
          ) : null}
        </Card>
      ))}
    </AreaScreen>
  )
}
