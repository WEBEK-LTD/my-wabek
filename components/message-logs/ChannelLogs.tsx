// Dashboard → Logs: the Email and Groups & Channels tabs. Same patterns as the
// API / System tabs (summary cards, filters, table, keyset paging, details
// drawer); rows come from GET /api/message-logs?tab=email|groups (migration 389
// views over the native send tables). Copy: locales/dashboard/message-logs/channels.ts.
import { useEffect, useMemo, useState } from 'react'
import { useQuery } from 'react-query'
import axios from 'axios'
import {
  ArrowPathIcon, ChartPieIcon, CheckCircleIcon, ChevronLeftIcon, ChevronRightIcon, ClockIcon, EnvelopeOpenIcon,
  InboxIcon, InformationCircleIcon, LockClosedIcon, PaperAirplaneIcon, UserIcon, MegaphoneIcon, UserGroupIcon, XCircleIcon,
} from '@heroicons/react/24/outline'
import {
  Badge, Button, Card, DataTable, EmptyState, Field, Input, Modal, SearchInput, Select, Skeleton, StatCard, type Column, type Tone,
} from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { useT } from '@/lib/i18n-local'
import { useTranslation } from '@/hooks/useTranslation'
import messages from '@/locales/dashboard/message-logs/channels'
import pageMessages from '@/locales/dashboard/message-logs/page'
import {
  EMAIL_STATUSES, GROUP_STATUSES, type EmailLogRow, type EmailStatus, type GroupLogRow, type GroupStatus,
} from '@/lib/message-logs/channels'

type Msgs = typeof messages.en
type Range = '1' | '7' | '30' | '90' | 'custom'
type ChannelTab = 'email' | 'groups'
const DAY = 86400_000
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10)

interface Summary { total: number; success: number; pending: number; failed: number; success_rate: number | null; by_status: Record<string, number> }
interface ChannelOptions { campaigns: { id: string; name: string }[]; groups: { id: string; name: string; instance_id: string }[]; channels: { id: string; name: string; instance_id: string }[] }
interface Answer<R> {
  rows: R[]; next: string | null; summary?: Summary; ready?: boolean; account_wide?: boolean
  feature_locked?: boolean; feature?: string; locked?: boolean; channel_options?: ChannelOptions
}

export const EMAIL_TONE: Record<EmailStatus, Tone> = {
  queued: 'warning', sent: 'info', delivered: 'success', opened: 'success', clicked: 'success',
  bounced: 'danger', complained: 'danger', unsubscribed: 'neutral', failed: 'danger',
}
export const GROUP_TONE: Record<GroupStatus, Tone> = { pending: 'warning', sent: 'success', delivered: 'success', read: 'success', failed: 'danger' }

