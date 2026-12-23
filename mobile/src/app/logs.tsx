// Message logs: API vs system sends of the selected range — totals, success rate
// and the failed messages with the reason in plain words (GET /api/message-logs,
// plan allow_message_logs, team section message_logs). Email and Groups tabs:
// email marketing sends and WhatsApp group / Channel posts (tab=email|groups).
// Filters, details and CSV export stay on the web dashboard.
import React, { useState } from 'react'
import { RefreshControl, ScrollView, View } from 'react-native'
import { router } from 'expo-router'
import { useI18n } from '@/i18n'
import { useLogsT, type LogsKey } from '@/i18n/logs'
import { useLogsChT, type LogsChKey } from '@/i18n/logs-channels'
import { api } from '@/lib/api'
import { useApi } from '@/lib/useApi'
import { C } from '@/lib/theme'
import { Badge, Btn, Card, Chips, Empty, Loader, Ltr, Screen, SectionTitle, Segmented, T, TopBar } from '@/components/ui'
import { GateView } from '@/components/CrmKit'
import { Guard, Row } from '@/components/ops/OpsKit'

type Tab = 'api' | 'system' | 'email' | 'groups'
type Range = '1' | '7' | '30'
interface LogRow {
  kind: string; id: string; created_at: string; to: string | null; contact?: { name: string | null } | null; source?: string; reason: string | null; error_code: string | null
  // Email / Groups tabs
  status?: string; origin?: string; campaign_name?: string | null; target_type?: string; target_name?: string | null
}
interface Answer {
  locked?: boolean
  feature_locked?: boolean
  ready?: boolean
  rows: LogRow[]
  next: string | null
  summary?: { total: number; success: number; pending: number; failed: number; rejected: number; success_rate: number | null; by_status?: Record<string, number> }
}

/** Midnight of the phone's own day, `back` days ago. */
const dayStart = (back: number) => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate() - back).toISOString() }

export default function Logs() {
  const l = useLogsT()
  return (
    <Screen>
      <TopBar title={l('logs_title')} subtitle={l('logs_sub')} />
      <Guard feature="allow_message_logs" perm="message_logs" area={l('logs_title')}><Body /></Guard>
    </Screen>
  )
}

