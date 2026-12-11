// Setup wizard: progress, the five steps, sample data (crm/onboarding).
import React from 'react'
import { RefreshControl, ScrollView, View } from 'react-native'
import { router } from 'expo-router'
import * as WebBrowser from 'expo-web-browser'
import { useI18n } from '@/i18n'
import { useOpsT, type OpsKey } from '@/i18n/ops'
import { api, API_URL } from '@/lib/api'
import { useApi } from '@/lib/useApi'
import { setupState } from '@/lib/ops/logic'
import { useManager } from '@/lib/ops/useManager'
import type { Onboarding, Pack, WizardStep } from '@/lib/ops/types'
import { C } from '@/lib/theme'
import { Badge, Btn, Card, Loader, Screen, T, TopBar, useToast } from '@/components/ui'
import { showOptions } from '@/components/Crm'
import { CardTitle, GateView, usePrompt, useRunner } from '@/components/CrmKit'
import { Meter, Row } from '@/components/ops/OpsKit'
import { Icon } from '@/components/Icon'

const STEP_ICON = { industry: 'building', number: 'phone', contacts: 'users', team: 'userPlus', template: 'template' } as const

export default function Setup() {
  const o = useOpsT()
  const { lang, fmtNumber } = useI18n()
  const toast = useToast()
  const { busy, run } = useRunner(toast)
  const [prompt, ask] = usePrompt()
  const { isManager } = useManager()
  const q = useApi<Onboarding>('/api/onboarding')
  const packs = useApi<{ packs: Pack[]; allowed: boolean }>('/api/onboarding/templates', { query: { lang } })

  const patch = (key: string, body: Record<string, unknown>, ok?: string) =>
    run(key, async () => { q.setData(await api<Onboarding>('/api/onboarding', { method: 'PATCH', body })) }, ok)

  const pickIndustry = () => showOptions(o('st_pick_industry'), (packs.data?.packs || []).map(p => ({ label: p.name, run: () => void patch('industry', { industry: p.id }, o('st_saved')) })), o('ops_cancel'))
  const open = (step: WizardStep) => {
    if (step === 'industry') return pickIndustry()
    if (step === 'number') return router.push('/numbers/add')
    if (step === 'contacts') return router.push('/add-contact')
    if (step === 'team') return void WebBrowser.openBrowserAsync(`${API_URL}/dashboard/team`)
    router.push('/templates')
  }
  const removeSample = async () => {
    const ok = await ask({ title: o('st_sample_remove'), message: o('st_sample_remove_q'), confirm: o('st_sample_remove'), destructive: true, noInput: true })
    if (!ok) return
    await run('sample', () => api('/api/onboarding/sample', { method: 'DELETE' }), o('st_sample_removed'), q.silentReload)
  }

  const d = q.data
  return (
    <Screen>
      {prompt}
      <TopBar title={o('st_title')} subtitle={o('st_sub')} />
      {q.loading && !d ? <Loader /> : !d ? <GateView error={q.error} area={o('st_title')} onRetry={q.reload} /> : (() => {
        const s = setupState(d.checklist, d.progress)
        return (
          <ScrollView contentContainerStyle={{ padding: 16, gap: 12, paddingBottom: 40 }} refreshControl={<RefreshControl refreshing={q.refreshing} onRefresh={() => { void q.refresh(); void packs.refresh() }} tintColor={C.teal} />}>
            <Card style={{ gap: 10 }}>
              <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' }}>
                <T w="bold" size={17}>{s.finished ? o('st_all_done') : o('st_progress', { done: fmtNumber(s.done), total: fmtNumber(s.total) })}</T>
                <T w="semibold" size={13} color={C.chipInk}>{`${s.pct}%`}</T>
              </View>
              <Meter value={s.pct} />
            </Card>
            <Card padded={false} style={{ overflow: 'hidden' }}>
              {d.checklist.map((step, i) => (
                <Row key={step.id} icon={step.done ? 'check' : STEP_ICON[step.id]} tone={step.done ? 'success' : step.skipped ? 'neutral' : 'brand'}
                  title={o(`st_step_${step.id}` as OpsKey)}
                  subtitle={step.id === 'industry' && d.state.industry ? (packs.data?.packs.find(p => p.id === d.state.industry)?.name || null) : o(`st_step_${step.id}_sub` as OpsKey)}
                  right={step.done ? <Badge label={o('st_done')} tone="success" /> : step.skipped ? <Badge label={o('st_skipped')} /> : null}
                  onPress={isManager || step.id === 'contacts' || step.id === 'number' ? () => {
                    if (step.done || !isManager) return open(step.id)
                    showOptions(o(`st_step_${step.id}` as OpsKey), [
                      { label: o('st_do_it'), run: () => open(step.id) },
                      step.skipped ? { label: o('st_unskip'), run: () => void patch(step.id, { step: { id: step.id, status: null } }) } : { label: o('st_skip'), run: () => void patch(step.id, { step: { id: step.id, status: 'skipped' } }) },
                    ], o('ops_cancel'))
                  } : undefined}
                  last={i === d.checklist.length - 1} />
              ))}
            </Card>
            <Card padded={false} style={{ overflow: 'hidden' }}>
              <Row icon="template" title={o('tp_title')} subtitle={o('tp_sub')} onPress={() => router.push('/templates')} last />
            </Card>
            {d.sample.contacts > 0 || d.sample.deals > 0 ? (
              <Card style={{ gap: 8, backgroundColor: C.warningBg, borderColor: '#F5D9B8' }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Icon name="sparkle" size={18} color={C.warning} />
                  <CardTitle>{o('st_sample')}</CardTitle>
                </View>
                <T size={13.5}>{o('st_sample_has', { contacts: fmtNumber(d.sample.contacts), deals: fmtNumber(d.sample.deals) })}</T>
                {isManager ? <Btn title={o('st_sample_remove')} icon="trash" variant="danger" size="md" loading={busy === 'sample'} onPress={() => void removeSample()} /> : <T size={12} color={C.muted}>{o('ops_owner_only')}</T>}
              </Card>
            ) : null}
            {isManager && !s.finished && !d.state.dismissed_at ? (
              <Btn title={o('st_hide')} variant="ghost" size="sm" loading={busy === 'dismiss'} onPress={() => void patch('dismiss', { dismissed: true }, o('st_hidden'))} />
            ) : null}
          </ScrollView>
        )
      })()}
    </Screen>
  )
}