export function ChannelLogs({ tab, instName, onParams, features }: {
  tab: ChannelTab
  instName: (id: string | null) => string | null
  /** The current filters, for the page's CSV export. */
  onParams: (p: Record<string, string>) => void
  features?: { email: boolean; groups: boolean; channels: boolean }
}) {
  const { t, fmtNumber, fmtDate, fmtTime, fmtDateTime } = useT(messages)
  const p = useT(pageMessages).t
  const { isRTL } = useTranslation()
  const isEmail = tab === 'email'
  const [range, setRange] = useState<Range>('7')
  const [from, setFrom] = useState(() => isoDay(Date.now() - 6 * DAY))
  const [to, setTo] = useState(() => isoDay(Date.now()))
  const [status, setStatus] = useState('')
  const [campaign, setCampaign] = useState('')
  const [targetType, setTargetType] = useState('')
  const [target, setTarget] = useState('')
  const [instance, setInstance] = useState('')
  const [search, setSearch] = useState('')
  const [q, setQ] = useState('')
  const [cursors, setCursors] = useState<string[]>([])
  const [open, setOpen] = useState<{ kind: string; id: string } | null>(null)

  useEffect(() => { const h = setTimeout(() => setQ(search.trim()), 350); return () => clearTimeout(h) }, [search])

  const params = useMemo(() => {
    const r: Record<string, string> = { tab, from, to }
    if (status) r.status = status
    if (q.length >= 2) r.q = q
    if (isEmail) { if (campaign) r.campaign = campaign } else {
      if (targetType) r.target_type = targetType
      if (target) r.target_id = target
      if (instance) r.instance_id = instance
    }
    return r
  }, [tab, from, to, status, q, isEmail, campaign, targetType, target, instance])
  const paramsKey = JSON.stringify(params)
  useEffect(() => { setCursors([]); onParams(params) }, [paramsKey]) // eslint-disable-line react-hooks/exhaustive-deps
  const cursor = cursors[cursors.length - 1]

  type Row = EmailLogRow | GroupLogRow
  const optsQ = useQuery<ChannelOptions | undefined>(['message-logs-ch-options', tab], () => axios.get<Answer<Row>>('/api/message-logs', { params: { tab, options: '1', summary: '0' } }).then(r => r.data.channel_options), { staleTime: 300_000 })
  const summaryQ = useQuery<Answer<Row>>(['message-logs', paramsKey], () => axios.get('/api/message-logs', { params }).then(r => r.data), { keepPreviousData: true, enabled: !cursor })
  const pageQ = useQuery<Answer<Row>>(['message-logs-page', paramsKey, cursor], () => axios.get('/api/message-logs', { params: { ...params, cursor, summary: '0' } }).then(r => r.data), { keepPreviousData: true, enabled: !!cursor })
  const data = cursor ? pageQ.data : summaryQ.data
  const loading = cursor ? pageQ.isLoading || pageQ.isFetching : summaryQ.isLoading || (summaryQ.isFetching && !summaryQ.isRefetching)
  const isError = cursor ? pageQ.isError : summaryQ.isError
  const s = summaryQ.data?.summary

  const pickRange = (r: Range) => {
    setRange(r)
    if (r !== 'custom') { setTo(isoDay(Date.now())); setFrom(isoDay(Date.now() - (Number(r) - 1) * DAY)) }
  }
  const resetFilters = () => { pickRange('7'); setStatus(''); setCampaign(''); setTargetType(''); setTarget(''); setInstance(''); setSearch('') }
  const filtered = !!(status || campaign || targetType || target || instance || q || range !== '7')

  if (summaryQ.data?.locked) {
    return <EmptyState variant="card" icon={LockClosedIcon} title={p('locked_title')} description={p('locked_desc')} action={<Button href="/dashboard/billing">{p('see_plans')}</Button>} />
  }
  if (summaryQ.data?.feature_locked) {
    return (
      <EmptyState variant="card" icon={LockClosedIcon} title={t(isEmail ? 'locked_email_title' : 'locked_groups_title')}
        description={t(isEmail ? 'locked_email_desc' : 'locked_groups_desc')} action={<Button href="/dashboard/billing">{t('see_plans')}</Button>} />
    )
  }

  const opts = optsQ.data
  const targets = [
    ...(!targetType || targetType === 'group' ? (opts?.groups || []).map(g => ({ value: g.id, label: g.name, instance: g.instance_id })) : []),
    ...(!targetType || targetType === 'channel' ? (opts?.channels || []).map(c => ({ value: c.id, label: c.name, instance: c.instance_id })) : []),
  ].filter(o => !instance || o.instance === instance)
  const numbers = Array.from(new Set([...(opts?.groups || []), ...(opts?.channels || [])].map(g => g.instance_id)))
  const mediaLabel = (m: string | null) => (m ? t((['image', 'video', 'audio', 'document', 'sticker'].includes(m) ? `m_${m}` : 'm_media') as keyof Msgs) : null)

  const timeCol = <R extends { created_at: string }>(): Column<R> => ({
    key: 'time', header: t('col_time'), headerClassName: 'whitespace-nowrap', hideBelow: 'sm',
    cell: r => <div className="whitespace-nowrap tabular-nums"><div className="text-sm text-body">{fmtDate(r.created_at)}</div><div className="text-xs text-muted">{fmtTime(r.created_at)}</div></div>,
  })
  const statusCell = (label: string, tone: Tone, reason: string | null) => (
    <div className="flex flex-col items-start gap-1">
      <Badge tone={tone} dot size="sm" className="whitespace-nowrap">{label}</Badge>
      {reason ? <span className="line-clamp-3 max-w-[120px] text-xs text-danger sm:hidden">{reason}</span> : null}
    </div>
  )
  const reasonCol = <R extends { reason: string | null }>(): Column<R> => ({
    key: 'reason', header: t('col_reason'), hideBelow: 'sm', className: 'min-w-[160px] max-w-[260px]',
    cell: r => r.reason ? <span className="line-clamp-2 text-sm text-danger">{t(`r_${r.reason}` as keyof Msgs)}</span> : <span className="text-sm text-muted">{t('none')}</span>,
  })

  const emailCols: Column<EmailLogRow>[] = [
    timeCol<EmailLogRow>(),
    {
      key: 'to', header: t('col_to'),
      cell: r => (
        <div className="min-w-0 max-w-[160px] sm:max-w-[240px]">
          {r.kind === 'email_campaign'
            ? <div className="truncate text-start font-medium text-ink">{t('campaign_level')}</div>
            : <div dir="ltr" className="truncate text-start font-medium text-ink">{r.to || t('none')}</div>}
          {r.name ? <div dir="auto" className="truncate text-start text-xs text-body">{r.name}</div> : null}
          <div dir="auto" className="truncate text-start text-xs text-muted lg:hidden">{r.subject || ''}</div>
          <div className="text-xs text-muted tabular-nums sm:hidden">{fmtDateTime(r.created_at)}</div>
        </div>
      ),
    },
    { key: 'subject', header: t('col_subject'), hideBelow: 'lg', className: 'max-w-[220px]', cell: r => <span dir="auto" className="line-clamp-2 break-words text-start text-sm text-body">{r.subject || t('none')}</span> },
    {
      key: 'source', header: t('col_source'), hideBelow: 'md', className: 'max-w-[180px]',
      cell: r => (
        <div className="flex min-w-0 flex-col items-start gap-0.5">
          <Badge tone={r.origin === 'api' ? 'brand' : 'violet'} size="sm">{t(`o_${r.origin}` as keyof Msgs)}</Badge>
          {r.campaign_name ? <span dir="auto" className="w-full truncate text-start text-xs text-muted">{r.campaign_name}</span> : null}
        </div>
      ),
    },
    { key: 'status', header: t('col_status'), cell: r => statusCell(t(`es_${r.status}` as keyof Msgs), EMAIL_TONE[r.status], r.reason ? t(`r_${r.reason}` as keyof Msgs) : null) },
    reasonCol<EmailLogRow>(),
  ]

  const groupCols: Column<GroupLogRow>[] = [
    timeCol<GroupLogRow>(),
    {
      key: 'target', header: t('col_target'),
      cell: r => (
        <div className="min-w-0 max-w-[160px] sm:max-w-[240px]">
          <div dir="auto" className="truncate text-start font-medium text-ink">{r.target_name || r.target_jid || t('none')}</div>
          <div className="truncate text-xs text-muted">{[t(r.target_type === 'channel' ? 't_channel' : 't_group'), instName(r.instance_id)].filter(Boolean).join(' · ')}</div>
          <div dir="auto" className="truncate text-start text-xs text-body lg:hidden">{r.content}</div>
          <div className="text-xs text-muted tabular-nums sm:hidden">{fmtDateTime(r.created_at)}</div>
        </div>
      ),
    },
    {
      key: 'post', header: t('col_post'), hideBelow: 'lg', className: 'max-w-[240px]',
      cell: r => (
        <div className="flex min-w-0 flex-col items-start gap-0.5">
          {r.content && !(r.media_type && r.content === `[${r.media_type}]`) ? <span dir="auto" className="line-clamp-2 break-words text-start text-sm text-body">{r.content}</span> : null}
          {r.media_type ? <Badge tone="neutral" size="sm">{mediaLabel(r.media_type)}</Badge> : !r.content ? <span className="text-sm text-muted">{t('none')}</span> : null}
        </div>
      ),
    },
    { key: 'status', header: t('col_status'), cell: r => statusCell(t(`gs_${r.status}` as keyof Msgs), GROUP_TONE[r.status], r.reason ? t(`r_${r.reason}` as keyof Msgs) : null) },
    reasonCol<GroupLogRow>(),
  ]

  const rows = (data?.rows || []) as Row[]
  const page = cursors.length + 1
  const by = s?.by_status || {}
  const notReady = summaryQ.data?.ready === false
  const scoped = summaryQ.data?.account_wide === false

  return (
    <>
      <Card variant="muted" padding="sm" className="flex items-start gap-3">
        <InformationCircleIcon className="mt-0.5 h-5 w-5 shrink-0 text-brand-ink" aria-hidden="true" />
        <div className="flex min-w-0 flex-col gap-1 text-sm text-body">
          <p>{t(isEmail ? 'hint_email' : 'hint_groups')}</p>
          {isEmail ? <p className="text-muted">{t('delivered_note')}</p> : null}
          {notReady ? <p className="text-muted">{t('not_ready')}</p> : null}
          {scoped ? <p className="text-muted">{t(isEmail ? 'scoped_email' : 'scoped_groups')}</p> : null}
        </div>
      </Card>

      <div className="grid grid-cols-2 gap-3 sm:gap-3.5 lg:grid-cols-5">
        {!s ? [0, 1, 2, 3, 4].map(i => <StatCard key={i} label="" value="" loading />) : isEmail ? (
          <>
            <StatCard label={t('st_total')} value={fmtNumber(s.total)} icon={PaperAirplaneIcon} sub={by.queued ? t('st_queued_sub', { n: fmtNumber(by.queued) }) : undefined} />
            <StatCard label={t('st_sent')} value={fmtNumber(s.success)} sub={t('st_sent_sub')} icon={CheckCircleIcon} />
            <StatCard label={t('st_opened')} value={fmtNumber((by.opened || 0) + (by.clicked || 0))} sub={t('st_opened_sub', { n: fmtNumber(by.clicked || 0) })} icon={EnvelopeOpenIcon} />
            <StatCard label={t('st_failed')} value={fmtNumber(s.failed)} icon={XCircleIcon} subTone={s.failed ? 'danger' : 'muted'}
              sub={by.complained || by.unsubscribed ? t('st_failed_sub', { c: fmtNumber(by.complained || 0), u: fmtNumber(by.unsubscribed || 0) }) : undefined} />
            <StatCard label={t('st_rate')} icon={ChartPieIcon} value={s.success_rate === null ? t('none') : `${fmtNumber(s.success_rate)}%`}
              sub={s.success_rate === null ? t('st_rate_none') : t('st_rate_sub')}
              subTone={s.success_rate === null ? 'muted' : s.success_rate >= 95 ? 'success' : s.success_rate >= 85 ? 'warning' : 'danger'} />
          </>
        ) : (
          <>
            <StatCard label={t('gst_total')} value={fmtNumber(s.total)} sub={t('gst_total_sub')} icon={PaperAirplaneIcon} />
            <StatCard label={t('gst_sent')} value={fmtNumber(s.success)} subTone="success" icon={CheckCircleIcon} />
            <StatCard label={t('gst_pending')} value={fmtNumber(s.pending)} icon={ClockIcon} />
            <StatCard label={t('gst_failed')} value={fmtNumber(s.failed)} icon={XCircleIcon} subTone={s.failed ? 'danger' : 'muted'} />
            <StatCard label={t('st_rate')} icon={ChartPieIcon} value={s.success_rate === null ? t('none') : `${fmtNumber(s.success_rate)}%`}
              sub={s.success_rate === null ? t('st_rate_none') : t('gst_rate_sub')}
              subTone={s.success_rate === null ? 'muted' : s.success_rate >= 90 ? 'success' : s.success_rate >= 70 ? 'warning' : 'danger'} />
          </>
        )}
      </div>

      <Card className="flex flex-col gap-3">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          <Field label={t('f_range')}>
            <Select value={range} onChange={e => pickRange(e.target.value as Range)}
              options={(['1', '7', '30', '90', 'custom'] as Range[]).map(r => ({ value: r, label: p(`range_${r}` as keyof typeof pageMessages.en) }))} />
          </Field>
          {range === 'custom' ? (
            <>
              <Field label={p('f_from')}><Input type="date" dir="ltr" value={from} max={to} onChange={e => e.target.value && setFrom(e.target.value)} /></Field>
              <Field label={p('f_to')}><Input type="date" dir="ltr" value={to} min={from} max={isoDay(Date.now())} onChange={e => e.target.value && setTo(e.target.value)} /></Field>
            </>
          ) : null}
          <Field label={t('f_status')}>
            <Select value={status} onChange={e => setStatus(e.target.value)} options={[
              { value: '', label: t('status_all') },
              ...(isEmail ? EMAIL_STATUSES.map(st => ({ value: st, label: t(`es_${st}` as keyof Msgs) })) : GROUP_STATUSES.map(st => ({ value: st, label: t(`gs_${st}` as keyof Msgs) }))),
            ]} />
          </Field>
          {isEmail ? (
            <Field label={t('f_campaign')}>
              <Select value={campaign} onChange={e => setCampaign(e.target.value)} options={[
                { value: '', label: t('campaign_all') }, { value: 'api', label: t('origin_api') }, { value: 'journey', label: t('origin_journey') }, { value: 'other', label: t('origin_other') },
                ...(opts?.campaigns || []).map(c => ({ value: c.id, label: c.name })),
              ]} />
            </Field>
          ) : (
            <>
              {features?.groups !== false && features?.channels !== false ? (
                <Field label={t('f_type')}>
                  <Select value={targetType} onChange={e => { setTargetType(e.target.value); setTarget('') }} options={[
                    { value: '', label: t('type_all') }, { value: 'group', label: t('type_group') }, { value: 'channel', label: t('type_channel') },
                  ]} />
                </Field>
              ) : null}
              <Field label={t('f_target')}>
                <Select value={target} onChange={e => setTarget(e.target.value)} options={[{ value: '', label: t('target_all') }, ...targets.map(o => ({ value: o.value, label: o.label }))]} />
              </Field>
              {numbers.length > 1 ? (
                <Field label={t('f_number')}>
                  <Select value={instance} onChange={e => { setInstance(e.target.value); setTarget('') }} options={[{ value: '', label: t('number_all') }, ...numbers.map(id => ({ value: id, label: instName(id) || id.slice(0, 8) }))]} />
                </Field>
              ) : null}
            </>
          )}
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <SearchInput value={search} onChange={setSearch} placeholder={t(isEmail ? 'f_search_email' : 'f_search_groups')} dir="auto"
            wrapperClassName="sm:max-w-sm sm:flex-1" aria-label={t(isEmail ? 'f_search_email' : 'f_search_groups')} />
          {filtered ? <Button variant="ghost" size="sm" icon={ArrowPathIcon} onClick={resetFilters}>{t('reset')}</Button> : null}
        </div>
      </Card>

      <Card padding="none" className="overflow-hidden">
        {isError ? <LoadError title={t('load_failed')} onRetry={() => (cursor ? pageQ.refetch() : summaryQ.refetch())} /> : isEmail ? (
          <DataTable<EmailLogRow> columns={emailCols} rows={rows as EmailLogRow[]} rowKey={r => `${r.kind}:${r.id}`} loading={loading} minWidth={340}
            onRowClick={r => setOpen({ kind: r.kind, id: r.id })}
            empty={<EmptyState icon={InboxIcon} title={t('empty_title')} description={t('empty_desc')} size="sm" />} />
        ) : (
          <DataTable<GroupLogRow> columns={groupCols} rows={rows as GroupLogRow[]} rowKey={r => `${r.kind}:${r.id}`} loading={loading} minWidth={340}
            onRowClick={r => setOpen({ kind: r.kind, id: r.id })}
            empty={<EmptyState icon={InboxIcon} title={t('empty_title')} description={t('empty_desc')} size="sm" />} />
        )}
        {(cursors.length > 0 || data?.next) && !isError ? (
          <div className="flex items-center justify-between gap-2 border-t border-line-soft px-4 py-3">
            <Button variant="secondary" size="sm" icon={isRTL ? ChevronRightIcon : ChevronLeftIcon} disabled={!cursors.length || loading} onClick={() => setCursors(c => c.slice(0, -1))}>{p('newer')}</Button>
            <span className="text-sm text-muted tabular-nums">{p('page_n', { n: fmtNumber(page) })}</span>
            <Button variant="secondary" size="sm" iconEnd={isRTL ? ChevronLeftIcon : ChevronRightIcon} disabled={!data?.next || loading} onClick={() => data?.next && setCursors(c => [...c, data.next as string])}>{p('older')}</Button>
          </div>
        ) : null}
      </Card>
      {open ? <ChannelLogDetail kind={open.kind} id={open.id} onClose={() => setOpen(null)} instName={instName} /> : null}
    </>
  )
}

