import React, { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ArrowDownTrayIcon, BanknotesIcon, ChartBarIcon, CursorArrowRaysIcon, LinkIcon, MegaphoneIcon, PlusIcon,
  PresentationChartLineIcon, ShoppingCartIcon, TrashIcon, UserPlusIcon, CheckBadgeIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import {
  AreaChart, Badge, Button, Card, CardHeader, DataTable, EmptyState, Field, Input, Modal, PageHeader, Select, Skeleton, StatCard, Tabs, cn,
} from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { LockedCard, MoneyTotals, NotReadyCard, RangeTabs, errorCode, errorText, useMoney, type RangeId } from '@/components/crm-qw/Shared'
import type { Money } from '@/lib/crm-qw/logic'
import { CurrencyField } from '@/components/CurrencyField'
import { useT } from '@/lib/i18n-local'
import currencyText from '@/locales/dashboard/currency'
import messages from '@/locales/dashboard/crm-quick-wins/ads'
import common from '@/locales/dashboard/crm-quick-wins/common'

type M = typeof messages.en

interface Row {
  key: string; kind: 'ad' | 'post' | 'link' | 'campaign' | 'channel'; label: string; sub: string | null; channel?: string | null
  leads: number; conversions: number; revenueTotals: Money[]; costTotals: Money[]
  conversionRate: number | null; cpl: number | null; cpa: number | null; roas: number | null; roi: number | null
}
interface Report {
  locked: boolean; from: string; to: string; currency: string
  totals: Row; rows: Row[]; daily: { date: string; ads: number; links: number }[]; unattributedLeads: number
  meta: { ad_account_id: string; has_token: boolean }; settings: { currency: string; conversion: 'confirmed_or_paid' | 'paid' }
}
interface Cost { id: string; source_key: string; period_start: string; period_end: string; amount: number; currency: string | null; origin: string; note: string | null; label: string | null }

const KIND_ICON = { ad: MegaphoneIcon, post: PresentationChartLineIcon, link: LinkIcon, campaign: ChartBarIcon, channel: CursorArrowRaysIcon }

function useSourceLabel() {
  const { t } = useT(messages)
  return (r: Pick<Row, 'kind' | 'label'>) => {
    if (r.kind === 'channel') {
      const key = `ch_${r.label}` as keyof M
      return (messages.en as Record<string, string>)[key as string] ? t(key) : r.label
    }
    return r.label
  }
}

/* ── Cost form ────────────────────────────────────────────────────────────── */

function CostModal({ open, onClose, currency, from, to }: { open: boolean; onClose: () => void; currency: string; from: string; to: string }) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const qc = useQueryClient()
  const { data } = useQuery<{ ads: { ad_id: string; ad_name: string | null; campaign_id: string | null; campaign_name: string | null }[]; links: { id: string; name: string }[] }>('crm-ad-costs-sources', () => axios.get('/api/crm/ads/costs?sources=1').then(r => r.data), { enabled: open })
  const [type, setType] = useState<'ad' | 'campaign' | 'link'>('ad')
  const [f, setF] = useState({ ad_id: '', ad_name: '', campaign_id: '', link_id: '', from, to, amount: '', currency, note: '' })
  React.useEffect(() => { if (open) setF(s => ({ ...s, from, to, currency: s.currency || currency })) }, [open, from, to, currency])
  const campaigns = useMemo(() => {
    const m = new Map<string, string>()
    for (const a of data?.ads || []) if (a.campaign_id) m.set(a.campaign_id, a.campaign_name || a.campaign_id)
    return Array.from(m.entries())
  }, [data?.ads])
  const sourceKey = type === 'ad' ? (f.ad_id.trim() ? `ad:${f.ad_id.trim()}` : '') : type === 'campaign' ? (f.campaign_id.trim() ? `campaign:${f.campaign_id.trim()}` : '') : (f.link_id ? `link:${f.link_id}` : '')
  const save = useMutation(() => axios.post('/api/crm/ads/costs', { source_key: sourceKey, period_start: f.from, period_end: f.to, amount: Number(f.amount), currency: f.currency, note: f.note, ad_name: f.ad_name }), {
    onSuccess: () => { qc.invalidateQueries('crm-ads-report'); qc.invalidateQueries('crm-ad-costs'); toast.success(t('cost_saved')); onClose() },
    onError: (e: unknown) => void toast.error(errorText(e, { invalid_source: t('err_source'), invalid_period: t('err_period'), invalid_amount: t('err_amount') }, tc('action_failed'))),
  })
  return (
    <Modal open={open} onClose={onClose} icon={BanknotesIcon} title={t('cost_title')} description={t('cost_desc')}
      footer={<><Button variant="secondary" onClick={onClose}>{tc('cancel')}</Button><Button type="submit" form="crm-cost-form" loading={save.isLoading} disabled={!sourceKey || f.amount === ''}>{t('save_cost')}</Button></>}>
      <form id="crm-cost-form" className="flex flex-col gap-4" onSubmit={e => { e.preventDefault(); save.mutate() }}>
        <Tabs variant="segmented" size="sm" value={type} onChange={v => setType(v as typeof type)} aria-label={t('f_source_type')} fullWidth
          tabs={[{ id: 'ad', label: t('kind_ad') }, { id: 'campaign', label: t('kind_campaign') }, { id: 'link', label: t('kind_link') }]} />
        {type === 'ad' && (<>
          {!!data?.ads.length && <Field label={t('f_ad')}><Select value={data.ads.some(a => a.ad_id === f.ad_id) ? f.ad_id : ''} placeholder={t('f_ad_pick')} onChange={e => setF(s => ({ ...s, ad_id: e.target.value }))} options={data.ads.map(a => ({ value: a.ad_id, label: `${a.ad_name || a.ad_id}${a.campaign_name ? ` · ${a.campaign_name}` : ''}` }))} /></Field>}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('f_ad_id')} hint={t('f_ad_id_hint')}><Input dir="ltr" value={f.ad_id} maxLength={64} onChange={e => setF(s => ({ ...s, ad_id: e.target.value.replace(/[^A-Za-z0-9_.:-]/g, '') }))} /></Field>
            <Field label={t('f_ad_name')}><Input value={f.ad_name} maxLength={200} onChange={e => setF(s => ({ ...s, ad_name: e.target.value }))} /></Field>
          </div>
        </>)}
        {type === 'campaign' && (
          campaigns.length
            ? <Field label={t('kind_campaign')}><Select value={f.campaign_id} placeholder={t('f_ad_pick')} onChange={e => setF(s => ({ ...s, campaign_id: e.target.value }))} options={campaigns.map(([id, name]) => ({ value: id, label: name }))} /></Field>
            : <Field label={t('f_campaign_id')}><Input dir="ltr" value={f.campaign_id} maxLength={64} onChange={e => setF(s => ({ ...s, campaign_id: e.target.value.replace(/[^A-Za-z0-9_.:-]/g, '') }))} /></Field>
        )}
        {type === 'link' && <Field label={t('f_link')}><Select value={f.link_id} placeholder={t('f_ad_pick')} onChange={e => setF(s => ({ ...s, link_id: e.target.value }))} options={(data?.links || []).map(l => ({ value: l.id, label: l.name }))} /></Field>}
        <div className="grid grid-cols-2 gap-4">
          <Field label={t('f_from')}><Input type="date" dir="ltr" value={f.from} onChange={e => setF(s => ({ ...s, from: e.target.value }))} /></Field>
          <Field label={t('f_to')}><Input type="date" dir="ltr" value={f.to} onChange={e => setF(s => ({ ...s, to: e.target.value }))} /></Field>
        </div>
        <div className="grid grid-cols-[1fr_110px] gap-3">
          <Field label={t('f_amount')} required><Input type="number" dir="ltr" min={0} step="0.01" value={f.amount} onChange={e => setF(s => ({ ...s, amount: e.target.value }))} /></Field>
          <CurrencyField label={t('f_currency')} placeholder="USD" value={f.currency} onChange={v => setF(s => ({ ...s, currency: v }))} />
        </div>
        <Field label={t('f_note')}><Input value={f.note} maxLength={300} onChange={e => setF(s => ({ ...s, note: e.target.value }))} /></Field>
      </form>
    </Modal>
  )
}

