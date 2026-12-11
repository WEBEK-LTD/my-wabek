// One industry template: what it adds (preview) and apply / remove it (owner / team admin).
import React from 'react'
import { RefreshControl, ScrollView, View } from 'react-native'
import { useLocalSearchParams } from 'expo-router'
import { useI18n } from '@/i18n'
import { useOpsT, type OpsKey } from '@/i18n/ops'
import { api } from '@/lib/api'
import { useApi } from '@/lib/useApi'
import { useFeatures } from '@/lib/features'
import { useManager } from '@/lib/ops/useManager'
import type { PackPreview, PlannedItem } from '@/lib/ops/types'
import { C } from '@/lib/theme'
import { ActionBar, CardTitle, GateView, Stat, usePrompt, useRunner } from '@/components/CrmKit'
import { Badge, Btn, Card, Loader, Screen, T, TopBar, useToast } from '@/components/ui'
import { Icon } from '@/components/Icon'

const KINDS = ['pipeline', 'field', 'lifecycle', 'tag', 'quick_reply', 'message_template', 'automation', 'automation_preset', 'appointment_service', 'kb_article']
const ACTION_TONE: Record<PlannedItem['action'], 'success' | 'neutral' | 'brand' | 'warning'> = { create: 'brand', installed: 'success', adopt: 'neutral', store: 'neutral', skip: 'warning' }

export default function TemplatePreview() {
  const o = useOpsT()
  const { lang, fmtNumber } = useI18n()
  const toast = useToast()
  const { busy, run } = useRunner(toast)
  const [prompt, ask] = usePrompt()
  const { isManager } = useManager()
  const { hasFeature, ready } = useFeatures()
  const { id } = useLocalSearchParams<{ id: string }>()
  const q = useApi<PackPreview>(id ? `/api/onboarding/templates/${id}` : null, { query: { lang } })
  const d = q.data
  if (q.loading && !d) return <Screen><TopBar title={o('tp_title')} /><Loader /></Screen>
  if (!d) return <Screen><TopBar title={o('tp_title')} /><GateView error={q.error} area={o('tp_title')} onRetry={q.reload} /></Screen>

  const installed = d.install?.status === 'installed'
  const allowed = !ready || hasFeature('allow_industry_templates')
  const apply = async () => {
    const ok = await ask({ title: o('tp_apply'), message: o('tp_apply_q', { name: d.pack.name }), confirm: o('tp_apply'), noInput: true })
    if (!ok) return
    await run('apply', async () => {
      const r = await api<{ summary: Record<string, number> }>(`/api/onboarding/templates/${d.pack.id}`, { method: 'POST', body: { lang } })
      const created = (r.summary.created || 0) + (r.summary.installed || 0) + (r.summary.adopted || 0) + (r.summary.stored || 0)
      toast(o('tp_applied', { n: fmtNumber(created) }))
    }, undefined, q.silentReload)
  }
  const remove = async () => {
    const ok = await ask({ title: o('tp_remove'), message: o('tp_remove_q'), confirm: o('tp_remove'), destructive: true, noInput: true })
    if (!ok) return
    await run('remove', async () => {
      const r = await api<{ removed: unknown[]; kept: unknown[] }>(`/api/onboarding/templates/${d.pack.id}`, { method: 'DELETE' })
      toast(o('tp_removed', { removed: fmtNumber(r.removed.length), kept: fmtNumber(r.kept.length) }))
    }, undefined, q.silentReload)
  }

  const groups = KINDS.map(k => ({ kind: k, items: d.items.filter(i => i.kind === k) })).filter(g => g.items.length)
  return (
    <Screen>
      {prompt}
      <TopBar title={d.pack.name} subtitle={installed ? o('tp_installed') : o('tp_preview')} />
      <ScrollView contentContainerStyle={{ padding: 16, gap: 12, paddingBottom: 24 }} refreshControl={<RefreshControl refreshing={q.refreshing} onRefresh={q.refresh} tintColor={C.teal} />}>
        <T size={14} color={C.muted}>{d.pack.description}</T>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Stat value={fmtNumber(d.summary.create)} label={o('tp_will_add')} tone="brand" />
          <Stat value={fmtNumber(d.summary.installed + d.summary.adopt)} label={o('tp_already')} tone="success" />
          <Stat value={fmtNumber(d.summary.skip)} label={o('tp_skipped')} tone={d.summary.skip ? 'warning' : 'ink'} />
        </View>
        {groups.map(g => (
          <Card key={g.kind} style={{ gap: 4 }}>
            <CardTitle>{o(`tp_k_${g.kind}` as OpsKey)}</CardTitle>
            {g.items.map((it, i) => (
              <View key={`${it.kind}:${it.key}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, borderBottomWidth: i === g.items.length - 1 ? 0 : 1, borderBottomColor: C.lineSoft }}>
                <Icon name={it.action === 'skip' ? 'lock' : it.action === 'installed' ? 'check' : 'plus'} size={15} color={it.action === 'skip' ? C.warning : it.action === 'installed' ? C.success : C.chipInk} />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <T size={14} numberOfLines={1}>{it.label}</T>
                  {it.action === 'skip' && it.reason ? <T size={11.5} color={C.warning}>{o(`tp_reason_${it.reason}` as OpsKey)}</T> : it.detail ? <T size={11.5} color={C.muted} numberOfLines={1}>{it.detail}</T> : null}
                </View>
                <Badge label={o(`tp_a_${it.action}` as OpsKey)} tone={ACTION_TONE[it.action]} />
              </View>
            ))}
          </Card>
        ))}
      </ScrollView>
      {isManager ? (
        <ActionBar>
          {installed ? <Btn title={o('tp_remove')} variant="outline" size="md" style={{ flex: 1 }} loading={busy === 'remove'} onPress={() => void remove()} /> : null}
          <Btn title={installed ? o('tp_reapply') : o('tp_apply')} variant="teal" size="md" style={{ flex: 1 }} disabled={!allowed} loading={busy === 'apply'} onPress={() => void apply()} />
        </ActionBar>
      ) : (
        <ActionBar><T size={12.5} color={C.muted} style={{ flex: 1, textAlign: 'center' }}>{o('ops_owner_only')}</T></ActionBar>
      )}
    </Screen>
  )
}