// ── Details drawer ───────────────────────────────────────────────────────────
interface Detail {
  kind: string
  row: EmailLogRow | GroupLogRow
  record: Record<string, unknown>
  events?: { id: string; type: string; provider: string | null; url: string | null; detail: string | null; created_at: string }[]
  job?: { id: string; status: string; total: number; sent_count: number; failed_count: number } | null
}

function Info({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 rounded-xl bg-surface-2 px-3 py-2">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="min-w-0 break-words text-sm text-ink">{children}</dd>
    </div>
  )
}

export function ChannelLogDetail({ kind, id, onClose, instName }: { kind: string; id: string; onClose: () => void; instName: (id: string | null) => string | null }) {
  const { t, fmtDateTime, fmtNumber } = useT(messages)
  const q = useQuery<Detail>(['message-log', kind, id], () => axios.get(`/api/message-logs/${id}`, { params: { kind } }).then(r => r.data))
  const d = q.data
  const isEmail = kind.startsWith('email_')
  const title = t(isEmail ? 'd_email' : kind === 'channel_post' ? 'd_channel' : 'd_group')
  const e = isEmail ? (d?.row as EmailLogRow | undefined) : undefined
  const g = !isEmail ? (d?.row as GroupLogRow | undefined) : undefined
  const r = d?.row
  const steps = e ? ([['tl_sent', e.sent_at], ['tl_delivered', e.delivered_at], ['tl_opened', e.opened_at], ['tl_clicked', e.clicked_at], ['tl_bounced', e.bounced_at], ['tl_complained', e.complained_at], ['tl_unsubscribed', e.unsubscribed_at]] as const).filter(([, at]) => at) : []

  return (
    <Modal open onClose={onClose} title={title} size="lg" footer={<Button variant="secondary" onClick={onClose}>{t('close')}</Button>}>
      {q.isLoading ? <Skeleton lines={8} /> : q.isError || !d || !r ? <LoadError size="sm" onRetry={() => q.refetch()} /> : (
        <div className="flex flex-col gap-4">
          {r.reason ? (
            <section className="rounded-xl border border-danger/30 bg-danger-bg px-3.5 py-3">
              <h3 className="text-xs font-semibold text-danger">{t('d_reason')}</h3>
              <p className="mt-1 text-[15px] font-medium text-ink">{t(`r_${r.reason}` as keyof Msgs)}</p>
              <h3 className="mt-3 text-xs font-semibold text-body">{t('d_fix')}</h3>
              <p className="mt-0.5 text-sm text-body">{t(`fx_${r.reason}` as keyof Msgs)}</p>
              {r.error_code || r.error_message ? (
                <div className="mt-2 flex flex-col gap-0.5 text-xs text-body">
                  {r.error_code ? <span><b>{t('d_code')}:</b> <code dir="ltr">{r.error_code}</code></span> : null}
                  {r.error_message ? <span className="break-words"><b>{t('d_msg')}:</b> <span dir="ltr">{r.error_message}</span></span> : null}
                </div>
              ) : null}
            </section>
          ) : null}

          {e ? (
            <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <Info label={t('d_to')}>{e.kind === 'email_campaign' ? t('campaign_level') : <span dir="ltr">{e.to || t('none')}</span>}{e.name ? <span className="text-muted"> · {e.name}</span> : null}</Info>
              <Info label={t('d_status')}><Badge tone={EMAIL_TONE[e.status]} dot size="sm">{t(`es_${e.status}` as keyof Msgs)}</Badge></Info>
              <Info label={t('d_source')}>{t(`o_${e.origin}` as keyof Msgs)}{e.campaign_name ? <span className="text-muted"> · <span dir="auto">{e.campaign_name}</span></span> : null}</Info>
              <Info label={t('d_opens')}><span className="tabular-nums">{t('d_opens_v', { o: fmtNumber(e.open_count), c: fmtNumber(e.click_count) })}</span></Info>
              {e.subject ? <div className="sm:col-span-2"><Info label={t('d_subject')}><span dir="auto">{e.subject}</span></Info></div> : null}
            </dl>
          ) : g ? (
            <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <Info label={t('d_target')}><span dir="auto">{g.target_name || t('none')}</span> <span className="text-muted">· {t(g.target_type === 'channel' ? 't_channel' : 't_group')}</span></Info>
              <Info label={t('d_status')}><Badge tone={GROUP_TONE[g.status]} dot size="sm">{t(`gs_${g.status}` as keyof Msgs)}</Badge></Info>
              <Info label={t('d_number')}>{instName(g.instance_id) || t('none')}</Info>
              <Info label={t('tl_created')}><span className="tabular-nums">{fmtDateTime(g.created_at)}</span></Info>
              {g.media_type ? <Info label={t('d_media')}>{t((['image', 'video', 'audio', 'document', 'sticker'].includes(g.media_type) ? `m_${g.media_type}` : 'm_media') as keyof Msgs)}{g.media_filename ? <span dir="auto" className="text-muted"> · {g.media_filename}</span> : null}</Info> : null}
              {d.job ? <Info label={t('d_job')}><span className="tabular-nums">{t('d_job_v', { sent: fmtNumber(d.job.sent_count), failed: fmtNumber(d.job.failed_count), total: fmtNumber(d.job.total) })}</span></Info> : null}
            </dl>
          ) : null}

          {g && (g.content || d.record.content || d.record.text) ? (
            <section>
              <h3 className="mb-1 text-xs font-semibold text-muted">{t('d_content')}</h3>
              <p dir="auto" className="whitespace-pre-wrap break-words rounded-xl bg-surface-2 px-3 py-2 text-start text-sm text-ink">{String(d.record.content || d.record.text || g.content)}</p>
            </section>
          ) : null}

          {e && e.kind !== 'email_campaign' ? (
            <section>
              <h3 className="mb-1 text-xs font-semibold text-muted">{t('d_timeline')}</h3>
              <ol className="flex flex-col gap-1.5 text-sm">
                <li className="flex justify-between gap-3"><span className="text-body">{t('tl_created')}</span><span className="tabular-nums text-ink">{fmtDateTime(e.created_at)}</span></li>
                {steps.map(([k, at]) => <li key={k} className="flex justify-between gap-3"><span className="text-body">{t(k)}</span><span className="tabular-nums text-ink">{fmtDateTime(at)}</span></li>)}
              </ol>
            </section>
          ) : null}

          {d.events?.length ? (
            <section>
              <h3 className="mb-1 text-xs font-semibold text-muted">{t('d_events')}</h3>
              <ol className="flex flex-col gap-1.5 text-sm">
                {d.events.map(ev => (
                  <li key={ev.id} className="flex flex-col gap-0.5 rounded-lg bg-surface-2 px-3 py-1.5">
                    <div className="flex justify-between gap-3"><span className="text-ink">{t((`ev_${ev.type}` in messages.en ? `ev_${ev.type}` : 'none') as keyof Msgs)}</span><span className="tabular-nums text-muted">{fmtDateTime(ev.created_at)}</span></div>
                    {ev.detail || ev.url ? <span dir="ltr" className="break-all text-start text-xs text-muted">{ev.detail || ev.url}</span> : null}
                  </li>
                ))}
              </ol>
            </section>
          ) : null}

          <div className="flex flex-wrap gap-2">
            {e?.contact_id ? <Button size="sm" variant="secondary" icon={UserIcon} href={`/dashboard/contacts/${e.contact_id}`}>{t('link_contact')}</Button> : null}
            {e?.campaign_id ? <Button size="sm" variant="secondary" icon={MegaphoneIcon} href={`/dashboard/email-marketing/${e.campaign_id}`}>{t('link_campaign')}</Button> : null}
            {g ? <Button size="sm" variant="secondary" icon={UserGroupIcon} href="/dashboard/wa-groups">{t('link_groups')}</Button> : null}
          </div>

          <details className="rounded-xl border border-line-soft">
            <summary className="cursor-pointer px-3 py-2 text-sm font-medium text-ink">{t('d_record')}</summary>
            <pre dir="ltr" className="max-h-80 overflow-auto border-t border-line-soft bg-surface-2 px-3 py-2 text-start text-xs leading-relaxed text-body">{JSON.stringify(d.record, null, 2)}</pre>
          </details>
        </div>
      )}
    </Modal>
  )
}