/* ── Meta connection ──────────────────────────────────────────────────────── */

function MetaModal({ open, onClose, report, days, canEdit }: { open: boolean; onClose: () => void; report?: Report; days: RangeId; canEdit: boolean }) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const money = useMoney()
  const qc = useQueryClient()
  const [account, setAccount] = useState('')
  const [token, setToken] = useState('')
  const [conversion, setConversion] = useState<'confirmed_or_paid' | 'paid'>('confirmed_or_paid')
  const [currency, setCurrency] = useState('')
  React.useEffect(() => {
    if (open && report) { setAccount(report.meta?.ad_account_id || ''); setToken(''); setConversion(report.settings?.conversion || 'confirmed_or_paid'); setCurrency(report.settings?.currency || '') }
  }, [open, report])
  const { t: tCur } = useT(currencyText)
  const errMap = { meta_token_invalid: t('err_meta_token'), meta_account_invalid: t('err_meta_account'), meta_not_connected: t('err_meta_not_connected'), invalid_currency: tCur('invalid') }
  const save = useMutation((clear?: boolean) => axios.put('/api/crm/settings', { section: 'ads', settings: { conversion, currency }, meta: clear ? { clear: true } : { ad_account_id: account, token } }), {
    onSuccess: () => { qc.invalidateQueries('crm-ads-report'); setToken(''); toast.success(tc('saved')) },
    onError: (e: unknown) => void toast.error(errorText(e, errMap, tc('save_failed'))),
  })
  const sync = useMutation(() => axios.post('/api/crm/ads/meta-sync', { days: Number(days) }), {
    onSuccess: (r) => { qc.invalidateQueries('crm-ads-report'); qc.invalidateQueries('crm-ad-costs'); toast.success(t('meta_synced', { ads: r.data.ads, spend: money(r.data.spend, r.data.currency) })) },
    onError: (e: unknown) => void toast.error(errorText(e, errMap, tc('action_failed'))),
  })
  const connected = !!report?.meta?.has_token && !!report?.meta?.ad_account_id
  return (
    <Modal open={open} onClose={onClose} icon={MegaphoneIcon} title={t('meta_title')} description={t('meta_desc')}
      footer={<><Button variant="secondary" onClick={onClose}>{tc('close')}</Button>{canEdit && <Button loading={save.isLoading} onClick={() => save.mutate(false)}>{t('meta_save')}</Button>}</>}>
      <fieldset disabled={!canEdit} className="flex flex-col gap-4">
        <div className="flex items-center justify-between gap-3 rounded-card border border-line bg-surface-2 px-4 py-3">
          <Badge tone={connected ? 'success' : 'neutral'} dot>{connected ? t('meta_connected') : t('meta_not_connected')}</Badge>
          {connected && canEdit && (
            <div className="flex gap-2">
              <Button size="sm" variant="secondary" icon={ArrowDownTrayIcon} loading={sync.isLoading} onClick={() => sync.mutate()}>{t('meta_sync')}</Button>
              <Button size="sm" variant="ghost" onClick={() => save.mutate(true)}>{t('meta_disconnect')}</Button>
            </div>
          )}
        </div>
        <Field label={t('meta_account')} hint={t('meta_account_hint')}><Input dir="ltr" inputMode="numeric" startAdornment="act_" value={account} onChange={e => setAccount(e.target.value.replace(/[^0-9]/g, ''))} /></Field>
        <Field label={t('meta_token')} hint={report?.meta?.has_token ? t('meta_token_saved') : undefined}><Input dir="ltr" type="password" autoComplete="new-password" value={token} placeholder={report?.meta?.has_token ? '••••••••' : 'EAAG…'} onChange={e => setToken(e.target.value)} /></Field>
        <div className="grid gap-4 border-t border-line pt-4 sm:grid-cols-2">
          <Field label={t('conversion_label')}><Select value={conversion} onChange={e => setConversion(e.target.value as typeof conversion)} options={[{ value: 'confirmed_or_paid', label: t('conv_confirmed_or_paid') }, { value: 'paid', label: t('conv_paid') }]} /></Field>
          <CurrencyField label={t('report_currency')} placeholder="USD" value={currency} onChange={setCurrency} disabled={!canEdit} />
        </div>
      </fieldset>
    </Modal>
  )
}

