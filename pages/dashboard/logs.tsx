// Dashboard → Logs: what was sent through the API and by the system, what was
// delivered, what failed and why (lib/message-logs, migrations 375–377), plus
// email marketing and WhatsApp group / Channel sends (migrations 388–390,
// components/message-logs/ChannelLogs.tsx).
import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/router'
import { useQuery } from 'react-query'
import axios from 'axios'
import {
  ArrowDownTrayIcon, ArrowPathIcon, CheckCircleIcon, ChevronLeftIcon, ChevronRightIcon, ClockIcon,
  InformationCircleIcon, LockClosedIcon, PaperAirplaneIcon, ChartPieIcon, XCircleIcon, InboxIcon,
} from '@heroicons/react/24/outline'
import toast from 'react-hot-toast'
import DashboardLayout from '@/components/layout/DashboardLayout'
import {
  Badge, Button, Card, DataTable, EmptyState, Field, Input, PageHeader, SearchInput, Select, StatCard, Tabs, type Column,
} from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { LogDetailModal } from '@/components/message-logs/LogDetailModal'
import { ChannelLogs } from '@/components/message-logs/ChannelLogs'
import { CHANNEL_KEYS, statusView, type LogOptions, type LogRow, type LogsAnswer, type LogsTab, type WebhookRow } from '@/components/message-logs/shared'
import { SYSTEM_SOURCES } from '@/lib/message-logs/sources'
import { useT } from '@/lib/i18n-local'
import { useTranslation } from '@/hooks/useTranslation'
import messages from '@/locales/dashboard/message-logs/page'
import chMessages from '@/locales/dashboard/message-logs/channels'
import common from '@/locales/dashboard/common-a'

type Range = '1' | '7' | '30' | '90' | 'custom'
type Msgs = typeof messages.en
const DAY = 86400_000
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10)
const TABS: LogsTab[] = ['api', 'system', 'webhooks', 'email', 'groups']

