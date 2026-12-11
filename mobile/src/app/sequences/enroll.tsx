// Enroll one contact in a sequence (opened from the contact screen): POST /api/crm/automation/sequences/:id/enroll.
import React, { useState } from 'react'
import { router, useLocalSearchParams } from 'expo-router'
import { useI18n } from '@/i18n'
import { api } from '@/lib/api'
import { useApi } from '@/lib/useApi'
import { useSalesT, type SalesKey } from '@/i18n/sales'
import { Empty, useToast } from '@/components/ui'
import { useRunner } from '@/components/CrmKit'
import { AreaScreen, NavCard } from '@/components/SalesKit'
import type { Seq } from '@/lib/sales/types'

export default function EnrollInSequence() {
  const { contact_id, name } = useLocalSearchParams<{ contact_id: string; name?: string }>()
  const { fmtNumber } = useI18n()
  const st = useSalesT()
  const toast = useToast()
  const { run } = useRunner(toast)
  const [sending, setSending] = useState(false)
  const r = useApi<{ sequences: Seq[] }>('/api/crm/automation/sequences')
  const list = (r.data?.sequences || []).filter(s => s.is_active && s.step_count > 0)

  const enroll = async (s: Seq) => {
    if (sending || !contact_id) return
    setSending(true)
    let code = undefined as string | undefined
    const ok = await run(s.id, async () => {
      const x = await api<{ enrolled: number; results: { ok: boolean; code?: string }[] }>(`/api/crm/automation/sequences/${s.id}/enroll`, { method: 'POST', body: { contact_ids: [contact_id] } })
      if (!x.enrolled) code = x.results[0]?.code || 'failed'
    })
    setSending(false)
    if (ok && !code) { toast(st('sq_enrolled_ok', { name: s.name })); router.back() }
    else if (ok && code) toast(st(`sq_err_${['contact_not_found', 'opted_out', 'already_enrolled', 'plan_feature'].includes(code) ? code : 'failed'}` as SalesKey), 'error')
  }

  return (
    <AreaScreen title={st('sq_enroll')} subtitle={name || undefined} area={st('sq_title')} loading={r.loading && !r.data} error={!r.data ? r.error : null}
      onRetry={r.reload} refreshing={r.refreshing} onRefresh={r.refresh}>
      {list.length === 0 ? <Empty icon="send" title={st('sq_none_active')} /> : (
        <NavCard items={list.map(s => ({ key: s.id, icon: 'send' as const, title: s.name, subtitle: st('sq_steps', { n: fmtNumber(s.step_count) }), onPress: () => void enroll(s) }))} />
      )}
    </AreaScreen>
  )
}
