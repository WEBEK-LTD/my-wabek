// AI phone bot lines: switch each number's bot on or off (crm/voice-video).
import React, { useState } from 'react'
import { RefreshControl, ScrollView, View } from 'react-native'
import { useI18n } from '@/i18n'
import { useOpsT, type OpsKey } from '@/i18n/ops'
import { api, ApiError } from '@/lib/api'
import { useApi, useErrorText } from '@/lib/useApi'
import { useFeatures } from '@/lib/features'
import type { VoiceNumber } from '@/lib/ops/types'
import { C } from '@/lib/theme'
import { Card, Empty, Loader, Screen, T, Toggle, TopBar, useToast } from '@/components/ui'
import { GateView } from '@/components/CrmKit'
import { Guard, Row } from '@/components/ops/OpsKit'

const MISSING = ['twilio_keys', 'vonage_keys', 'elevenlabs_keys', 'elevenlabs_voice_id', 'voice_service', 'deepgram_keys']

export default function VoiceNumbers() {
  const o = useOpsT()
  return (
    <Screen>
      <TopBar title={o('calls_numbers')} subtitle={o('calls_numbers_sub')} />
      <Guard feature="allow_voice_bot" perm="voice_video" area={o('calls_title')}><NumbersBody /></Guard>
    </Screen>
  )
}

function NumbersBody() {
  const o = useOpsT()
  const { fmtNumber } = useI18n()
  const toast = useToast()
  const errText = useErrorText()
  const { allowed } = useFeatures()
  const q = useApi<{ numbers: VoiceNumber[]; limit: number }>('/api/voice/numbers')
  const [busy, setBusy] = useState<string | null>(null)
  const canEdit = allowed('voice_video', 'edit')

  const toggle = async (n: VoiceNumber, on: boolean) => {
    setBusy(n.id)
    try {
      await api(`/api/voice/numbers/${n.id}`, { method: 'PUT', body: { is_active: on } })
      q.setData(d => (d ? { ...d, numbers: d.numbers.map(x => (x.id === n.id ? { ...x, is_active: on } : x)) } : d))
      toast(on ? o('vn_on') : o('vn_off'))
    } catch (e) {
      const missing = e instanceof ApiError && e.code === 'setup_incomplete' ? String(e.data.missing || '') : ''
      toast(missing ? o('vn_setup_missing', { what: MISSING.includes(missing) ? o(`vn_missing_${missing}` as OpsKey) : missing }) : errText(e), 'error')
    } finally { setBusy(null) }
  }

  if (q.loading && !q.data) return <Loader />
  if (q.error && !q.data) return <GateView error={q.error} area={o('calls_title')} onRetry={q.reload} />
  const list = q.data?.numbers || []
  return (
    <ScrollView contentContainerStyle={{ padding: 16, gap: 12, paddingBottom: 40 }} refreshControl={<RefreshControl refreshing={q.refreshing} onRefresh={q.refresh} tintColor={C.teal} />}>
      {list.length === 0 ? <Empty icon="phone" title={o('vn_empty')} subtitle={o('vn_empty_sub')} /> : (
        <Card padded={false} style={{ overflow: 'hidden' }}>
          {list.map((n, i) => (
            <Row key={n.id} icon="call" tone={n.is_active ? 'success' : 'neutral'}
              title={n.label || n.phone_number}
              subtitle={`${n.phone_number} · ${n.provider === 'twilio' ? 'Twilio' : 'Vonage'}`}
              meta={n.month ? o('vn_month', { calls: fmtNumber(n.month.calls), minutes: fmtNumber(Math.round(n.month.minutes)) }) : null}
              right={<Toggle value={n.is_active} disabled={!canEdit || busy === n.id} onChange={v => void toggle(n, v)} label={o('vn_toggle', { name: n.label || n.phone_number })} />}
              last={i === list.length - 1} />
          ))}
        </Card>
      )}
      <View style={{ paddingHorizontal: 4 }}><T size={12} color={C.muted}>{canEdit ? o('vn_hint') : o('vn_view_only')}</T></View>
    </ScrollView>
  )
}
