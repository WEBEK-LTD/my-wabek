// Kiosk tablets: which are online, paired, switched off; get a new pairing code (field team).
import React from 'react'
import { RefreshControl, ScrollView, View } from 'react-native'
import { useI18n } from '@/i18n'
import { useOpsT, type OpsKey } from '@/i18n/ops'
import { api } from '@/lib/api'
import { useApi } from '@/lib/useApi'
import { useFeatures } from '@/lib/features'
import { kioskState } from '@/lib/ops/logic'
import type { KioskDevice } from '@/lib/ops/types'
import { C } from '@/lib/theme'
import { Badge, Btn, Card, Empty, Loader, Ltr, Screen, T, TopBar, useToast } from '@/components/ui'
import { GateView, useRunner } from '@/components/CrmKit'
import { Guard } from '@/components/ops/OpsKit'
import { Icon } from '@/components/Icon'

const STATE_TONE = { online: 'success', offline: 'warning', unpaired: 'brand', off: 'neutral' } as const

export default function Kiosks() {
  const o = useOpsT()
  return (
    <Screen>
      <TopBar title={o('ks_title')} subtitle={o('ks_sub')} />
      <Guard feature="allow_kiosk" perm="field_team" area={o('ks_title')}><Body /></Guard>
    </Screen>
  )
}

function Body() {
  const o = useOpsT()
  const { fmtRelative, fmtNumber, fmtTime } = useI18n()
  const toast = useToast()
  const { busy, run } = useRunner(toast)
  const { allowed } = useFeatures()
  const q = useApi<{ devices: KioskDevice[]; plan: { limit: number; used: number } }>('/api/field/kiosks', { pollMs: 60000 })
  if (q.loading && !q.data) return <Loader />
  if (!q.data) return <GateView error={q.error} area={o('ks_title')} onRetry={q.reload} />
  const list = q.data.devices
  const canEdit = allowed('field_team', 'edit')
  const online = list.filter(d => kioskState(d) === 'online').length

  return (
    <ScrollView contentContainerStyle={{ padding: 16, gap: 10, paddingBottom: 40 }} refreshControl={<RefreshControl refreshing={q.refreshing} onRefresh={q.refresh} tintColor={C.teal} />}>
      {list.length ? <T size={13} color={C.muted}>{o('ks_summary', { online: fmtNumber(online), total: fmtNumber(list.length), limit: q.data.plan.limit < 0 ? '∞' : fmtNumber(q.data.plan.limit) })}</T> : null}
      {list.length === 0 ? <Empty icon="tablet" title={o('ks_empty')} subtitle={o('ks_empty_sub')} /> : list.map(d => {
        const st = kioskState(d)
        return (
          <Card key={d.id} style={{ gap: 8 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <View style={{ width: 40, height: 40, borderRadius: 13, backgroundColor: st === 'online' ? C.successBg : C.lineSoft, alignItems: 'center', justifyContent: 'center' }}>
                <Icon name="tablet" size={19} color={st === 'online' ? C.success : C.muted} />
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <T w="semibold" size={15} numberOfLines={1}>{d.name}</T>
                <T size={12} color={C.muted} numberOfLines={1}>{[d.branch_label, d.modes.map(m => o(`ks_m_${m}` as OpsKey)).join(', ')].filter(Boolean).join(' · ')}</T>
              </View>
              <Badge label={o(`ks_st_${st}` as OpsKey)} tone={STATE_TONE[st]} dot={st === 'online'} />
            </View>
            <T size={12} color={C.muted}>{d.last_seen_at ? o('ks_seen', { when: fmtRelative(d.last_seen_at) }) : o('ks_never')}{d.app_version ? ` · v${d.app_version}` : ''}</T>
            {st === 'unpaired' ? (
              d.pair_code ? (
                <View style={{ padding: 12, borderRadius: 14, backgroundColor: C.chip, alignItems: 'center', gap: 2 }}>
                  <T size={12} color={C.chipInk}>{o('ks_code')}</T>
                  <Ltr w="bold" size={26} color={C.chipInk} selectable style={{ letterSpacing: 4 }}>{d.pair_code}</Ltr>
                  {d.pair_expires_at ? <T size={11.5} color={C.chipInk}>{o('ks_code_until', { when: fmtTime(d.pair_expires_at) })}</T> : null}
                </View>
              ) : canEdit ? (
                <Btn title={o('ks_new_code')} icon="key" variant="outline" size="sm" loading={busy === d.id}
                  onPress={() => void run(d.id, () => api(`/api/field/kiosks/${d.id}`, { method: 'PATCH', body: { new_code: true } }), o('ks_code_ready'), q.silentReload)} />
              ) : null
            ) : null}
          </Card>
        )
      })}
      <T size={12} color={C.muted} style={{ paddingHorizontal: 4 }}>{o('ks_hint')}</T>
    </ScrollView>
  )
}
