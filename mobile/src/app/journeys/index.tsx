// Journeys with status and totals; pause / resume (GET /api/journeys, POST /api/journeys/:id/status — journeys section, allow_journeys).
import React, { useState } from 'react'
import { Pressable, View } from 'react-native'
import { router } from 'expo-router'
import { useI18n } from '@/i18n'
import { api } from '@/lib/api'
import { useApi } from '@/lib/useApi'
import { useFeatures } from '@/lib/features'
import { C } from '@/lib/theme'
import { useSalesT, type SalesKey } from '@/i18n/sales'
import { Badge, Btn, Card, Chips, Empty, Ltr, T, useToast } from '@/components/ui'
import { useRunner } from '@/components/CrmKit'
import { AreaScreen, NavCard, Note, openWeb } from '@/components/SalesKit'

interface Journey {
  id: string; name: string; description: string | null; status: 'draft' | 'active' | 'paused' | 'archived'; published_version: number | null
  enrolled_total: number; converted_total: number; active_count: number; summary: { steps: number; messages: number; waits: number; branches: number }
}
type Filter = 'all' | 'active' | 'paused' | 'draft'
const STATUS_TONE = { active: 'success', paused: 'warning', draft: 'neutral', archived: 'neutral' } as const

export default function Journeys() {
  const { fmtNumber } = useI18n()
  const st = useSalesT()
  const toast = useToast()
  const { can } = useFeatures()
  const { run, busy } = useRunner(toast)
  const [filter, setFilter] = useState<Filter>('all')
  const r = useApi<{ journeys: Journey[] }>('/api/journeys')
  const all = r.data?.journeys || []
  const list = filter === 'all' ? all : all.filter(j => j.status === filter)
  const canEdit = can({ feature: 'allow_journeys', perm: 'journeys', need: 'edit' })
  const setStatus = (j: Journey, status: 'active' | 'paused') =>
    void run(j.id, () => api(`/api/journeys/${j.id}/status`, { method: 'POST', body: { status } }), status === 'active' ? st('jn_resumed') : st('jn_paused_ok'), r.silentReload)

  return (
    <AreaScreen title={st('jn_title')} area={st('jn_title')} loading={r.loading && !r.data} error={!r.data ? r.error : null}
      onRetry={r.reload} refreshing={r.refreshing} onRefresh={r.refresh}>
      {can({ feature: 'allow_landing_pages', perm: 'journeys' }) ? (
        <NavCard items={[{ key: 'pages', icon: 'link', title: st('lp_title'), subtitle: st('lp_sub'), tone: [C.violetBg, C.violet], onPress: () => router.push('/journeys/pages') }]} />
      ) : null}
      <View style={{ marginHorizontal: -16 }}>
        <Chips<Filter> value={filter} onChange={setFilter} items={(['all', 'active', 'paused', 'draft'] as Filter[]).map(k => ({ key: k, label: st(`jn_f_${k}` as SalesKey), count: k === 'all' ? undefined : all.filter(j => j.status === k).length || undefined }))} />
      </View>
      {list.length === 0 ? <Empty icon="flag" title={st('jn_empty')} subtitle={st('jn_empty_sub')} /> : list.map(j => {
        const conv = j.enrolled_total ? Math.round((j.converted_total / j.enrolled_total) * 1000) / 10 : null
        return (
          <Card key={j.id} style={{ gap: 8 }}>
            <Pressable accessibilityRole="button" accessibilityLabel={j.name} onPress={() => router.push({ pathname: '/journeys/[id]', params: { id: j.id } })} style={{ gap: 6 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <T w="bold" size={15} style={{ flex: 1 }} numberOfLines={1}>{j.name}</T>
                <Badge tone={STATUS_TONE[j.status]} dot label={st(`jn_st_${j.status}` as SalesKey)} />
              </View>
              <T size={12} color={C.muted}>{st('jn_summary', { steps: fmtNumber(j.summary?.steps || 0), messages: fmtNumber(j.summary?.messages || 0) })}</T>
              <View style={{ flexDirection: 'row', gap: 14 }}>
                <Stat v={fmtNumber(j.active_count || 0)} l={st('jn_in_now')} />
                <Stat v={fmtNumber(j.enrolled_total || 0)} l={st('jn_enrolled')} />
                <Stat v={fmtNumber(j.converted_total || 0)} l={st('jn_converted')} />
                <Stat v={conv == null ? '—' : `${fmtNumber(conv)}%`} l={st('jn_conv_rate')} />
              </View>
            </Pressable>
            {canEdit && (j.status === 'active' || (j.status === 'paused' && j.published_version)) ? (
              <Btn title={j.status === 'active' ? st('jn_pause') : st('jn_resume')} icon={j.status === 'active' ? 'clock' : 'bolt'} size="sm" variant="outline"
                loading={busy === j.id} onPress={() => setStatus(j, j.status === 'active' ? 'paused' : 'active')} />
            ) : null}
          </Card>
        )
      })}
      <Note text={st('jn_edit_web')} action={{ label: st('open_web'), onPress: () => openWeb('/dashboard/journeys') }} />
    </AreaScreen>
  )
}

function Stat({ v, l }: { v: string; l: string }) {
  return (
    <View style={{ minWidth: 0 }}>
      <Ltr w="bold" size={15} style={{ alignSelf: 'flex-start' }}>{v}</Ltr>
      <T size={11} color={C.muted} numberOfLines={1}>{l}</T>
    </View>
  )
}
