// Upcoming appointments most likely to be missed (GET /api/crm/insights/overview → no_show, next 14 days).
import React from 'react'
import { Linking, Pressable, View } from 'react-native'
import { router } from 'expo-router'
import { useI18n } from '@/i18n'
import { useApi } from '@/lib/useApi'
import { C } from '@/lib/theme'
import { useSalesT } from '@/i18n/sales'
import { Avatar, Badge, Card, Empty, IconBtn, T } from '@/components/ui'
import { AreaScreen } from '@/components/SalesKit'
import { usePhone } from '@/lib/usePhone'
import { dialDigits } from '@/lib/digits'

interface Appt {
  id: string; customer_name: string | null; customer_phone: string | null; contact_id: string | null; starts_at: string; status: string
  risk_score: number; deposit_status: string | null; customer_confirmed_at: string | null; service: { name: string } | { name: string }[] | null
}
const level = (s: number) => (s >= 60 ? 'high' : s >= 35 ? 'medium' : 'low')

export default function NoShow() {
  const { fmtDate, fmtTime, fmtNumber } = useI18n()
  const st = useSalesT()
  const { who } = usePhone()
  const r = useApi<{ no_show: Appt[] }>('/api/crm/insights/overview')
  const list = r.data?.no_show || []
  return (
    <AreaScreen title={st('in_noshow')} subtitle={st('in_noshow_hint')} area={st('in_title')} loading={r.loading && !r.data} error={!r.data ? r.error : null}
      onRetry={r.reload} refreshing={r.refreshing} onRefresh={r.refresh}>
      {list.length === 0 ? <Empty icon="calendar" title={st('in_noshow_empty')} /> : (
        <Card padded={false}>
          {list.map((a, i) => {
            const name = who(a.customer_name, a.customer_phone)
            const svc = Array.isArray(a.service) ? a.service[0]?.name : a.service?.name
            const lv = level(a.risk_score)
            return (
              <View key={a.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 14, borderTopWidth: i ? 1 : 0, borderTopColor: C.lineSoft }}>
                <Pressable accessibilityRole="button" accessibilityLabel={name} disabled={!a.contact_id} style={{ flex: 1, minWidth: 0, flexDirection: 'row', gap: 10, alignItems: 'center' }}
                  onPress={() => a.contact_id && router.push({ pathname: '/contact/[id]', params: { id: a.contact_id } })}>
                  <Avatar name={name} size={40} />
                  <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                    <T w="semibold" size={14.5} numberOfLines={1}>{name}</T>
                    <T size={12} color={C.muted} numberOfLines={1}>{[svc, `${fmtDate(a.starts_at, { weekday: 'short', day: 'numeric', month: 'short' })} ${fmtTime(a.starts_at)}`].filter(Boolean).join(' · ')}</T>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                      <Badge tone={lv === 'high' ? 'danger' : lv === 'medium' ? 'warning' : 'neutral'} label={st('in_risk_score', { n: fmtNumber(a.risk_score) })} />
                      {a.customer_confirmed_at ? <Badge tone="success" label={st('in_confirmed')} /> : <Badge label={st('in_not_confirmed')} />}
                      {a.deposit_status === 'paid' ? <Badge tone="success" label={st('in_deposit_paid')} /> : null}
                    </View>
                  </View>
                </Pressable>
                {dialDigits(a.customer_phone) ? <IconBtn name="call" label={st('call')} size={40} onPress={() => void Linking.openURL(`tel:+${dialDigits(a.customer_phone)}`)} /> : null}
              </View>
            )
          })}
        </Card>
      )}
    </AreaScreen>
  )
}
