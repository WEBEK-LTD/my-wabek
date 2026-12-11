// Add one contact to an active journey (from the contact screen): POST /api/journeys/:id/enrolments {contact_ids}.
import React, { useState } from 'react'
import { router, useLocalSearchParams } from 'expo-router'
import { useI18n } from '@/i18n'
import { api } from '@/lib/api'
import { useApi } from '@/lib/useApi'
import { useSalesT, hasSalesKey, type SalesKey } from '@/i18n/sales'
import { Empty, useToast } from '@/components/ui'
import { useRunner } from '@/components/CrmKit'
import { AreaScreen, NavCard } from '@/components/SalesKit'

interface Journey { id: string; name: string; status: string; active_count: number }

export default function AddToJourney() {
  const { contact_id, name } = useLocalSearchParams<{ contact_id: string; name?: string }>()
  const { fmtNumber } = useI18n()
  const st = useSalesT()
  const toast = useToast()
  const { run } = useRunner(toast)
  const [busy, setBusy] = useState(false)
  const r = useApi<{ journeys: Journey[] }>('/api/journeys')
  const list = (r.data?.journeys || []).filter(j => j.status === 'active')

  const add = async (j: Journey) => {
    if (busy || !contact_id) return
    setBusy(true)
    let out = undefined as Record<string, number> | undefined
    const ok = await run(j.id, async () => { out = await api<Record<string, number>>(`/api/journeys/${j.id}/enrolments`, { method: 'POST', body: { contact_ids: [contact_id] } }) })
    setBusy(false)
    if (!ok || !out) return
    if (out.enrolled) { toast(st('jn_added', { name: j.name })); router.back(); return }
    const reason = Object.keys(out).find(k => k !== 'enrolled' && out![k])
    toast(reason && hasSalesKey(`jn_why_${reason}`) ? st(`jn_why_${reason}` as SalesKey) : st('jn_not_added'), 'error')
  }

  return (
    <AreaScreen title={st('jn_add')} subtitle={name || undefined} area={st('jn_title')} loading={r.loading && !r.data} error={!r.data ? r.error : null}
      onRetry={r.reload} refreshing={r.refreshing} onRefresh={r.refresh}>
      {list.length === 0 ? <Empty icon="flag" title={st('jn_none_active')} /> : (
        <NavCard items={list.map(j => ({ key: j.id, icon: 'flag' as const, title: j.name, subtitle: st('jn_n_in', { n: fmtNumber(j.active_count || 0) }), onPress: () => void add(j) }))} />
      )}
    </AreaScreen>
  )
}
