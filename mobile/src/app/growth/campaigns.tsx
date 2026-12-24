import React from 'react'
import { RefreshControl, ScrollView, View } from 'react-native'
import { useI18n } from '@/i18n'
import { useGT, type GrowthKey } from '@/i18n/growth'
import { useLogsT, type LogsKey } from '@/i18n/logs'
import { api } from '@/lib/api'
import { useApi } from '@/lib/useApi'
import { C } from '@/lib/theme'
import type { AutoCampaign } from '@/lib/growth/types'
import { Btn, Loader, Screen, T, Toggle, TopBar, useToast } from '@/components/ui'
import { GateView, InfoRow, usePrompt, useRunner } from '@/components/CrmKit'
import { Icon, type IconName } from '@/components/Icon'
import { Guard, Notice, Panel, openWeb, useCanEdit } from '@/components/GrowthKit'

const ICON: Record<AutoCampaign['kind'], IconName> = { birthday: 'star', renewal: 'refresh', winback: 'trend' }
interface Answer { campaigns: AutoCampaign[]; recent: { id: string; kind: string | null; phone: string; status: string; created_at: string }[] }

export default function AutoCampaigns() {
  const gt = useGT()
  return (
    <Screen>
      <TopBar title={gt('gr_auto')} subtitle={gt('gr_auto_sub')} />
      <Guard feature="allow_auto_campaigns" perm="growth" area={gt('gr_auto')}><Body /></Guard>
    </Screen>
  )
}

function Body() {
  const { fmtNumber, fmtRelative } = useI18n()
  const gt = useGT()
  const lt = useLogsT()
  const toast = useToast()
  const { busy, run } = useRunner(toast)
  const [prompt, ask] = usePrompt()
  const canEdit = useCanEdit('growth')
  const d = useApi<Answer>('/api/growth/auto-campaigns')
  if (d.error && !d.data) return <GateView error={d.error} area={gt('gr_auto')} onRetry={d.reload} />
  if (!d.data) return <Loader />

  const toggle = (c: AutoCampaign, on: boolean) =>
    run(`t:${c.kind}`, () => api(`/api/growth/auto-campaigns/${c.kind}`, { method: 'PUT', body: { enabled: on } }), on ? gt('gr_a_on') : gt('gr_a_off'), d.silentReload)
  const reasonText = (reason: string) => (reason === 'unknown' ? gt('gr_a_error') : lt(`logs_r_${reason}` as LogsKey))
  const runNow = async (c: AutoCampaign) => {
    const r = await ask({ title: gt('gr_a_run_title', { name: gt(`gr_ak_${c.kind}` as GrowthKey) }), message: gt('gr_a_run_sub'), noInput: true, confirm: gt('gr_a_run') })
    if (!r) return
    await run(`r:${c.kind}`, async () => {
      const res = await api<{ sent?: number; failed?: number; more?: boolean; limit_reached?: boolean; reason?: string | null }>(`/api/growth/auto-campaigns/${c.kind}`, { method: 'POST' })
      if (res.reason && !res.sent) toast(reasonText(res.reason), 'error')
      else if (res.failed) toast(gt(res.reason ? 'gr_a_ran_failed' : 'gr_a_ran_failed_n', { n: fmtNumber(res.sent || 0), f: fmtNumber(res.failed), why: res.reason ? reasonText(res.reason) : '' }), 'error')
      else toast(gt(res.more ? 'gr_a_ran_more' : res.limit_reached ? 'gr_a_ran_limit' : 'gr_a_ran', { n: fmtNumber(res.sent || 0) }))
    }, undefined, d.silentReload)
  }

  return (
    <ScrollView contentContainerStyle={{ paddingBottom: 40, gap: 14 }} refreshControl={<RefreshControl refreshing={d.refreshing} onRefresh={d.refresh} tintColor={C.teal} />}>
      <Notice tone="info" icon="sparkle" text={gt('gr_a_web_note')} action={{ label: gt('gr_open_web'), onPress: () => void openWeb('/dashboard/auto-campaigns') }} />
      {d.data.campaigns.map(c => (
        <Panel key={c.kind}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <View style={{ width: 42, height: 42, borderRadius: 14, backgroundColor: c.enabled ? C.chip : C.lineSoft, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name={ICON[c.kind]} size={20} color={c.enabled ? C.chipInk : C.muted} />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <T w="bold" size={15}>{gt(`gr_ak_${c.kind}` as GrowthKey)}</T>
              <T size={12.5} color={C.muted} numberOfLines={2}>{gt(`gr_ak_${c.kind}_sub` as GrowthKey, { days: c.config.inactive_days })}</T>
            </View>
            <Toggle value={c.enabled} label={gt(`gr_ak_${c.kind}` as GrowthKey)} disabled={!canEdit || busy === `t:${c.kind}`} onChange={v => void toggle(c, v)} />
          </View>
          <View>
            <InfoRow label={gt('gr_a_sent_30d')} value={fmtNumber(c.sent_30d)} ltr />
            <InfoRow label={gt('gr_a_failed_30d')} value={fmtNumber(c.failed_30d)} ltr valueColor={c.failed_30d ? C.danger : undefined} />
            <InfoRow label={gt('gr_a_last_run')} value={c.last_run_at ? `${fmtRelative(c.last_run_at)} · ${gt('gr_a_sent_n', { n: fmtNumber(c.last_run_sent) })}` : gt('gr_a_never')} last />
          </View>
          {c.run_state ? <T size={12.5} color={c.run_state === 'sending' ? C.muted : C.danger}>{c.run_state === 'sending' ? gt('gr_a_sending') : reasonText(c.run_state)}</T> : null}
          {canEdit && c.id ? <Btn title={gt('gr_a_run')} icon="send" variant="outline" size="sm" disabled={c.run_state === 'sending'} loading={busy === `r:${c.kind}`} onPress={() => void runNow(c)} /> : null}
        </Panel>
      ))}
      {prompt}
    </ScrollView>
  )
}
