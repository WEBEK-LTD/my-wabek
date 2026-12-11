// Follow-up sequences with enrolment counts (GET /api/crm/automation/sequences — crm_automation, allow_sequences).
import React from 'react'
import { Pressable, View } from 'react-native'
import { router } from 'expo-router'
import { useI18n } from '@/i18n'
import { useApi } from '@/lib/useApi'
import { C } from '@/lib/theme'
import { useSalesT } from '@/i18n/sales'
import { Badge, Card, Empty, T } from '@/components/ui'
import { Icon } from '@/components/Icon'
import { AreaScreen, Note, durationText, openWeb } from '@/components/SalesKit'
import type { Seq } from '@/lib/sales/types'


export default function Sequences() {
  const { fmtNumber } = useI18n()
  const st = useSalesT()
  const r = useApi<{ sequences: Seq[]; limit: number }>('/api/crm/automation/sequences')
  const list = r.data?.sequences || []
  return (
    <AreaScreen title={st('sq_title')} subtitle={st('sq_sub')} area={st('sq_title')} loading={r.loading && !r.data} error={!r.data ? r.error : null}
      onRetry={r.reload} refreshing={r.refreshing} onRefresh={r.refresh}>
      {list.length === 0 ? <Empty icon="send" title={st('sq_empty')} subtitle={st('sq_empty_sub')} /> : list.map(s => (
        <Pressable key={s.id} accessibilityRole="button" accessibilityLabel={s.name} onPress={() => router.push({ pathname: '/sequences/[id]', params: { id: s.id } })}
          style={({ pressed }) => pressed && { opacity: 0.85 }}>
          <Card style={{ gap: 8 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <T w="bold" size={15} style={{ flex: 1 }} numberOfLines={1}>{s.name}</T>
              <Badge tone={s.is_active ? 'success' : 'neutral'} dot label={s.is_active ? st('au_active') : st('au_paused')} />
              <Icon name="chevron" size={14} color="#9BB0B2" stroke={2.2} />
            </View>
            <T size={12.5} color={C.muted}>{`${st('sq_steps', { n: fmtNumber(s.step_count) })} · ${durationText(s.total_minutes, st, fmtNumber)}`}</T>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              <Badge tone="brand" label={st('sq_c_active', { n: fmtNumber(s.counts.active || 0) })} />
              <Badge tone="success" label={st('sq_c_completed', { n: fmtNumber(s.counts.completed || 0) })} />
              <Badge label={st('sq_c_stopped', { n: fmtNumber(s.counts.stopped || 0) })} />
              {s.counts.failed ? <Badge tone="danger" label={st('sq_c_failed', { n: fmtNumber(s.counts.failed) })} /> : null}
            </View>
          </Card>
        </Pressable>
      ))}
      <Note text={st('sq_edit_web')} action={{ label: st('open_web'), onPress: () => openWeb('/dashboard/crm/sequences') }} />
    </AreaScreen>
  )
}
