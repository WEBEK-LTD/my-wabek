// Home: "Finish setting up — 3/5" card with the next step; hidden once setup is done or dismissed.
import React from 'react'
import { Pressable, View } from 'react-native'
import { router } from 'expo-router'
import { useI18n } from '@/i18n'
import { useOpsT, type OpsKey } from '@/i18n/ops'
import { useApi } from '@/lib/useApi'
import { setupState, showSetupCard } from '@/lib/ops/logic'
import { useManager } from '@/lib/ops/useManager'
import type { Onboarding } from '@/lib/ops/types'
import { C, shadow } from '@/lib/theme'
import { T } from '../ui'
import { Icon } from '../Icon'
import { Meter } from './OpsKit'

export function SetupHomeCard({ tick }: { tick?: number }) {
  const { isManager } = useManager()
  return isManager ? <Inner key={tick} /> : null
}

function Inner() {
  const o = useOpsT()
  const { fmtNumber } = useI18n()
  const q = useApi<Onboarding>('/api/onboarding')
  if (!showSetupCard(q.data)) return null
  const s = setupState(q.data!.checklist, q.data!.progress)
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={o('st_progress', { done: s.done, total: s.total })} onPress={() => router.push('/setup')}
      style={({ pressed }) => [{ marginTop: 12, marginHorizontal: 16, padding: 16, borderRadius: 22, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line, gap: 10 }, shadow.card, { shadowOpacity: 0.05 }, pressed && { opacity: 0.85 }]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View style={{ width: 40, height: 40, borderRadius: 13, backgroundColor: C.chip, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="flag" size={19} color={C.chipInk} />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <T w="bold" size={15}>{o('st_progress', { done: fmtNumber(s.done), total: fmtNumber(s.total) })}</T>
          <T size={12.5} color={C.muted} numberOfLines={1}>{s.next ? o('st_next', { step: o(`st_step_${s.next.id}` as OpsKey) }) : o('st_sub')}</T>
        </View>
        <Icon name="chevron" size={16} color="#9BB0B2" stroke={2.2} />
      </View>
      <Meter value={s.pct} height={6} />
    </Pressable>
  )
}
