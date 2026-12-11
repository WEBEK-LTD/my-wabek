// CRM automation: deal rules (on/off, run log) + links to assignment, no-reply alerts, routing, sequences.
// GET /api/crm/automation/meta, /api/crm/automation/rules; PATCH /rules/:id {is_active} (allow_deal_automation, crm_automation edit).
import React, { useState } from 'react'
import { Pressable, View } from 'react-native'
import { router } from 'expo-router'
import { useI18n } from '@/i18n'
import { api } from '@/lib/api'
import { useApi } from '@/lib/useApi'
import { useFeatures } from '@/lib/features'
import { C } from '@/lib/theme'
import { useSalesT, type SalesKey } from '@/i18n/sales'
import { Badge, Card, Empty, T, Toggle, useToast } from '@/components/ui'
import { CardTitle, useRunner } from '@/components/CrmKit'
import { Icon } from '@/components/Icon'
import { AreaScreen, NavCard, Note, openWeb } from '@/components/SalesKit'

export interface Rule {
  id: string; name: string; is_active: boolean; trigger: string; run_count: number; last_run_at: string | null
  last_run: { status: string; created_at: string } | null; failures_7d: number
}
interface Meta { plan: Record<string, boolean | number>; can_edit: boolean }

export default function Automation() {
  const { fmtNumber, fmtRelative } = useI18n()
  const st = useSalesT()
  const toast = useToast()
  const { can } = useFeatures()
  const { run } = useRunner(toast)
  const meta = useApi<Meta>('/api/crm/automation/meta')
  const showRules = can({ feature: 'allow_deal_automation', perm: 'crm_automation' })
  const rules = useApi<{ rules: Rule[]; limit: number }>(showRules ? '/api/crm/automation/rules' : null)
  const [pending, setPending] = useState<Record<string, boolean>>({})
  const canEdit = !!meta.data?.can_edit && can({ feature: 'allow_deal_automation', perm: 'crm_automation', need: 'edit' })
  const list = rules.data?.rules || []

  const toggle = (r: Rule, v: boolean) => {
    setPending(p => ({ ...p, [r.id]: v }))
    void run(r.id, () => api(`/api/crm/automation/rules/${r.id}`, { method: 'PATCH', body: { is_active: v } }), v ? st('au_rule_on') : st('au_rule_off'), rules.silentReload)
      .then(ok => { if (!ok) setPending(p => { const n = { ...p }; delete n[r.id]; return n }) })
  }

  const nav = [
    can({ feature: 'allow_sequences', perm: 'crm_automation' }) ? { key: 'seq', icon: 'send' as const, title: st('sq_title'), subtitle: st('sq_sub'), onPress: () => router.push('/sequences') } : null,
    can({ feature: 'allow_lead_assignment', perm: 'crm_automation' }) ? { key: 'assign', icon: 'users' as const, title: st('au_assignment'), subtitle: st('au_assignment_sub'), onPress: () => router.push('/automation/assignment') } : null,
    can({ feature: 'allow_noreply_alerts', perm: 'crm_automation' }) ? { key: 'alerts', icon: 'alarm' as const, title: st('au_alerts'), subtitle: st('au_alerts_sub'), onPress: () => router.push('/automation/alerts') } : null,
    can({ feature: ['allow_lead_assignment', 'allow_routing_rules'], perm: 'crm_automation' }) ? { key: 'routing', icon: 'forward' as const, title: st('au_routing'), subtitle: st('au_routing_sub'), onPress: () => router.push('/automation/routing') } : null,
  ].filter(Boolean) as Parameters<typeof NavCard>[0]['items']

  const err = meta.error || rules.error
  return (
    <AreaScreen title={st('au_title')} area={st('au_title')} loading={(meta.loading && !meta.data) || (rules.loading && !rules.data)} error={!meta.data || (showRules && !rules.data) ? err : null}
      onRetry={() => { meta.reload(); rules.reload() }} refreshing={rules.refreshing || meta.refreshing} onRefresh={() => { meta.refresh(); rules.refresh() }}>
      <NavCard items={nav} />
      {showRules ? (
        <Card padded={false}>
          <View style={{ padding: 14, paddingBottom: 4 }}>
            <CardTitle right={rules.data && rules.data.limit >= 0 ? <T size={12} color={C.muted}>{`${fmtNumber(list.length)} / ${fmtNumber(rules.data.limit)}`}</T> : undefined}>{st('au_rules')}</CardTitle>
          </View>
          {list.length === 0 ? <Empty icon="bolt" title={st('au_rules_empty')} subtitle={st('au_rules_empty_sub')} /> : list.map(r => {
            const on = pending[r.id] ?? r.is_active
            return (
              <View key={r.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 12, borderTopWidth: 1, borderTopColor: C.lineSoft }}>
                <Pressable accessibilityRole="button" accessibilityLabel={r.name} style={{ flex: 1, minWidth: 0, gap: 3 }}
                  onPress={() => router.push({ pathname: '/automation/rules/[id]', params: { id: r.id } })}>
                  <T w="semibold" size={14.5} numberOfLines={1}>{r.name}</T>
                  <T size={12} color={C.muted} numberOfLines={1}>{st(`au_trigger_${r.trigger}` as SalesKey)}</T>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                    <T size={11.5} color={C.muted}>{st('au_runs', { n: fmtNumber(r.run_count || 0) })}</T>
                    {r.last_run_at ? <T size={11.5} color={C.muted}>{`· ${fmtRelative(r.last_run_at)}`}</T> : null}
                    {r.failures_7d ? <Badge tone="danger" label={st('au_failures', { n: fmtNumber(r.failures_7d) })} /> : null}
                  </View>
                </Pressable>
                <Toggle value={on} onChange={v => toggle(r, v)} label={r.name} disabled={!canEdit} />
                <Icon name="chevron" size={14} color="#9BB0B2" stroke={2.2} />
              </View>
            )
          })}
        </Card>
      ) : null}
      {showRules ? <Note text={st('au_create_web')} action={{ label: st('open_web'), onPress: () => openWeb('/dashboard/crm/automations') }} /> : null}
    </AreaScreen>
  )
}
