// One deal rule: on/off and its execution log (GET /api/crm/automation/rules/:id?status=&before=, 50 per page).
import React, { useCallback, useEffect, useState } from 'react'
import { ActivityIndicator, Pressable, View } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import { useI18n } from '@/i18n'
import { api } from '@/lib/api'
import { useApi } from '@/lib/useApi'
import { useFeatures } from '@/lib/features'
import { C } from '@/lib/theme'
import { useSalesT, type SalesKey } from '@/i18n/sales'
import { Badge, Card, Chips, T, Toggle, useToast } from '@/components/ui'
import { CardTitle, InfoRow, useRunner } from '@/components/CrmKit'
import { AreaScreen } from '@/components/SalesKit'

interface Run { id: string; status: string; error: string | null; deal_id: string | null; contact_id: string | null; created_at: string; deal_title: string | null; contact_label: string | null }
interface RuleFull { id: string; name: string; is_active: boolean; trigger: string; run_count: number; last_run_at: string | null; actions: { type?: string }[]; conditions: unknown[] }
type Status = 'all_real' | 'success' | 'partial' | 'failed' | 'skipped'
const TONE: Record<string, 'success' | 'warning' | 'danger' | 'neutral'> = { success: 'success', partial: 'warning', failed: 'danger', skipped: 'neutral' }

export default function RuleLog() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { fmtDate, fmtTime, fmtNumber } = useI18n()
  const st = useSalesT()
  const toast = useToast()
  const { can } = useFeatures()
  const { run, busy } = useRunner(toast)
  const [status, setStatus] = useState<Status>('all_real')
  const r = useApi<{ rule: RuleFull; runs: Run[] }>(id ? `/api/crm/automation/rules/${id}` : null, { query: { status: status === 'all_real' ? undefined : status } })
  const [more, setMore] = useState<Run[]>([])
  const [done, setDone] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  useEffect(() => { setMore([]); setDone(false) }, [status, r.data])
  const runs = [...(r.data?.runs || []), ...more]
  const rule = r.data?.rule

  const loadMore = useCallback(async () => {
    const last = runs[runs.length - 1]
    if (!last || loadingMore) return
    setLoadingMore(true)
    try {
      const x = await api<{ runs: Run[] }>(`/api/crm/automation/rules/${id}`, { query: { status: status === 'all_real' ? undefined : status, before: last.created_at } })
      setMore(m => [...m, ...x.runs])
      if (x.runs.length < 50) setDone(true)
    } catch { /* try again on next tap */ } finally { setLoadingMore(false) }
  }, [runs, loadingMore, id, status])

  return (
    <AreaScreen title={rule?.name || st('au_rules')} subtitle={rule ? st(`au_trigger_${rule.trigger}` as SalesKey) : undefined} area={st('au_title')}
      loading={r.loading && !r.data} error={!r.data ? r.error : null} onRetry={r.reload} refreshing={r.refreshing} onRefresh={r.refresh}>
      {rule ? (
        <>
          <Card>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <T w="semibold" size={14.5} style={{ flex: 1 }}>{rule.is_active ? st('au_active') : st('au_paused')}</T>
              <Toggle value={rule.is_active} label={rule.name} disabled={!!busy || !can({ feature: 'allow_deal_automation', perm: 'crm_automation', need: 'edit' })}
                onChange={v => void run('t', () => api(`/api/crm/automation/rules/${rule.id}`, { method: 'PATCH', body: { is_active: v } }), v ? st('au_rule_on') : st('au_rule_off'), r.silentReload)} />
            </View>
            <InfoRow label={st('au_total_runs')} value={fmtNumber(rule.run_count || 0)} />
            <InfoRow label={st('au_conditions')} value={fmtNumber((rule.conditions || []).length)} />
            <InfoRow label={st('au_actions')} value={fmtNumber((rule.actions || []).length)} last />
          </Card>
          <View style={{ marginHorizontal: -16 }}>
            <Chips<Status> value={status} onChange={setStatus} items={(['all_real', 'success', 'partial', 'failed', 'skipped'] as Status[]).map(k => ({ key: k, label: st(`au_status_${k}` as SalesKey) }))} />
          </View>
          <Card padded={false}>
            <View style={{ padding: 14, paddingBottom: 4 }}><CardTitle>{st('au_log')}</CardTitle></View>
            {runs.length === 0 ? <T size={13} color={C.muted} style={{ padding: 14 }}>{st('au_log_empty')}</T> : runs.map(x => (
              <Pressable key={x.id} accessibilityRole="button" disabled={!x.deal_id && !x.contact_id}
                onPress={() => x.deal_id ? router.push({ pathname: '/deals/[id]', params: { id: x.deal_id } }) : x.contact_id ? router.push({ pathname: '/contact/[id]', params: { id: x.contact_id } }) : undefined}
                style={({ pressed }) => [{ paddingHorizontal: 14, paddingVertical: 11, borderTopWidth: 1, borderTopColor: C.lineSoft, gap: 3 }, pressed && { backgroundColor: C.surface2 }]}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Badge tone={TONE[x.status] || 'neutral'} label={st(`au_status_${x.status}` as SalesKey)} />
                  <T size={12} color={C.muted} style={{ flex: 1 }}>{`${fmtDate(x.created_at, { day: 'numeric', month: 'short' })} · ${fmtTime(x.created_at)}`}</T>
                </View>
                {x.deal_title || x.contact_label ? <T size={13.5} numberOfLines={1}>{[x.deal_title, x.contact_label].filter(Boolean).join(' · ')}</T> : null}
                {x.error ? <T size={12} color={C.danger} numberOfLines={3}>{x.error}</T> : null}
              </Pressable>
            ))}
            {runs.length >= 50 && !done ? (
              <Pressable accessibilityRole="button" onPress={() => void loadMore()} style={{ alignItems: 'center', padding: 14 }}>
                {loadingMore ? <ActivityIndicator color={C.teal} /> : <T w="semibold" size={13} color={C.brandInk}>{st('load_more')}</T>}
              </Pressable>
            ) : null}
          </Card>
        </>
      ) : null}
    </AreaScreen>
  )
}