export default function LogsPage() {
  const { t, fmtNumber, fmtDateTime, fmtDate, fmtTime } = useT(messages)
  const ct = useT(chMessages).t
  const tc = useT(common).t
  const router = useRouter()
  const { isRTL } = useTranslation()
  const [tab, setTab] = useState<LogsTab>('api')
  const [range, setRange] = useState<Range>('7')
  const [from, setFrom] = useState(() => isoDay(Date.now() - 6 * DAY))
  const [to, setTo] = useState(() => isoDay(Date.now()))
  const [status, setStatus] = useState('')
  const [channel, setChannel] = useState('')
  const [instance, setInstance] = useState('')
  const [source, setSource] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [search, setSearch] = useState('')
  const [q, setQ] = useState('')
  const [cursors, setCursors] = useState<string[]>([]) // cursor of each page after the first
  const [open, setOpen] = useState<{ kind: 'message' | 'rejected' | 'webhook'; id: string } | null>(null)
  const [exporting, setExporting] = useState(false)
  const [channelParams, setChannelParams] = useState<Record<string, string> | null>(null)
  const isChannel = tab === 'email' || tab === 'groups'

  // ?tab= deep link (e.g. from the API keys page)
  useEffect(() => {
    if (!router.isReady) return
    const raw = router.query.tab
    if (typeof raw === 'string' && (TABS as string[]).includes(raw)) setTab(raw as LogsTab)
  }, [router.isReady, router.query.tab])

  useEffect(() => { const h = setTimeout(() => setQ(search.replace(/\D/g, '')), 350); return () => clearTimeout(h) }, [search])
  // Five tabs scroll sideways on a phone: keep the selected one in view.
  useEffect(() => { document.getElementById(`logs-tab-${tab}`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' }) }, [tab])

  const params = useMemo(() => {
    const p: Record<string, string> = { tab, from, to }
    if (status) p.status = status
    if (tab !== 'webhooks') {
      if (channel) p.channel = channel
      if (instance) p.instance_id = instance
      if (q.length >= 3) p.q = q
      if (tab === 'system' && source) p.source = source
      if (tab === 'api' && apiKey) p.api_key_id = apiKey
    }
    return p
  }, [tab, from, to, status, channel, instance, q, source, apiKey])

  // Back to the first page whenever the filters change.
  const paramsKey = JSON.stringify(params)
  useEffect(() => { setCursors([]) }, [paramsKey])
  const cursor = cursors[cursors.length - 1]

  const opts = useQuery<LogOptions | undefined>('message-logs-options', () => axios.get<LogsAnswer>('/api/message-logs', { params: { tab: 'api', options: '1', summary: '0' } }).then(r => r.data.options), { staleTime: 300_000 })
  const summaryQ = useQuery<LogsAnswer<LogRow | WebhookRow>>(['message-logs', paramsKey], () => axios.get('/api/message-logs', { params }).then(r => r.data), { keepPreviousData: true, enabled: !cursor && !isChannel })
  const pageQ = useQuery<LogsAnswer<LogRow | WebhookRow>>(['message-logs-page', paramsKey, cursor], () => axios.get('/api/message-logs', { params: { ...params, cursor, summary: '0' } }).then(r => r.data), { keepPreviousData: true, enabled: !!cursor && !isChannel })
  const data = cursor ? pageQ.data : summaryQ.data
  const loading = cursor ? pageQ.isLoading || pageQ.isFetching : summaryQ.isLoading || (summaryQ.isFetching && !summaryQ.isRefetching)
  const isError = cursor ? pageQ.isError : summaryQ.isError
  const summary = summaryQ.data?.summary

  const pickRange = (r: Range) => {
    setRange(r)
    if (r !== 'custom') { setTo(isoDay(Date.now())); setFrom(isoDay(Date.now() - (Number(r) - 1) * DAY)) }
  }
  const resetFilters = () => { pickRange('7'); setStatus(''); setChannel(''); setInstance(''); setSource(''); setApiKey(''); setSearch('') }
  const filtered = !!(status || channel || instance || source || apiKey || q || range !== '7')

  const exportCsv = async () => {
    setExporting(true)
    try {
      const r = await axios.get('/api/message-logs/export', { params: isChannel ? channelParams || { tab } : params, responseType: 'blob' })
      const url = URL.createObjectURL(r.data as Blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `wabek-logs-${tab}-${from}-${to}.csv`
      document.body.appendChild(a); a.click(); a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 2000)
    } catch {
      toast.error(t('export_failed'))
    } finally {
      setExporting(false)
    }
  }

  const numberLabel = (i: LogOptions['instances'][number]) => (i.deleted ? tc('former_number', { name: i.name }) : i.name)
  const instName = (id: string | null) => {
    if (!id) return null
    const n = opts.data?.instances.find(i => i.id === id)
    return n ? numberLabel(n) : t('unknown_number')
  }
  const chLabel = (c: string) => ((CHANNEL_KEYS as readonly string[]).includes(c) ? t(`ch_${c}` as keyof Msgs) : t('ch_other'))

  const logColumns: Column<LogRow>[] = [
    {
      key: 'time', header: t('col_time'), headerClassName: 'whitespace-nowrap', hideBelow: 'sm',
      cell: r => (
        <div className="whitespace-nowrap tabular-nums">
          <div className="text-sm text-body">{fmtDate(r.created_at)}</div>
          <div className="text-xs text-muted">{fmtTime(r.created_at)}</div>
        </div>
      ),
    },
    {
      key: 'to', header: t('col_to'),
      cell: r => (
        <div className="min-w-0 max-w-[220px]">
          <div dir="ltr" className="truncate text-start font-medium text-ink tabular-nums">{r.to || t('none')}</div>
          {r.contact?.name ? <div dir="auto" className="truncate text-start text-xs text-body">{r.contact.name}</div> : null}
          <div className="truncate text-xs text-muted">{[chLabel(r.channel), instName(r.instance_id)].filter(Boolean).join(' · ')}</div>
          <div className="text-xs text-muted tabular-nums sm:hidden">{fmtDateTime(r.created_at)}</div>
        </div>
      ),
    },
    {
      key: 'source', header: t('col_source'), hideBelow: 'md',
      cell: r => <Badge tone={r.source === 'api' ? 'brand' : r.source === 'untagged' ? 'neutral' : 'violet'} size="sm">{t(`src_${r.source}` as keyof Msgs)}</Badge>,
    },
    {
      key: 'content', header: t('col_content'), hideBelow: 'lg', className: 'max-w-[220px]',
      cell: r => <span dir="auto" className="line-clamp-2 break-words text-start text-sm text-body">{r.content || t('none')}</span>,
    },
    {
      key: 'status', header: t('col_status'),
      cell: r => {
        const s = statusView(r)
        return (
          <div className="flex flex-col items-start gap-1">
            <Badge tone={s.tone} dot size="sm" className="whitespace-nowrap">{t(s.key)}</Badge>
            {r.reason ? <span className="line-clamp-3 max-w-[150px] text-xs text-danger sm:hidden">{t(`r_${r.reason}` as keyof Msgs)}</span> : null}
          </div>
        )
      },
    },
    {
      key: 'reason', header: t('col_reason'), hideBelow: 'sm', className: 'min-w-[160px] max-w-[260px]',
      cell: r => r.reason
        ? <span className="line-clamp-2 text-sm text-danger">{t(`r_${r.reason}` as keyof Msgs)}</span>
        : <span className="text-sm text-muted">{t('none')}</span>,
    },
  ]

  const whColumns: Column<WebhookRow>[] = [
    { key: 'time', header: t('col_time'), hideBelow: 'sm', cell: w => <div className="whitespace-nowrap tabular-nums"><div className="text-sm text-body">{fmtDate(w.created_at)}</div><div className="text-xs text-muted">{fmtTime(w.created_at)}</div></div> },
    { key: 'event', header: t('col_event'), cell: w => <div><code dir="ltr" className="text-xs text-ink">{w.event}</code><div className="text-xs text-muted tabular-nums sm:hidden">{fmtDateTime(w.created_at)}</div></div> },
    { key: 'target', header: t('col_target'), hideBelow: 'md', cell: w => <span dir="ltr" className="text-sm text-body">{w.label || w.target || t('none')}</span> },
    {
      key: 'status', header: t('col_status'),
      cell: w => (
        <div>
          <Badge tone={w.status === 'delivered' ? 'success' : w.status === 'failed' ? 'danger' : 'warning'} dot size="sm">{t(w.status === 'delivered' ? 'wh_delivered' : w.status === 'failed' ? 'wh_failed' : 'wh_pending')}</Badge>
          {w.next_attempt_at ? <div className="mt-1 text-xs text-muted">{t('wh_next', { time: fmtDateTime(w.next_attempt_at) })}</div> : null}
        </div>
      ),
    },
    { key: 'attempts', header: t('col_attempts'), hideBelow: 'sm', align: 'center', cell: w => <span className="tabular-nums">{fmtNumber(w.attempts)}</span> },
    { key: 'http', header: t('col_http'), hideBelow: 'sm', cell: w => <span className="tabular-nums">{w.last_status ?? t('none')}</span> },
    { key: 'error', header: t('col_error'), hideBelow: 'lg', className: 'max-w-[280px]', cell: w => <span dir="ltr" className="line-clamp-2 break-words text-start text-xs text-muted">{w.last_error || t('none')}</span> },
  ]

  const isWh = tab === 'webhooks'
  const rows = (data?.rows || []) as Array<LogRow & WebhookRow>
  const page = cursors.length + 1

  return (
    <DashboardLayout titleKey="sub_message_logs">
      <div className="flex flex-col gap-5">
        <PageHeader eyebrow={t('eyebrow')} title={t('title')} description={ct('page_description')}
          actions={<Button variant="secondary" icon={ArrowDownTrayIcon} loading={exporting} onClick={exportCsv} disabled={isChannel ? !channelParams : !data || data.locked} title={t('export_note')}>{t('export_csv')}</Button>} />

        <Tabs idPrefix="logs" value={tab} onChange={id => { setTab(id as LogsTab); setStatus(''); setSource(''); setApiKey('') }}
          tabs={TABS.map(id => ({ id, label: id === 'email' || id === 'groups' ? ct(`tab_${id}`) : t(`tab_${id}` as keyof Msgs) }))} />

        {isChannel ? (
          <ChannelLogs key={tab} tab={tab as 'email' | 'groups'} instName={instName} onParams={setChannelParams} features={opts.data?.features} />
        ) : summaryQ.data?.locked ? (
          <EmptyState variant="card" icon={LockClosedIcon} title={t('locked_title')} description={t('locked_desc')} action={<Button href="/dashboard/billing">{t('see_plans')}</Button>} />
        ) : (
          <>
            <Card variant="muted" padding="sm" className="flex items-start gap-3">
              <InformationCircleIcon className="mt-0.5 h-5 w-5 shrink-0 text-brand-ink" aria-hidden="true" />
              <div className="flex flex-col gap-1 text-sm text-body">
                <p>{t(`hint_${tab}` as keyof Msgs)}</p>
                {!isWh && summaryQ.data && summaryQ.data.failures_ready === false ? <p className="text-muted">{t('failures_not_ready')}</p> : null}
                {summaryQ.data && summaryQ.data.account_wide === false ? <p className="text-muted">{t('scoped_note')}</p> : null}
              </div>
            </Card>

            <div className="grid grid-cols-2 gap-3 sm:gap-3.5 lg:grid-cols-5">
              {!summary ? [0, 1, 2, 3, 4].map(i => <StatCard key={i} label="" value="" loading />) : (
                <>
                  <StatCard label={t(isWh ? 'wh_stat_total' : 'stat_total')} value={fmtNumber(summary.total)} sub={t('stat_total_sub')} icon={PaperAirplaneIcon} />
                  <StatCard label={t(isWh ? 'wh_stat_success' : 'stat_success')} value={fmtNumber(summary.success)} subTone="success" icon={CheckCircleIcon} />
                  <StatCard label={t(isWh ? 'wh_stat_pending' : 'stat_pending')} value={fmtNumber(summary.pending)} sub={isWh ? undefined : t('stat_pending_sub')} icon={ClockIcon} />
                  <StatCard label={t(isWh ? 'wh_stat_failed' : 'stat_failed')} value={fmtNumber(summary.failed)} icon={XCircleIcon}
                    sub={!isWh && summary.rejected ? t('stat_rejected_sub', { n: fmtNumber(summary.rejected) }) : undefined} subTone={summary.failed ? 'danger' : 'muted'} />
                  <StatCard label={t('stat_rate')} icon={ChartPieIcon}
                    value={summary.success_rate === null ? t('none') : `${fmtNumber(summary.success_rate)}%`}
                    sub={summary.success_rate === null ? t('stat_rate_none') : t(isWh ? 'wh_rate_sub' : 'stat_rate_sub')}
                    subTone={summary.success_rate === null ? 'muted' : summary.success_rate >= 90 ? 'success' : summary.success_rate >= 70 ? 'warning' : 'danger'} />
                </>
              )}
            </div>

            <Card className="flex flex-col gap-3">
              <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
                <Field label={t('f_range')}>
                  <Select value={range} onChange={e => pickRange(e.target.value as Range)}
                    options={(['1', '7', '30', '90', 'custom'] as Range[]).map(r => ({ value: r, label: t(`range_${r}` as keyof Msgs) }))} />
                </Field>
                {range === 'custom' ? (
                  <>
                    <Field label={t('f_from')}><Input type="date" dir="ltr" value={from} max={to} onChange={e => e.target.value && setFrom(e.target.value)} /></Field>
                    <Field label={t('f_to')}><Input type="date" dir="ltr" value={to} min={from} max={isoDay(Date.now())} onChange={e => e.target.value && setTo(e.target.value)} /></Field>
                  </>
                ) : null}
                <Field label={t('f_status')}>
                  <Select value={status} onChange={e => setStatus(e.target.value)} options={[
                    { value: '', label: t('status_all') },
                    { value: 'success', label: t(isWh ? 'wh_delivered' : 'status_success') },
                    { value: 'pending', label: t(isWh ? 'wh_pending' : 'status_pending') },
                    { value: 'failed', label: t(isWh ? 'wh_failed' : 'status_failed') },
                  ]} />
                </Field>
                {!isWh ? (
                  <>
                    <Field label={t('f_channel')}>
                      <Select value={channel} onChange={e => setChannel(e.target.value)} options={[{ value: '', label: t('channel_all') }, ...CHANNEL_KEYS.map(c => ({ value: c, label: chLabel(c) }))]} />
                    </Field>
                    <Field label={t('f_number')}>
                      <Select value={instance} onChange={e => setInstance(e.target.value)} options={[{ value: '', label: t('number_all') }, ...(opts.data?.instances || []).map(i => ({ value: i.id, label: numberLabel(i) }))]} />
                    </Field>
                    {tab === 'system' ? (
                      <Field label={t('f_source')}>
                        <Select value={source} onChange={e => setSource(e.target.value)} options={[{ value: '', label: t('source_all') }, ...SYSTEM_SOURCES.filter(s => s !== 'group').map(s => ({ value: s, label: t(`src_${s}` as keyof Msgs) }))]} />
                      </Field>
                    ) : (
                      <Field label={t('f_key')}>
                        <Select value={apiKey} onChange={e => setApiKey(e.target.value)} options={[{ value: '', label: t('key_all') }, ...(opts.data?.api_keys || []).map(k => ({ value: k.id, label: k.name }))]} />
                      </Field>
                    )}
                  </>
                ) : null}
              </div>
              {!isWh ? (
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <SearchInput value={search} onChange={setSearch} placeholder={t('f_search')} inputMode="tel" dir="ltr" wrapperClassName="sm:max-w-sm sm:flex-1" aria-label={t('f_search')} />
                  {filtered ? <Button variant="ghost" size="sm" icon={ArrowPathIcon} onClick={resetFilters}>{t('reset')}</Button> : null}
                </div>
              ) : filtered ? <div><Button variant="ghost" size="sm" icon={ArrowPathIcon} onClick={resetFilters}>{t('reset')}</Button></div> : null}
            </Card>

            <Card padding="none" className="overflow-hidden">
              {isError ? <LoadError title={t('load_failed')} onRetry={() => (cursor ? pageQ.refetch() : summaryQ.refetch())} /> : isWh ? (
                <DataTable<WebhookRow> columns={whColumns} rows={rows} rowKey={w => w.id} loading={loading} minWidth={340}
                  onRowClick={w => setOpen({ kind: 'webhook', id: w.id })}
                  empty={<EmptyState icon={InboxIcon} title={t('empty_title')} description={t('empty_desc')} size="sm" />} />
              ) : (
                <DataTable<LogRow> columns={logColumns} rows={rows} rowKey={r => `${r.kind}:${r.id}`} loading={loading} minWidth={340}
                  onRowClick={r => setOpen({ kind: r.kind, id: r.id })}
                  empty={<EmptyState icon={InboxIcon} title={t('empty_title')} description={t('empty_desc')} size="sm" />} />
              )}
              {(cursors.length > 0 || data?.next) && !isError ? (
                <div className="flex items-center justify-between gap-2 border-t border-line-soft px-4 py-3">
                  <Button variant="secondary" size="sm" icon={isRTL ? ChevronRightIcon : ChevronLeftIcon} disabled={!cursors.length || loading} onClick={() => setCursors(c => c.slice(0, -1))}>{t('newer')}</Button>
                  <span className="text-sm text-muted tabular-nums">{t('page_n', { n: fmtNumber(page) })}</span>
                  <Button variant="secondary" size="sm" iconEnd={isRTL ? ChevronLeftIcon : ChevronRightIcon} disabled={!data?.next || loading} onClick={() => data?.next && setCursors(c => [...c, data.next as string])}>{t('older')}</Button>
                </div>
              ) : null}
            </Card>
          </>
        )}
      </div>
      {open ? <LogDetailModal kind={open.kind} id={open.id} onClose={() => setOpen(null)} instName={instName} apiKeyName={id => opts.data?.api_keys.find(k => k.id === id)?.name || id} /> : null}
    </DashboardLayout>
  )
}