/* ── Spend entries ────────────────────────────────────────────────────────── */

function CostsCard({ canEdit, onAdd }: { canEdit: boolean; onAdd: () => void }) {
  const { t, fmtDate, fmtNumber } = useT(messages)
  const { t: tc } = useT(common)
  const money = useMoney()
  const qc = useQueryClient()
  const [origin, setOrigin] = useState<'all' | 'manual' | 'meta_api'>('all')
  const [page, setPage] = useState(0)
  const { data, isLoading, isError, refetch } = useQuery<{ costs: Cost[]; total: number; page: number; pageSize: number }>(['crm-ad-costs', origin, page],
    () => axios.get('/api/crm/ads/costs', { params: { origin: origin === 'all' ? undefined : origin, page } }).then(r => r.data), { keepPreviousData: true })
  const pages = data ? Math.ceil(data.total / data.pageSize) : 1
  const labelFor = (c: Cost) => {
    const [kind, ...id] = c.source_key.split(':')
    return c.label || (kind === 'link' ? t('deleted_link') : `${t(`kind_${kind}` as keyof M)} ${id.join(':')}`)
  }
  const del = useMutation((id: string) => axios.delete(`/api/crm/ads/costs?id=${id}`), {
    onSuccess: () => { qc.invalidateQueries('crm-ad-costs'); qc.invalidateQueries('crm-ads-report'); toast.success(t('cost_deleted')) },
    onError: (e: unknown) => void toast.error(errorText(e, {}, tc('action_failed'))),
  })
  return (
    <Card padding="none">
      <CardHeader title={t('costs_title')} icon={BanknotesIcon} divider action={canEdit ? <Button size="sm" variant="secondary" icon={PlusIcon} onClick={onAdd}>{t('add_cost')}</Button> : undefined} />
      <div className="px-5 py-3 sm:px-6">
        <Tabs variant="pills" size="sm" value={origin} onChange={v => { setOrigin(v as typeof origin); setPage(0) }} aria-label={t('costs_col_origin')}
          tabs={[{ id: 'all', label: t('origin_all') }, { id: 'manual', label: t('origin_manual') }, { id: 'meta_api', label: t('origin_meta_api') }]} />
      </div>
      {isError ? <LoadError onRetry={() => refetch()} /> : (
        <DataTable<Cost> rows={data?.costs} loading={isLoading} rowKey={c => c.id} minWidth={560} caption={t('costs_title')} dense
          empty={<EmptyState size="sm" icon={BanknotesIcon} title={t(origin === 'all' ? 'costs_empty' : 'costs_empty_filter')} description={origin === 'all' ? t('costs_empty_desc') : undefined} />}
          columns={[
            { key: 'src', header: t('costs_col_source'), cell: c => <span className="block max-w-[260px] truncate text-ink">{labelFor(c)}</span> },
            { key: 'period', header: t('costs_col_period'), cell: c => <span className="tabular text-[13px] text-muted">{c.period_start === c.period_end ? fmtDate(c.period_start) : `${fmtDate(c.period_start)} – ${fmtDate(c.period_end)}`}</span> },
            { key: 'amount', header: t('costs_col_amount'), align: 'end', cell: c => <span className="tabular font-semibold text-ink">{money(c.amount, c.currency)}</span> },
            { key: 'origin', header: t('costs_col_origin'), hideBelow: 'sm', cell: c => <Badge size="sm" tone={c.origin === 'meta_api' ? 'info' : 'neutral'}>{t(`origin_${c.origin}` as keyof M)}</Badge> },
            ...(canEdit ? [{ key: 'x', header: <span className="sr-only">{tc('delete')}</span>, align: 'end' as const, cell: (c: Cost) => c.origin === 'manual' ? <Button size="icon-sm" variant="ghost" icon={TrashIcon} aria-label={tc('delete')} onClick={() => del.mutate(c.id)} /> : null }] : []),
          ]} />
      )}
      {data && pages > 1 && (
        <div className="flex items-center justify-between gap-3 border-t border-line px-5 py-3 sm:px-6">
          <p className="text-xs text-muted">{tc('page_of', { page: fmtNumber(data.page + 1), pages: fmtNumber(pages) })}</p>
          <div className="flex gap-2">
            <Button size="sm" variant="secondary" disabled={data.page === 0} onClick={() => setPage(data.page - 1)}>{tc('prev')}</Button>
            <Button size="sm" variant="secondary" disabled={data.page + 1 >= pages} onClick={() => setPage(data.page + 1)}>{tc('next')}</Button>
          </div>
        </div>
      )}
    </Card>
  )
}

