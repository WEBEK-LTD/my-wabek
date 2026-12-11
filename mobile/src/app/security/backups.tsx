// Backups: status of the latest backups and the schedule; back up now, download (owner / team admin).
import React from 'react'
import { RefreshControl, ScrollView } from 'react-native'
import * as WebBrowser from 'expo-web-browser'
import { useI18n } from '@/i18n'
import { useOpsT, type OpsKey } from '@/i18n/ops'
import { api, ApiError } from '@/lib/api'
import { useApi, useErrorText } from '@/lib/useApi'
import { fmtBytes } from '@/lib/ops/logic'
import { useManager } from '@/lib/ops/useManager'
import type { BackupsAnswer } from '@/lib/ops/types'
import { C } from '@/lib/theme'
import { Badge, Btn, Card, Empty, Loader, Screen, SectionTitle, TopBar, useToast } from '@/components/ui'
import { GateView, InfoRow, useRunner } from '@/components/CrmKit'
import { Guard, Row } from '@/components/ops/OpsKit'

export default function Backups() {
  const o = useOpsT()
  const { isManager } = useManager()
  return (
    <Screen>
      <TopBar title={o('bk_title')} subtitle={o('bk_sub')} />
      <Guard feature="allow_backups" area={o('bk_title')}>{isManager ? <Body /> : <Empty icon="shield" title={o('ops_owner_only')} />}</Guard>
    </Screen>
  )
}

function Body() {
  const o = useOpsT()
  const { fmtDate, fmtTime, fmtRelative } = useI18n()
  const toast = useToast()
  const errText = useErrorText()
  const { busy, run } = useRunner(toast)
  const q = useApi<BackupsAnswer>('/api/governance/backups')
  if (q.loading && !q.data) return <Loader />
  if (!q.data) return <GateView error={q.error} area={o('bk_title')} onRetry={q.reload} />
  const { backups, schedule } = q.data

  const now = () => run('now', async () => {
    try { await api('/api/governance/backups', { method: 'POST', body: { format: 'json' } }) } catch (e) {
      if (e instanceof ApiError && e.code === 'rate_limited') { toast(o('bk_rate_limited'), 'error'); return }
      throw e
    }
    toast(o('bk_done'))
  }, undefined, q.silentReload)
  const download = async (id: string) => {
    try {
      const r = await api<{ url: string }>(`/api/governance/backups/${id}`)
      await WebBrowser.openBrowserAsync(r.url)
    } catch (e) { toast(errText(e), 'error') }
  }

  return (
    <ScrollView contentContainerStyle={{ padding: 16, gap: 12, paddingBottom: 40 }} refreshControl={<RefreshControl refreshing={q.refreshing} onRefresh={q.refresh} tintColor={C.teal} />}>
      <Card>
        <InfoRow icon="calendar" label={o('bk_schedule')} value={o(`bk_s_${schedule.backup_schedule}` as OpsKey)} />
        {schedule.backup_next_at ? <InfoRow icon="clock" label={o('bk_next')} value={`${fmtDate(schedule.backup_next_at)} · ${fmtTime(schedule.backup_next_at)}`} /> : null}
        <InfoRow icon="database" label={o('bk_keep')} value={o('bk_keep_n', { n: schedule.backup_keep })} />
        <InfoRow icon="trash" label={o('bk_bin_days')} value={o('bk_days_n', { n: schedule.recycle_bin_days })} last />
        <Btn title={o('bk_now')} icon="database" variant="teal" size="md" style={{ marginTop: 12 }} loading={busy === 'now'} onPress={() => void now()} />
      </Card>
      <SectionTitle>{o('bk_latest')}</SectionTitle>
      {backups.length === 0 ? <Empty icon="database" title={o('bk_empty')} /> : (
        <Card padded={false} style={{ overflow: 'hidden' }}>
          {backups.map((b, i) => (
            <Row key={b.id} icon="database" tone={b.status === 'ready' ? 'success' : b.status === 'failed' ? 'danger' : 'brand'}
              title={`${fmtDate(b.created_at)} · ${fmtTime(b.created_at)}`}
              subtitle={`${o(b.trigger === 'manual' ? 'bk_manual' : 'bk_scheduled')} · ${b.format.toUpperCase()} · ${fmtBytes(b.size_bytes)}`}
              meta={b.error || (b.finished_at ? fmtRelative(b.finished_at) : null)}
              right={<Badge label={o(`bk_st_${b.status}` as OpsKey)} tone={b.status === 'ready' ? 'success' : b.status === 'failed' ? 'danger' : 'brand'} />}
              onPress={b.status === 'ready' ? () => void download(b.id) : undefined}
              last={i === backups.length - 1} />
          ))}
        </Card>
      )}
    </ScrollView>
  )
}
