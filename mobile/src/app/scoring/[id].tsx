// Lead score of one contact with its breakdown (POST /api/crm/contacts/:id/score — crm section, allow_lead_scoring).
import React, { useCallback, useEffect, useState } from 'react'
import { View } from 'react-native'
import { useLocalSearchParams } from 'expo-router'
import { useI18n } from '@/i18n'
import { api, ApiError } from '@/lib/api'
import { C } from '@/lib/theme'
import { scoreBand } from '@/lib/crm'
import { hasSalesKey, useSalesT, type SalesKey } from '@/i18n/sales'
import { Card, Ltr, T } from '@/components/ui'
import { CardTitle } from '@/components/CrmKit'
import { AreaScreen } from '@/components/SalesKit'

interface Score { score: number; breakdown: { rule: string; count: number; points: number }[]; updated_at: string | null }

export default function LeadScore() {
  const { id, name } = useLocalSearchParams<{ id: string; name?: string }>()
  const { fmtNumber, fmtRelative } = useI18n()
  const st = useSalesT()
  const [d, setD] = useState<Score | null>(null)
  const [err, setErr] = useState<unknown>(null)
  const [refreshing, setRefreshing] = useState(false)
  const load = useCallback(async () => {
    try { setD(await api<Score>(`/api/crm/contacts/${id}/score`, { method: 'POST' })); setErr(null) } catch (e) { setErr(e instanceof ApiError ? e : new ApiError(0, 'network')) }
  }, [id])
  useEffect(() => { void load() }, [load])
  const band = scoreBand(d?.score || 0)
  const color = band === 'hot' ? C.dangerDot : band === 'warm' ? '#E8A33D' : C.teal

  return (
    <AreaScreen title={st('sc_title')} subtitle={name || undefined} area={st('sc_title')} loading={!d && !err} error={!d ? err : null} onRetry={() => void load()}
      refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load().finally(() => setRefreshing(false)) }}>
      {d ? (
        <>
          <Card style={{ alignItems: 'center', gap: 6 }}>
            <View style={{ width: 96, height: 96, borderRadius: 48, borderWidth: 7, borderColor: color, alignItems: 'center', justifyContent: 'center' }}>
              <Ltr w="bold" size={30}>{fmtNumber(d.score)}</Ltr>
            </View>
            <T w="semibold" size={14} color={color}>{st(`sc_band_${band}` as SalesKey)}</T>
            {d.updated_at ? <T size={12} color={C.muted}>{st('in_updated', { when: fmtRelative(d.updated_at) })}</T> : null}
          </Card>
          <Card>
            <CardTitle>{st('sc_why')}</CardTitle>
            {d.breakdown.length === 0 ? <T size={13} color={C.muted}>{st('sc_none')}</T> : d.breakdown.map((b, i) => (
              <View key={b.rule} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, borderBottomWidth: i === d.breakdown.length - 1 ? 0 : 1, borderBottomColor: C.lineSoft }}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <T size={13.5}>{hasSalesKey(`sc_rule_${b.rule}`) ? st(`sc_rule_${b.rule}` as SalesKey) : b.rule}</T>
                  {b.count > 1 ? <T size={11.5} color={C.muted}>{`× ${fmtNumber(b.count)}`}</T> : null}
                </View>
                <Ltr w="bold" size={14} color={b.points >= 0 ? C.success : C.danger}>{`${b.points >= 0 ? '+' : '−'}${fmtNumber(Math.abs(b.points))}`}</Ltr>
              </View>
            ))}
          </Card>
        </>
      ) : null}
    </AreaScreen>
  )
}