/* ── Page ─────────────────────────────────────────────────────────────────── */

export default function AdsPage() {
  const { t, fmtNumber, locale } = useT(messages)
  const { t: tc } = useT(common)
  const money = useMoney()
  const srcLabel = useSourceLabel()
  const canEdit = usePermissions().can('ads', 'edit')
  const [range, setRange] = useState<RangeId>('30')
  const [group, setGroup] = useState<'source' | 'campaign' | 'channel'>('source')
  const [costOpen, setCostOpen] = useState(false)
  const [metaOpen, setMetaOpen] = useState(false)
  const { data, isLoading, isError, refetch, error } = useQuery<Report>(['crm-ads-report', range, group],
    () => axios.get('/api/crm/ads/report', { params: { days: range, group } }).then(r => r.data), { keepPreviousData: true, retry: false })
  const cur = data?.currency || ''
  const tot = data?.totals
  const labels = useMemo(() => (data?.daily || []).map(d => new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' }).format(new Date(`${d.date}T12:00:00`))), [data?.daily, locale])
  const notReady = errorCode(error) === 'not_migrated'
  const roiTone = (v: number | null) => (v === null ? 'text-muted' : v >= 0 ? 'text-success' : 'text-danger')

  return (
    <DashboardLayout title={t('title')}>
      <div className="flex flex-col gap-6">
        <PageHeader eyebrow={tc('eyebrow')} title={t('title')} description={t('description')}
          actions={!data?.locked ? (<>
            <Button variant="secondary" icon={MegaphoneIcon} onClick={() => setMetaOpen(true)}>{t('meta')}</Button>
            {canEdit && <Button icon={PlusIcon} onClick={() => setCostOpen(true)}>{t('add_cost')}</Button>}
          </>) : undefined} />

        {notReady ? <NotReadyCard /> : data?.locked ? (
          <div className="flex flex-col gap-4">
            <LockedCard title={t('links_only_title')} description={t('links_only_desc')} />
            <div className="flex justify-center"><Button variant="secondary" icon={LinkIcon} href="/dashboard/crm/wa-links">{t('open_links')}</Button></div>
          </div>
        ) : isError ? <Card><LoadError onRetry={() => refetch()} /></Card> : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <RangeTabs value={range} onChange={setRange} />
              <Tabs variant="segmented" size="sm" value={group} onChange={v => setGroup(v as typeof group)} aria-label={t('group_aria')}
                tabs={[{ id: 'source', label: t('group_source') }, { id: 'campaign', label: t('group_campaign') }, { id: 'channel', label: t('group_channel') }]} />
            </div>
            <div className="grid gap-3.5 [grid-template-columns:repeat(auto-fit,minmax(200px,1fr))]">
              <StatCard loading={isLoading} icon={UserPlusIcon} label={t('kpi_leads')} value={fmtNumber(tot?.leads ?? 0)} sub={t('kpi_leads_sub')} sparkline={(data?.daily || []).map(d => d.ads + d.links)} />
              <StatCard loading={isLoading} icon={ShoppingCartIcon} label={t('kpi_conversions')} value={fmtNumber(tot?.conversions ?? 0)} sub={tot?.conversionRate !== null && tot ? t('kpi_conversion_rate', { n: fmtNumber(tot.conversionRate) }) : undefined} subTone="success" />
              <StatCard loading={isLoading} icon={CheckBadgeIcon} label={t('kpi_revenue')} value={<MoneyTotals totals={tot?.revenueTotals} currency={cur} />} sub={t('kpi_revenue_sub')} />
              <StatCard loading={isLoading} icon={BanknotesIcon} label={t('kpi_spend')} value={<MoneyTotals totals={tot?.costTotals} currency={cur} />} sub={tot && tot.cpl !== null ? t('kpi_spend_sub', { cpl: money(tot.cpl, tot.costTotals[0].currency) }) : tot?.costTotals.length ? undefined : t('kpi_spend_none')} />
              <StatCard loading={isLoading} icon={ChartBarIcon} label={t('kpi_roas')} value={tot?.roas !== null && tot ? `${fmtNumber(tot.roas)}×` : '—'} sub={tot?.roi !== null && tot ? t('kpi_roi', { n: fmtNumber(tot.roi) }) : tot?.costTotals.length ? t('kpi_roas_mixed') : t('kpi_spend_none')} subTone={tot?.roi !== null && tot ? (tot.roi >= 0 ? 'success' : 'danger') : 'muted'} />
            </div>

            <Card>
              <CardHeader title={t('chart_title')} />
              {isLoading ? <Skeleton className="h-52 w-full" /> : (
                <AreaChart height={200} labels={labels} ariaLabel={t('chart_aria')} series={[
                  { name: t('chart_ads'), data: (data?.daily || []).map(d => d.ads) },
                  { name: t('chart_links'), data: (data?.daily || []).map(d => d.links), color: '#8BE07A', fill: false },
                ]} />
              )}
            </Card>

            <Card padding="none">
              <CardHeader title={t('table_title')} divider />
              <DataTable<Row> rows={data?.rows} loading={isLoading} rowKey={r => r.key} minWidth={900} caption={t('table_title')}
                empty={<EmptyState icon={CursorArrowRaysIcon} title={t('empty_title')} description={t('empty_desc')} action={<Button icon={LinkIcon} href="/dashboard/crm/wa-links">{t('empty_action')}</Button>} />}
                columns={[
                  { key: 'src', header: t('col_source'), cell: r => {
                    const Icon = KIND_ICON[r.kind]
                    return (
                      <div className="flex min-w-0 items-center gap-3">
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-chip text-brand-ink"><Icon className="h-[18px] w-[18px]" aria-hidden="true" /></span>
                        <div className="min-w-0">
                          <p className="max-w-[260px] truncate font-medium text-ink">{srcLabel(r)}</p>
                          <p className="flex items-center gap-1.5 text-xs text-muted"><span>{t(`kind_${r.kind}` as keyof M)}</span>{r.sub && <><span aria-hidden="true">·</span><span className="max-w-[200px] truncate">{r.sub}</span></>}</p>
                        </div>
                      </div>
                    )
                  } },
                  { key: 'leads', header: t('col_leads'), align: 'end', cell: r => <span className="tabular font-semibold text-ink">{fmtNumber(r.leads)}</span> },
                  { key: 'conv', header: t('col_conversions'), align: 'end', cell: r => <span className="tabular text-ink">{fmtNumber(r.conversions)}</span> },
                  { key: 'rate', header: t('col_rate'), align: 'end', hideBelow: 'md', cell: r => <span className="tabular text-muted">{r.conversionRate === null ? '—' : `${fmtNumber(r.conversionRate)}%`}</span> },
                  { key: 'rev', header: t('col_revenue'), align: 'end', cell: r => <span className="tabular text-ink"><MoneyTotals totals={r.revenueTotals} currency={cur} /></span> },
                  { key: 'cost', header: t('col_spend'), align: 'end', cell: r => <span className="tabular text-muted">{r.costTotals.length ? <MoneyTotals totals={r.costTotals} currency={cur} /> : '—'}</span> },
                  { key: 'cpl', header: t('col_cpl'), align: 'end', hideBelow: 'lg', cell: r => <span className="tabular text-muted">{r.cpl === null ? '—' : money(r.cpl, r.costTotals[0].currency)}</span> },
                  { key: 'roas', header: t('col_roas'), align: 'end', hideBelow: 'md', cell: r => <span className="tabular text-ink">{r.roas === null ? '—' : `${fmtNumber(r.roas)}×`}</span> },
                  { key: 'roi', header: t('col_roi'), align: 'end', cell: r => <span className={cn('tabular font-semibold', roiTone(r.roi))}>{r.roi === null ? '—' : `${r.roi > 0 ? '+' : ''}${fmtNumber(r.roi)}%`}</span> },
                ]} />
              <p className="border-t border-line px-5 py-3 text-xs text-muted sm:px-6">{t(data?.settings?.conversion === 'paid' ? 'sales_rule_paid' : 'sales_rule')}</p>
              {!!data?.unattributedLeads && <p className="border-t border-line px-5 py-3 text-xs text-muted sm:px-6">{t('unattributed', { n: fmtNumber(data.unattributedLeads) })}</p>}
            </Card>

            <CostsCard canEdit={canEdit} onAdd={() => setCostOpen(true)} />
          </>
        )}
      </div>
      <CostModal open={costOpen} onClose={() => setCostOpen(false)} currency={cur} from={data?.from || ''} to={data?.to || ''} />
      <MetaModal open={metaOpen} onClose={() => setMetaOpen(false)} report={data} days={range} canEdit={canEdit} />
    </DashboardLayout>
  )
}
