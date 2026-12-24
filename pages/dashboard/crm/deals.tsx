import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/router'
import { useMutation, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  PlusIcon, Cog6ToothIcon, BriefcaseIcon, FunnelIcon, Squares2X2Icon, ListBulletIcon, ScaleIcon, BanknotesIcon, ChartPieIcon, XMarkIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import { Button, Card, EmptyState, PageHeader, ProgressBar, SearchInput, Select, Skeleton, Tabs, cn } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import UpgradeWall from '@/components/UpgradeWall'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/deals/deals'
import { countDeal, currencyTotals, positionBetween, type CurrencyTotal } from '@/lib/crm/logic'
import type { CrmDeal } from '@/lib/crm/types'
import { useCrmMeta, useDeals, usePipelines, crmKeys, httpStatus, errCode, type DealsData } from '@/components/crm/hooks'
import { KanbanBoard, type BoardMove } from '@/components/crm/KanbanBoard'
import { DealList, type DealListSort } from '@/components/crm/DealList'
import { Pagination } from '@/components/commerce/shared'
import { DealDrawer } from '@/components/crm/DealDrawer'
import { DealFormModal, type DealFormValues } from '@/components/crm/DealFormModal'
import { LostReasonModal } from '@/components/crm/LostReasonModal'
import { useCrmErrorText } from '@/components/crm/errors'
import { useMoney, todayISO, addDays } from '@/components/crm/format'
import { usePage } from '@/components/growth/shared'

type View = 'board' | 'list'
/** The list is loaded in pages; the board shows its first cards of all stages. */
const LIST_PAGE = 50
const BOARD_MAX = 500
type CreatedRange = 'any' | '7' | '30' | '90' | 'year'
type CloseRange = 'any' | 'overdue' | 'this_month' | 'next_month' | 'next_90'
type StatusFilter = 'open' | 'won' | 'lost' | 'all'

function monthBounds(offset: number): [string, string] {
  const now = new Date()
  const first = new Date(now.getFullYear(), now.getMonth() + offset, 1, 12)
  const last = new Date(now.getFullYear(), now.getMonth() + offset + 1, 0, 12)
  return [todayISO(first), todayISO(last)]
}

export default function DealsPage() {
  const { t, fmtNumber } = useT(messages)
  const router = useRouter()
  const qc = useQueryClient()
  const { can, me } = usePermissions()
  const myId = (me as { id?: string } | null | undefined)?.id || ''
  const canEdit = can('crm', 'edit')
  const { money, moneyCompact } = useMoney()
  const errText = useCrmErrorText()

  // ── URL state (pipeline, view, open deal) ──────────────────────────────────
  const q = router.query
  const view: View = q.view === 'list' ? 'list' : 'board'
  const openDealId = typeof q.deal === 'string' ? q.deal : null
  const setQuery = useCallback((patch: Record<string, string | null>) => {
    const next: Record<string, string> = {}
    for (const [k, v] of Object.entries({ ...router.query, ...patch })) if (typeof v === 'string' && v) next[k] = v
    router.replace({ pathname: router.pathname, query: next }, undefined, { shallow: true, scroll: false })
  }, [router])

  // ── Filters ────────────────────────────────────────────────────────────────
  const [search, setSearch] = useState('')
  const [debounced, setDebounced] = useState('')
  useEffect(() => { const h = window.setTimeout(() => setDebounced(search.trim()), 300); return () => window.clearTimeout(h) }, [search])
  const [owner, setOwner] = useState('')
  const [status, setStatus] = useState<StatusFilter>('open')
  const [created, setCreated] = useState<CreatedRange>('any')
  const [close, setClose] = useState<CloseRange>('any')
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [sort, setSort] = useState<DealListSort>({ key: 'updated_at', order: 'desc' })
  const activeFilters = [owner, status !== 'open' ? status : '', created !== 'any' ? created : '', close !== 'any' ? close : '', debounced].filter(Boolean).length

  const meta = useCrmMeta()
  const pipelinesQ = usePipelines()
  const pipelines = pipelinesQ.data || []
  const pipelineId = (typeof q.pipeline === 'string' && pipelines.some(p => p.id === q.pipeline) ? q.pipeline : null)
    || pipelines.find(p => p.is_default)?.id || pipelines[0]?.id || ''
  const pipeline = pipelines.find(p => p.id === pipelineId)
  const stages = pipeline?.stages || []

  const filterParams = useMemo(() => {
    const p: Record<string, string> = { pipeline_id: pipelineId, status, sums: '1' }
    if (debounced) p.q = debounced
    if (owner) p.owner_member_id = owner === 'me' ? myId : owner
    const today = todayISO()
    if (created === 'year') p.created_from = `${today.slice(0, 4)}-01-01`
    else if (created !== 'any') p.created_from = addDays(today, -Number(created))
    if (close === 'overdue') { p.close_to = addDays(today, -1) }
    else if (close === 'this_month') [p.close_from, p.close_to] = monthBounds(0)
    else if (close === 'next_month') [p.close_from, p.close_to] = monthBounds(1)
    else if (close === 'next_90') { p.close_from = today; p.close_to = addDays(today, 90) }
    return p
  }, [pipelineId, status, debounced, owner, myId, created, close])
  const [page, setPage] = usePage(JSON.stringify([filterParams, sort]))
  const params = useMemo<Record<string, string>>(() => (view === 'board' ? { ...filterParams, limit: String(BOARD_MAX) }
    : { ...filterParams, limit: String(LIST_PAGE), offset: String((page - 1) * LIST_PAGE), sort: sort.key, order: sort.order }), [filterParams, view, page, sort])

  const dealsQ = useDeals(params, !!pipelineId)
  const deals = useMemo(() => dealsQ.data?.deals || [], [dealsQ.data])
  const total = dealsQ.data?.total ?? 0
  const currency = pipeline?.currency || 'USD'
  const sums = dealsQ.data?.sums || []
  const totals = currencyTotals(sums, currency)
  // The last page became empty (deals closed or deleted): back to one that has deals.
  const lastPage = Math.max(1, Math.ceil(total / LIST_PAGE))
  useEffect(() => { if (view === 'list' && dealsQ.data && !dealsQ.isPreviousData && page > lastPage) setPage(lastPage) }, [view, dealsQ.data, dealsQ.isPreviousData, page, lastPage, setPage])

  // ── Mutations ──────────────────────────────────────────────────────────────
  const dealsKey = crmKeys.deals(params)
  /** The card moves at once, and so does its amount. */
  const patchCache = (id: string, patch: Partial<CrmDeal>) =>
    qc.setQueryData<DealsData>(dealsKey, old => {
      const was = old?.deals.find(d => d.id === id)
      if (!old || !was) return old as DealsData
      const now = { ...was, ...patch }
      return { ...old, deals: old.deals.map(d => (d.id === id ? now : d)), sums: old.sums && countDeal(countDeal(old.sums, was, stages, -1), now, stages) }
    })

  const move = useMutation((m: BoardMove) => axios.put(`/api/crm/deals/${m.dealId}`, { stage_id: m.toStageId, before_id: m.beforeId, after_id: m.afterId }), {
    onMutate: async m => {
      await qc.cancelQueries(dealsKey)
      const prev = qc.getQueryData(dealsKey)
      const pos = (id: string | null) => (id ? deals.find(d => d.id === id)?.position ?? null : null)
      patchCache(m.dealId, { stage_id: m.toStageId, position: positionBetween(pos(m.beforeId), pos(m.afterId)) })
      return { prev }
    },
    onError: (e: unknown, _m, ctx) => { if (ctx?.prev) qc.setQueryData(dealsKey, ctx.prev); toast.error(errText(e, t('move_failed'))) },
    onSettled: () => { qc.invalidateQueries(['crm', 'deals']); qc.invalidateQueries(['crm', 'deal']) },
  })

  const closeDeal = useMutation(({ id, status: s, reason }: { id: string; status: 'won' | 'lost'; reason?: string }) =>
    axios.put(`/api/crm/deals/${id}`, { status: s, ...(reason ? { lost_reason: reason } : {}) }), {
    onSuccess: (_r, v) => { toast.success(v.status === 'won' ? t('won_toast') : t('lost_toast')); setLosing(null); qc.invalidateQueries(['crm']) },
    onError: (e: unknown) => void toast.error(errText(e, t('save_failed'))),
  })
  const [losing, setLosing] = useState<CrmDeal | null>(null)

  const [creating, setCreating] = useState<{ stage_id?: string } | null>(null)
  const [createError, setCreateError] = useState<string | null>(null)
  const create = useMutation((v: DealFormValues) => axios.post('/api/crm/deals', v).then(r => r.data.deal as CrmDeal), {
    onSuccess: d => { setCreating(null); qc.invalidateQueries(['crm']); toast.success(t('created')); if (d.pipeline_id !== pipelineId) setQuery({ pipeline: d.pipeline_id }) },
    onError: (e: unknown) => setCreateError(errText(e, t('save_failed'))),
  })

  // ── Gates & states ─────────────────────────────────────────────────────────
  const gateErr = meta.error || pipelinesQ.error
  if (gateErr && errCode(gateErr) === 'crm_disabled') {
    return <DashboardLayout title={t('title')}><UpgradeWall feature="allow_crm" /></DashboardLayout>
  }
  const unavailable = gateErr && (httpStatus(gateErr) === 503 || errCode(gateErr) === 'unavailable')
  const loading = pipelinesQ.isLoading || (!!pipelineId && dealsQ.isLoading)
  const limits = meta.data?.limits
  const usage = meta.data?.usage
  const members = meta.data?.members || []
  const nothing = !loading && !dealsQ.isError && !!dealsQ.data && total === 0
  const noDealsAtAll = nothing && !!dealsQ.data?.no_deals
  const atLimit = !!limits && limits.maxOpenDeals >= 0 && !!usage && usage.openDeals >= limits.maxOpenDeals

  /** One amount per currency, the pipeline's own first. */
  const amounts = (of: (x: CurrencyTotal) => number) => {
    const [main = { currency, count: 0, value: 0, weighted: 0 }, ...others] = totals
    return (
      <>
        <bdi className="block truncate">{money(of(main), main.currency)}</bdi>
        {others.map(x => <bdi key={x.currency} className="me-2 inline-block text-xs font-semibold text-body sm:text-sm" title={money(of(x), x.currency)}>{moneyCompact(of(x), x.currency)}</bdi>)}
      </>
    )
  }

  const openCreate = (stage_id?: string) => { setCreateError(null); setCreating({ stage_id }) }

  const selectCls = 'h-9 text-[13px]'
  const filters = (
    <>
      <Select size="sm" aria-label={t('filter_owner')} value={owner} onChange={e => setOwner(e.target.value)} className={selectCls}>
        <option value="">{t('owner_all')}</option>
        <option value="me">{t('owner_me')}</option>
        <option value="none">{t('owner_none')}</option>
        {members.filter(m => m.id !== myId).map(m => <option key={m.id} value={m.id}>{m.name || m.email}</option>)}
      </Select>
      <Select size="sm" aria-label={t('filter_status')} value={status} disabled={close === 'overdue'} title={close === 'overdue' ? t('overdue_is_open') : undefined} onChange={e => setStatus(e.target.value as StatusFilter)} className={selectCls}
        options={[{ value: 'open', label: t('status_open') }, { value: 'won', label: t('status_won') }, { value: 'lost', label: t('status_lost') }, { value: 'all', label: t('status_all') }]} />
      <Select size="sm" aria-label={t('filter_close')} value={close} onChange={e => { const v = e.target.value as CloseRange; setClose(v); if (v === 'overdue') setStatus('open') }} className={selectCls}
        options={[
          { value: 'any', label: t('close_any') }, { value: 'overdue', label: t('close_overdue') }, { value: 'this_month', label: t('close_this_month') },
          { value: 'next_month', label: t('close_next_month') }, { value: 'next_90', label: t('close_next_90') },
        ]} />
      <Select size="sm" aria-label={t('filter_created')} value={created} onChange={e => setCreated(e.target.value as CreatedRange)} className={selectCls}
        options={[
          { value: 'any', label: t('created_any') }, { value: '7', label: t('created_7') }, { value: '30', label: t('created_30') },
          { value: '90', label: t('created_90') }, { value: 'year', label: t('created_year') },
        ]} />
      {activeFilters > 0 && (
        <Button size="sm" variant="ghost" icon={XMarkIcon} onClick={() => { setOwner(''); setStatus('open'); setCreated('any'); setClose('any'); setSearch('') }}>{t('clear_filters')}</Button>
      )}
    </>
  )

  return (
    <DashboardLayout title={t('title')}>
      <div className="flex flex-col gap-5">
        <PageHeader
          eyebrow={t('eyebrow')}
          title={t('title')}
          description={t('description')}
          actions={<>
            {canEdit && <Button variant="secondary" icon={Cog6ToothIcon} href="/dashboard/crm/pipelines">{t('manage_pipelines')}</Button>}
            {canEdit && <Button icon={PlusIcon} onClick={() => openCreate()} disabled={!pipeline}>{t('new_deal')}</Button>}
          </>}
        />

        {unavailable ? (
          <Card><LoadError title={t('err_unavailable_title')} description={t('err_unavailable')} onRetry={() => { meta.refetch(); pipelinesQ.refetch() }} /></Card>
        ) : pipelinesQ.isError ? (
          <Card><LoadError onRetry={() => pipelinesQ.refetch()} /></Card>
        ) : (
          <>
            {/* Toolbar */}
            <Card padding="none" className="overflow-visible">
              <div className="flex flex-col gap-3 p-3 sm:p-4">
                <div className="flex flex-wrap items-center gap-2">
                  {pipelines.length > 1 ? (
                    <div className="min-w-0 flex-1 sm:min-w-[200px] sm:flex-none">
                      <Select size="sm" aria-label={t('pipeline')} value={pipelineId} onChange={e => setQuery({ pipeline: e.target.value })}
                        className="h-9 font-semibold" options={pipelines.map(p => ({ value: p.id, label: p.name }))} />
                    </div>
                  ) : pipeline ? (
                    <span className="inline-flex h-9 items-center gap-2 rounded-field bg-surface-2 px-3 text-[13px] font-semibold text-ink">
                      <BriefcaseIcon className="h-4 w-4 text-muted" aria-hidden="true" />{pipeline.name}
                    </span>
                  ) : <Skeleton className="h-9 w-44" />}
                  <Button size="sm" variant="secondary" icon={FunnelIcon} className="px-2.5 sm:px-3.5 lg:hidden" aria-expanded={filtersOpen} aria-label={t('filters')} onClick={() => setFiltersOpen(o => !o)}>
                    <span className="hidden sm:inline">{t('filters')}</span>{activeFilters > 0 && <span className="tabular ms-0.5 rounded-full bg-brand-teal px-1.5 text-[11px] font-bold text-[#04282C]">{activeFilters}</span>}
                  </Button>
                  <div className="flex w-full items-center gap-2 sm:contents">
                    <SearchInput value={search} onChange={setSearch} placeholder={t('search_ph')} aria-label={t('search_ph')} size="sm" wrapperClassName="min-w-0 flex-1 sm:w-64 sm:flex-none" />
                    <Tabs variant="segmented" size="sm" idPrefix="crm-view" aria-label={t('view_label')} className="ms-auto" value={view}
                      onChange={v => setQuery({ view: v === 'list' ? 'list' : null })}
                      tabs={[{ id: 'board', label: t('view_board'), icon: Squares2X2Icon }, { id: 'list', label: t('view_list'), icon: ListBulletIcon }]} />
                                  </div>
                </div>
                <div className="hidden flex-wrap items-center gap-2 border-t border-line-soft pt-3 lg:flex [&>*]:w-auto">{filters}</div>
                {filtersOpen && <div className="grid grid-cols-2 gap-2 lg:hidden [&>*]:w-full">{filters}</div>}
              </div>
            </Card>

            {/* Summary */}
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Summary icon={BriefcaseIcon} label={t(status === 'open' ? 'sum_open' : 'sum_deals')} value={loading ? null : fmtNumber(total)} />
              <Summary icon={BanknotesIcon} label={t('sum_value')} value={loading ? null : amounts(x => x.value)} />
              <Summary icon={ScaleIcon} label={t('sum_weighted')} hint={t('sum_weighted_hint')} value={loading ? null : amounts(x => x.weighted)} />
              <Card padding="sm" className="flex flex-col justify-center gap-2">
                <p className="flex items-center gap-1.5 text-xs font-medium text-muted"><ChartPieIcon className="h-4 w-4" aria-hidden="true" />{t('sum_plan')}</p>
                {!limits || !usage ? <Skeleton className="h-5 w-24" /> : limits.maxOpenDeals < 0 ? (
                  <p className="tabular text-base font-bold text-ink sm:text-lg">{t('usage_unlimited', { n: fmtNumber(usage.openDeals) })}</p>
                ) : (
                  <>
                    <p className="tabular text-base font-bold text-ink sm:text-lg">{t('usage_deals', { n: fmtNumber(usage.openDeals), max: fmtNumber(limits.maxOpenDeals) })}</p>
                    <ProgressBar value={usage.openDeals} max={Math.max(limits.maxOpenDeals, 1)} size="xs" tone={atLimit ? 'danger' : 'gradient'} aria-label={t('sum_plan')} />
                  </>
                )}
              </Card>
            </div>

            {atLimit && canEdit && (
              <div role="status" className="flex flex-col gap-3 rounded-card border border-warning/30 bg-warning-bg/60 px-4 py-3 text-sm text-ink sm:flex-row sm:items-center">
                <span className="flex-1">{t('limit_banner', { n: fmtNumber(limits!.maxOpenDeals) })}</span>
                <Button size="sm" variant="dark" href="/dashboard/billing">{t('upgrade')}</Button>
              </div>
            )}

            {view === 'board' && total > deals.length && (
              <p className="text-xs text-muted">{t('truncated', { n: fmtNumber(deals.length) })}</p>
            )}

            {/* Board / list */}
            {dealsQ.isError ? (
              <Card><LoadError onRetry={() => dealsQ.refetch()} /></Card>
            ) : loading ? (
              <div className="flex gap-3 overflow-hidden">
                {[0, 1, 2, 3].map(i => (
                  <div key={i} className="flex w-[280px] shrink-0 flex-col gap-2 rounded-panel border border-line-soft bg-surface-2/70 p-3">
                    <Skeleton className="h-5 w-32" /><Skeleton className="h-4 w-20" />
                    {[0, 1, 2].slice(0, 3 - (i % 2)).map(j => <Skeleton key={j} className="h-[104px] w-full rounded-[14px]" />)}
                  </div>
                ))}
              </div>
            ) : noDealsAtAll && view === 'list' ? (
              <EmptyState variant="card" icon={BriefcaseIcon} title={t('empty_title')} description={t('empty_desc')}
                action={canEdit ? <Button icon={PlusIcon} onClick={() => openCreate()}>{t('empty_action')}</Button> : undefined} />
            ) : view === 'list' ? (
              nothing ? (
                <EmptyState variant="card" icon={FunnelIcon} title={t(activeFilters ? 'no_results' : 'no_open')} description={t(activeFilters ? 'no_results_desc' : 'no_open_desc')} />
              ) : (
                <Card padding="none" className="overflow-hidden"><DealList deals={deals} stages={stages} sort={sort} onSort={setSort} onOpen={id => setQuery({ deal: id })} />
                  <Pagination page={page} total={total} limit={LIST_PAGE} onChange={setPage} /></Card>
              )
            ) : (
              <>
                {noDealsAtAll && (
                  <div className={cn('flex flex-col items-start gap-3 rounded-card border border-dashed border-line-strong bg-surface px-4 py-4 sm:flex-row sm:items-center sm:px-5')}>
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-chip text-brand-ink"><BriefcaseIcon className="h-5 w-5" aria-hidden="true" /></span>
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-ink">{t('empty_title')}</p>
                      <p className="text-sm text-muted">{t('empty_desc')}</p>
                    </div>
                    {canEdit && <Button size="sm" icon={PlusIcon} onClick={() => openCreate()}>{t('empty_action')}</Button>}
                  </div>
                )}
                {nothing && !noDealsAtAll && (
                  <p role="status" className="text-sm text-muted">{activeFilters ? <>{t('no_results')} · {t('no_results_desc')}</> : <>{t('no_open')} · {t('no_open_desc')}</>}</p>
                )}
                <KanbanBoard
                  stages={stages} deals={deals} sums={sums} currency={currency} canEdit={canEdit}
                  onMove={m => move.mutate(m)}
                  onCloseDeal={(id, s) => { if (s === 'won') closeDeal.mutate({ id, status: 'won' }); else setLosing(deals.find(d => d.id === id) || null) }}
                  onOpen={id => setQuery({ deal: id })}
                  onAdd={stageId => openCreate(stageId)}
                />
              </>
            )}
          </>
        )}
      </div>

      <DealDrawer dealId={openDealId} onClose={() => setQuery({ deal: null })} pipelines={pipelines} members={members} canEdit={canEdit} />
      <DealFormModal open={!!creating} onClose={() => setCreating(null)} saving={create.isLoading} error={createError}
        pipelines={pipelines} members={members} onSubmit={v => create.mutate(v)}
        initial={{ pipeline_id: pipelineId, stage_id: creating?.stage_id, owner_member_id: myId || null }} />
      <LostReasonModal open={!!losing} onClose={() => setLosing(null)} saving={closeDeal.isLoading} dealTitle={losing?.title}
        onConfirm={reason => losing && closeDeal.mutate({ id: losing.id, status: 'lost', reason })} />
    </DashboardLayout>
  )
}

function Summary({ icon: Icon, label, value, hint }: { icon: React.ElementType; label: string; value: React.ReactNode; hint?: string }) {
  return (
    <Card padding="sm" className="flex flex-col justify-center gap-1">
      <p className="flex items-center gap-1.5 text-xs font-medium text-muted" title={hint}><Icon className="h-4 w-4" aria-hidden="true" />{label}</p>
      {value === null ? <Skeleton className="h-7 w-24" /> : <div className="tabular min-w-0 text-base font-bold text-ink sm:text-xl">{value}</div>}
    </Card>
  )
}
