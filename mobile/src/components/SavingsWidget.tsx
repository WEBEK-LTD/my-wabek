// "WABEK saved you" (platform-growth #128) on the app home: this month's
// automation savings. Rendered only when the plan has allow_savings_widget and
// the member may see the "apps" section.
import React from 'react'
import { View } from 'react-native'
import { useI18n } from '@/i18n'
import { useGT } from '@/i18n/growth'
import { useApi } from '@/lib/useApi'
import { useFeatures } from '@/lib/features'
import { useMoney } from '@/lib/money'
import { C, shadow } from '@/lib/theme'
import { savingsShown, topMoney, type SavingsValue } from '@/lib/growth/core'
import type { SavingsAnswer } from '@/lib/growth/types'
import { Ltr, T } from './ui'
import { Icon, type IconName } from './Icon'

const ICON: Record<SavingsValue['key'], IconName> = { auto_replies: 'bolt', cod: 'cash', carts: 'bag', receipts: 'doc', no_shows: 'calendar' }

export function SavingsWidget() {
  const { ready, can } = useFeatures()
  const show = ready && can({ feature: 'allow_savings_widget', perm: 'apps' })
  return show ? <Savings /> : null
}

function Savings() {
  const { fmtNumber } = useI18n()
  const gt = useGT()
  const money = useMoney()
  const d = useApi<SavingsAnswer>('/api/platform-growth/savings')
  if (!d.data) return null
  const shown = savingsShown(d.data.metrics, d.data.hidden)
  const line = (m: SavingsValue): [string, string] => {
    switch (m.key) {
      case 'auto_replies': return [gt('gr_sv_hours', { n: fmtNumber(m.hours) }), gt('gr_sv_hours_sub', { n: fmtNumber(m.replies) })]
      case 'cod': return [money(m.money_saved, m.currency), gt('gr_sv_cod_sub', { n: fmtNumber(m.avoided) })]
      case 'carts': { const t = topMoney(m.revenue); return [t ? money(t.amount, t.currency) : fmtNumber(m.recovered), gt('gr_sv_carts_sub', { n: fmtNumber(m.recovered) })] }
      case 'receipts': { const t = topMoney(m.amount); return [t ? money(t.amount, t.currency) : fmtNumber(m.matched), gt('gr_sv_receipts_sub', { n: fmtNumber(m.matched) })] }
      case 'no_shows': { const t = topMoney(m.value); return [t ? money(t.amount, t.currency) : fmtNumber(m.kept), gt('gr_sv_noshows_sub', { n: fmtNumber(m.kept) })] }
    }
  }
  return (
    <View style={[{ marginTop: 12, marginHorizontal: 16, padding: 16, borderRadius: 22, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line, gap: 10 }, shadow.card, { shadowOpacity: 0.05 }]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <View style={{ width: 36, height: 36, borderRadius: 12, backgroundColor: C.successBg, alignItems: 'center', justifyContent: 'center' }}><Icon name="sparkle" size={18} color={C.success} /></View>
        <View style={{ flex: 1 }}>
          <T w="bold" size={15} accessibilityRole="header">{gt('gr_sv_title')}</T>
          <T size={12} color={C.muted}>{d.data.partial ? gt('gr_sv_this_month') : d.data.month}</T>
        </View>
      </View>
      {shown.length === 0 ? <T size={13} color={C.muted}>{gt('gr_sv_empty')}</T> : shown.map(m => {
        const [value, sub] = line(m)
        return (
          <View key={m.key} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Icon name={ICON[m.key]} size={16} color={C.brandInk} />
            <T size={13} color={C.muted} style={{ flex: 1 }} numberOfLines={2}>{sub}</T>
            <Ltr w="bold" size={15}>{value}</Ltr>
          </View>
        )
      })}
    </View>
  )
}