function Body() {
  const l = useLogsT()
  const c = useLogsChT()
  const { fmtNumber, fmtRelative } = useI18n()
  const [tab, setTab] = useState<Tab>('api')
  const [range, setRange] = useState<Range>('7')
  const [more, setMore] = useState<{ rows: LogRow[]; next: string | null } | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const query = { tab, from: dayStart(Number(range) - 1), to: dayStart(-1) }
  const all = useApi<Answer>('/api/message-logs', { query })
  const failed = useApi<Answer>('/api/message-logs', { query: { ...query, status: 'failed', summary: '0' } })

  const switchTab = (k: Tab) => { setTab(k); setMore(null) }
  const switchRange = (k: Range) => { setRange(k); setMore(null) }

  if (all.loading && !all.data) return <Loader />
  if (all.error && !all.data) return <GateView error={all.error} area={l('logs_title')} onRetry={all.reload} />
  const d = all.data!
  if (d.locked) return <Empty icon="lock" title={l('logs_locked')} action={{ label: l('logs_see_plans'), onPress: () => router.push('/setup/plans') }} />
  const isCh = tab === 'email' || tab === 'groups'
  const s = d.summary
  const by = s?.by_status || {}
  const rows = [...(failed.data?.rows || []), ...(more?.rows || [])]
  const next = more ? more.next : failed.data?.next || null

  const loadMore = async () => {
    if (!next || loadingMore) return
    setLoadingMore(true)
    try {
      const r = await api<Answer>('/api/message-logs', { query: { ...query, status: 'failed', summary: '0', cursor: next } })
      setMore(m => ({ rows: [...(m?.rows || []), ...r.rows], next: r.next }))
    } catch { /* keep what we have */ } finally { setLoadingMore(false) }
  }

  const rate = s?.success_rate
  return (
    <ScrollView contentContainerStyle={{ padding: 16, gap: 12, paddingBottom: 40 }}
      refreshControl={<RefreshControl refreshing={all.refreshing} onRefresh={() => { setMore(null); void all.refresh(); void failed.refresh() }} tintColor={C.teal} />}>
      <Segmented items={[{ key: 'api', label: l('logs_api') }, { key: 'system', label: l('logs_system') }, { key: 'email', label: c('lc_email') }, { key: 'groups', label: c('lc_groups') }]} value={tab} onChange={switchTab} />
      <Chips items={[{ key: '1', label: l('logs_today') }, { key: '7', label: l('logs_7') }, { key: '30', label: l('logs_30') }]} value={range} onChange={switchRange} />
      <T size={12.5} color={C.muted}>{tab === 'email' ? c('lc_hint_email') : tab === 'groups' ? c('lc_hint_groups') : l(tab === 'api' ? 'logs_hint_api' : 'logs_hint_system')}</T>
      {isCh && d.ready === false ? <T size={12} color={C.muted}>{c('lc_not_ready')}</T> : null}

      {d.feature_locked ? (
        <Empty icon="lock" title={c(tab === 'email' ? 'lc_locked_email' : 'lc_locked_groups')} action={{ label: l('logs_see_plans'), onPress: () => router.push('/setup/plans') }} />
      ) : null}

      {d.feature_locked ? null : s ? (
        <Card style={{ gap: 10 }}>
          <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' }}>
            <T size={13} color={C.muted}>{l('logs_rate')}</T>
            <Ltr w="bold" size={26} color={rate === null || rate === undefined ? C.muted : rate >= 90 ? C.success : rate >= 70 ? C.warning : C.danger}>{rate === null || rate === undefined ? '—' : `${fmtNumber(rate)}%`}</Ltr>
          </View>
          {tab === 'email' ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              <Stat label={l('logs_total')} value={fmtNumber(s.total)} />
              <Stat label={c('lc_sent')} value={fmtNumber(s.success)} color={C.success} />
              <Stat label={c('lc_opened')} value={fmtNumber((by.opened || 0) + (by.clicked || 0))} />
              <Stat label={c('lc_bounced')} value={fmtNumber(s.failed)} color={s.failed ? C.danger : undefined} />
            </View>
          ) : (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              <Stat label={l('logs_total')} value={fmtNumber(s.total)} />
              <Stat label={tab === 'groups' ? c('lc_sent') : l('logs_success')} value={fmtNumber(s.success)} color={C.success} />
              <Stat label={l('logs_pending')} value={fmtNumber(s.pending)} />
              <Stat label={l('logs_failed')} value={fmtNumber(s.failed)} color={s.failed ? C.danger : undefined} />
            </View>
          )}
          {s.rejected ? <T size={12} color={C.muted}>{l('logs_rejected', { n: fmtNumber(s.rejected) })}</T> : null}
        </Card>
      ) : null}

      {d.feature_locked ? null : <SectionTitle>{tab === 'email' ? c('lc_failed_email') : tab === 'groups' ? c('lc_failed_groups') : l('logs_failed_list')}</SectionTitle>}
      {d.feature_locked ? null : failed.loading && !failed.data ? <Loader /> : rows.length === 0 ? (
        <Empty icon="checkCircle" title={l('logs_no_failures')} />
      ) : (
        <Card padded={false} style={{ overflow: 'hidden' }}>
          {rows.map((r, i) => isCh ? (
            <Row key={`${r.kind}:${r.id}`} icon="alert" tone="danger" ltrTitle={tab === 'email' && r.kind !== 'email_campaign'}
              title={tab === 'email' ? (r.kind === 'email_campaign' ? `${c('lc_whole_campaign')}: ${r.campaign_name || ''}` : r.to || '—') : r.target_name || '—'}
              subtitle={[r.reason ? c(`lc_r_${r.reason}` as LogsChKey) : null, r.error_code ? `(${r.error_code})` : null].filter(Boolean).join(' ')}
              meta={`${fmtRelative(r.created_at)} · ${tab === 'email'
                ? [c(r.origin === 'api' ? 'lc_api' : r.origin === 'journey' ? 'lc_journey' : r.origin === 'campaign' ? 'lc_campaign' : 'lc_single'), r.campaign_name].filter(Boolean).join(' · ')
                : c(r.target_type === 'channel' ? 'lc_channel' : 'lc_group')}`}
              right={<Badge label={c(r.status === 'bounced' ? 'lc_bounced_badge' : 'lc_failed_badge')} tone="danger" />}
              last={i === rows.length - 1} />
          ) : (
            <Row key={`${r.kind}:${r.id}`} icon="alert" tone="danger" ltrTitle={!!r.to}
              title={r.to || r.contact?.name || '—'}
              subtitle={[r.reason ? l(`logs_r_${r.reason}` as LogsKey) : null, r.error_code ? `(${r.error_code})` : null].filter(Boolean).join(' ')}
              meta={`${fmtRelative(r.created_at)} · ${l(`logs_src_${r.source}` as LogsKey)}`}
              right={<Badge label={l(r.kind === 'rejected' ? 'logs_rejected_badge' : 'logs_failed_badge')} tone="danger" />}
              last={i === rows.length - 1} />
          ))}
        </Card>
      )}
      {next && !d.feature_locked ? <Btn title={l('logs_more')} variant="ghost" size="md" onPress={loadMore} loading={loadingMore} disabled={loadingMore} /> : null}
      <T size={12} color={C.muted} style={{ textAlign: 'center' }}>{l('logs_web_hint')}</T>
    </ScrollView>
  )
}

function Stat({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <View style={{ flexGrow: 1, flexBasis: '45%', backgroundColor: C.bg, borderRadius: 12, paddingVertical: 8, paddingHorizontal: 10, gap: 2 }}>
      <T size={12} color={C.muted}>{label}</T>
      <Ltr w="bold" size={18} color={color || C.ink}>{value}</Ltr>
    </View>
  )
}
