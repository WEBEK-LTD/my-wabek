// Message logs: API vs system sends of the selected range — totals, success rate
// and the failed messages with the reason in plain words (GET /api/message-logs,
// plan allow_message_logs, team section message_logs). Filters, details and CSV
// export stay on the web dashboard.
import React, { useState } from 'react'
import { RefreshControl, ScrollView, View } from 'react-native'
import { router } from 'expo-router'
import { useI18n } from '@/i18n'
import { useLogsT, type LogsKey } from '@/i18n/logs'
import { api } from '@/lib/api'
import { useApi } from '@/lib/useApi'
import { C } from '@/lib/theme'
import { Badge, Btn, Card, Chips, Empty, Loader, Ltr, Screen, SectionTitle, Segmented, T, TopBar } from '@/components/ui'
import { GateView } from '@/components/CrmKit'
import { Guard, Row } from '@/components/ops/OpsKit'

type Tab = 'api' | 'system'
type Range = '1' | '7' | '30'
interface LogRow { kind: 'message' | 'rejected'; id: string; created_at: string; to: string | null; contact: { name: string | null } | null; source: string; reason: string | null; error_code: string | null }
interface Answer {
  locked?: boolean
  rows: LogRow[]
  next: string | null
  summary?: { total: number; success: number; pending: number; failed: number; rejected: number; success_rate: number | null }
}

const DAY = 86400_000
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10)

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
  const { fmtNumber, fmtRelative } = useI18n()
  const [tab, setTab] = useState<Tab>('api')
  const [range, setRange] = useState<Range>('7')
  const [more, setMore] = useState<{ rows: LogRow[]; next: string | null } | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const query = { tab, from: isoDay(Date.now() - (Number(range) - 1) * DAY), to: isoDay(Date.now()) }
  const all = useApi<Answer>('/api/message-logs', { query })
  const failed = useApi<Answer>('/api/message-logs', { query: { ...query, status: 'failed', summary: '0' } })

  const switchTab = (k: Tab) => { setTab(k); setMore(null) }
  const switchRange = (k: Range) => { setRange(k); setMore(null) }

  if (all.loading && !all.data) return <Loader />
  if (all.error && !all.data) return <GateView error={all.error} area={l('logs_title')} onRetry={all.reload} />
  const d = all.data!
  if (d.locked) return <Empty icon="lock" title={l('logs_locked')} action={{ label: l('logs_see_plans'), onPress: () => router.push('/setup/plans') }} />
  const s = d.summary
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
      <Segmented items={[{ key: 'api', label: l('logs_api') }, { key: 'system', label: l('logs_system') }]} value={tab} onChange={switchTab} />
      <Chips items={[{ key: '1', label: l('logs_today') }, { key: '7', label: l('logs_7') }, { key: '30', label: l('logs_30') }]} value={range} onChange={switchRange} />
      <T size={12.5} color={C.muted}>{l(tab === 'api' ? 'logs_hint_api' : 'logs_hint_system')}</T>

      {s ? (
        <Card style={{ gap: 10 }}>
          <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' }}>
            <T size={13} color={C.muted}>{l('logs_rate')}</T>
            <Ltr w="bold" size={26} color={rate === null || rate === undefined ? C.muted : rate >= 90 ? C.success : rate >= 70 ? C.warning : C.danger}>{rate === null || rate === undefined ? '—' : `${fmtNumber(rate)}%`}</Ltr>
          </View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <Stat label={l('logs_total')} value={fmtNumber(s.total)} />
            <Stat label={l('logs_success')} value={fmtNumber(s.success)} color={C.success} />
            <Stat label={l('logs_pending')} value={fmtNumber(s.pending)} />
            <Stat label={l('logs_failed')} value={fmtNumber(s.failed)} color={s.failed ? C.danger : undefined} />
          </View>
          {s.rejected ? <T size={12} color={C.muted}>{l('logs_rejected', { n: fmtNumber(s.rejected) })}</T> : null}
        </Card>
      ) : null}

      <SectionTitle>{l('logs_failed_list')}</SectionTitle>
      {failed.loading && !failed.data ? <Loader /> : rows.length === 0 ? (
        <Empty icon="checkCircle" title={l('logs_no_failures')} />
      ) : (
        <Card padded={false} style={{ overflow: 'hidden' }}>
          {rows.map((r, i) => (
            <Row key={`${r.kind}:${r.id}`} icon="alert" tone="danger" ltrTitle
              title={r.to || '—'}
              subtitle={[r.reason ? l(`logs_r_${r.reason}` as LogsKey) : null, r.error_code ? `(${r.error_code})` : null].filter(Boolean).join(' ')}
              meta={`${fmtRelative(r.created_at)} · ${l(`logs_src_${r.source}` as LogsKey)}`}
              right={<Badge label={l(r.kind === 'rejected' ? 'logs_rejected_badge' : 'logs_failed_badge')} tone="danger" />}
              last={i === rows.length - 1} />
          ))}
        </Card>
      )}
      {next ? <Btn title={l('logs_more')} variant="ghost" size="md" onPress={loadMore} loading={loadingMore} disabled={loadingMore} /> : null}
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
