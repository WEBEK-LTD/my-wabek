// CRM → Warranties & maintenance (#80).
import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/router'
import { useInfiniteQuery } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ClockIcon, ExclamationTriangleIcon, MagnifyingGlassIcon, PlusIcon, QrCodeIcon, ShieldCheckIcon, WrenchScrewdriverIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import { Button, Card, EmptyState, PageHeader, SearchInput, Skeleton, StatCard, Tabs } from '@/components/ui'
import { apiError } from '@/components/analytics/format'
import { CrmErrorState } from '@/components/crm-support/StateViews'
import { MaintenanceRow, WarrantyRow, useMaintenanceEditor, useWarrantyEditor } from '@/components/crm-support/warranties/lists'
import QrPagesTab from '@/components/crm-support/warranties/QrPagesTab'
import type { MaintenancePlan, Warranty } from '@/components/crm-support/warranties/shared'
import { OfficialTemplates } from '@/components/whatsapp/OfficialTemplates'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/crm-support/warranties'
import common from '@/locales/dashboard/crm-support/common'
import { todayIn } from '@/lib/crm-support/warranty-dates'

type Tab = 'warranties' | 'maintenance' | 'pages'
type Filter = 'all' | 'active' | 'expiring' | 'expired' | 'void'
interface PageInfo { total: number; page: number; limit: number; today: string }
interface WarrantiesResponse extends PageInfo { warranties: Warranty[]; counts?: Record<Filter, number> }
interface MaintenanceResponse extends PageInfo { plans: MaintenancePlan[]; counts?: { all: number; due: number } }

const nextPage = (last: PageInfo) => (last.page * last.limit < last.total ? last.page + 1 : undefined)
/** Every row once: one that was added meanwhile moves the pages. */
const unique = <T extends { id: string }>(rows: T[]): T[] => Array.from(new Map(rows.map(r => [r.id, r])).values())
function useDebounced(v: string) {
  const [out, setOut] = useState(v)
  useEffect(() => { const id = setTimeout(() => setOut(v.trim()), 300); return () => clearTimeout(id) }, [v])
  return out
}

export default function WarrantiesPage() {
  const { t, fmtNumber } = useT(messages)
  const { t: tc } = useT(common)
  const router = useRouter()
  const canEdit = usePermissions().can('support', 'edit')
  const tab: Tab = router.query.tab === 'maintenance' || router.query.tab === 'pages' ? router.query.tab : 'warranties'
  const setTab = (id: string) => router.replace({ query: { ...router.query, tab: id } }, undefined, { shallow: true })
  const [filter, setFilter] = useState<Filter>('all')
  const [search, setSearch] = useState('')
  const [newPage, setNewPage] = useState(false)
  const newPageSeen = useCallback(() => setNewPage(false), [])

  const [due, setDue] = useState<'all' | 'due'>('all')
  const [mSearch, setMSearch] = useState('')
  const q = useDebounced(search)
  const mq = useDebounced(mSearch)

  const ws = useInfiniteQuery<WarrantiesResponse>(['crm-warranties', filter, q],
    ({ pageParam = 1 }) => axios.get('/api/crm/warranties', { params: { filter, q: q || undefined, page: pageParam } }).then(r => r.data as WarrantiesResponse),
    { keepPreviousData: true, retry: false, getNextPageParam: nextPage })
  const ms = useInfiniteQuery<MaintenanceResponse>(['crm-maintenance', due, mq],
    ({ pageParam = 1 }) => axios.get('/api/crm/warranties/maintenance', { params: { filter: due, q: mq || undefined, page: pageParam } }).then(r => r.data as MaintenanceResponse),
    { keepPreviousData: true, retry: false, enabled: ws.isSuccess, getNextPageParam: nextPage })
  const today = ws.data?.pages[0].today || todayIn()
  const invalidate = ['crm-warranties', 'crm-maintenance']
  const wEd = useWarrantyEditor({ today, invalidate })
  const mEd = useMaintenanceEditor({ today, invalidate })

  const counts = ws.data?.pages[0].counts
  const shown = unique((ws.data?.pages || []).flatMap(p => p.warranties))
  const mCounts = ms.data?.pages[0].counts
  const plans = unique((ms.data?.pages || []).flatMap(p => p.plans))
  const noWarranties = counts ? counts.all === 0 : !shown.length && filter === 'all' && !q
  const noPlans = mCounts ? mCounts.all === 0 : !plans.length && due === 'all' && !mq
  const failed = (list: typeof ws | typeof ms) => list.isError && !list.data
  const more = (list: typeof ws | typeof ms) => list.hasNextPage && (
    <div className="flex justify-center border-t border-line-soft px-4 py-3">
      <Button size="sm" variant="secondary" loading={list.isFetchingNextPage}
        onClick={() => { void list.fetchNextPage().then(r => { if (r.isError) toast.error(apiError(r.error, t('load_failed'))) }) }}>{t('load_more')}</Button>
    </div>
  )

  const action = !canEdit ? null
    : tab === 'warranties' ? <Button icon={PlusIcon} onClick={wEd.openNew}>{t('new_warranty')}</Button>
    : tab === 'maintenance' ? <Button icon={PlusIcon} onClick={mEd.openNew}>{t('new_plan')}</Button>
    : <Button icon={PlusIcon} onClick={() => setNewPage(true)}>{t('new_page')}</Button>

  return (
    <DashboardLayout title={t('page_title')}>
      <div className="flex flex-col gap-6">
        <PageHeader eyebrow={tc('eyebrow')} title={t('title')} description={t('description')} actions={action}>
          <Tabs idPrefix="warranties" value={tab} onChange={setTab} aria-label={t('title')}
            tabs={[
              { id: 'warranties', label: t('tab_warranties'), icon: ShieldCheckIcon, count: counts ? fmtNumber(counts.all) : undefined },
              { id: 'maintenance', label: t('tab_maintenance'), icon: WrenchScrewdriverIcon, count: mCounts ? fmtNumber(mCounts.all) : undefined },
              { id: 'pages', label: t('tab_pages'), icon: QrCodeIcon },
            ]} />
        </PageHeader>

        {tab !== 'pages' && !failed(ws) && (
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard label={t('stat_active')} value={fmtNumber(counts?.active ?? 0)} icon={ShieldCheckIcon} loading={ws.isLoading} />
            <StatCard label={t('stat_expiring')} value={fmtNumber(counts?.expiring ?? 0)} icon={ClockIcon} loading={ws.isLoading} subTone="warning" />
            <StatCard label={t('stat_expired')} value={fmtNumber(counts?.expired ?? 0)} icon={ExclamationTriangleIcon} loading={ws.isLoading} />
            <StatCard label={t('stat_due')} value={fmtNumber(mCounts?.due ?? 0)} icon={WrenchScrewdriverIcon} loading={ws.isLoading || ms.isLoading} />
          </div>
        )}

        {tab === 'pages' ? (
          <QrPagesTab canEdit={canEdit} create={newPage} onCreateSeen={newPageSeen} />
        ) : failed(ws) ? (
          <Card><CrmErrorState error={ws.error} onRetry={() => ws.refetch()} /></Card>
        ) : tab === 'warranties' ? (
          ws.isLoading ? (
            <Card><Skeleton lines={6} /></Card>
          ) : noWarranties ? (
            <EmptyState variant="card" icon={ShieldCheckIcon} title={t('empty_title')} description={t('empty_desc')}
              action={canEdit ? <>
                <Button icon={PlusIcon} onClick={wEd.openNew}>{t('new_warranty')}</Button>
                <Button variant="secondary" icon={QrCodeIcon} onClick={() => { setTab('pages'); setNewPage(true) }}>{t('new_page')}</Button>
              </> : undefined} />
          ) : (
            <Card padding="none">
              <div className="flex flex-col gap-3 px-5 py-4 sm:px-6 lg:flex-row lg:items-center lg:justify-between">
                <div className="-mx-1 overflow-x-auto px-1">
                  <Tabs variant="segmented" size="sm" value={filter} onChange={id => setFilter(id as Filter)} idPrefix="w-filter" aria-label={t('col_status')}
                    tabs={(['all', 'active', 'expiring', 'expired', 'void'] as Filter[]).filter(f => f !== 'void' || counts?.void)
                      .map(f => ({ id: f, label: t(`filter_${f}` as 'filter_all'), count: counts ? fmtNumber(counts[f]) : undefined }))} />
                </div>
                <SearchInput value={search} onChange={setSearch} placeholder={t('search_ph')} aria-label={t('search_aria')} size="sm" wrapperClassName="w-full lg:w-80" />
              </div>
              {shown.length === 0 ? (
                <EmptyState size="sm" icon={MagnifyingGlassIcon} title={t('no_results')} description={t('no_results_desc')} />
              ) : (
                <ul className="divide-y divide-line-soft border-t border-line-soft">
                  {shown.map(w => <WarrantyRow key={w.id} w={w} today={today} canEdit={canEdit} showContact onEdit={() => wEd.openEdit(w)} onDelete={() => wEd.openDelete(w)} onRemind={() => wEd.remind(w)} />)}
                </ul>
              )}
              {more(ws)}
            </Card>
          )
        ) : failed(ms) ? (
          <Card><CrmErrorState error={ms.error} onRetry={() => ms.refetch()} /></Card>
        ) : ms.isLoading || ws.isLoading ? (
          <Card><Skeleton lines={6} /></Card>
        ) : noPlans ? (
          <EmptyState variant="card" icon={WrenchScrewdriverIcon} title={t('m_empty_title')} description={t('m_empty_desc')}
            action={canEdit ? <Button icon={PlusIcon} onClick={mEd.openNew}>{t('new_plan')}</Button> : undefined} />
        ) : (
          <Card padding="none">
            <div className="flex flex-col gap-3 px-5 py-4 sm:px-6 lg:flex-row lg:items-center lg:justify-between">
              <Tabs variant="segmented" size="sm" value={due} onChange={id => setDue(id as 'all' | 'due')} idPrefix="m-filter" aria-label={t('col_status')}
                tabs={[{ id: 'all', label: t('filter_all'), count: mCounts ? fmtNumber(mCounts.all) : undefined }, { id: 'due', label: t('m_filter_due'), count: mCounts ? fmtNumber(mCounts.due) : undefined }]} />
              <SearchInput value={mSearch} onChange={setMSearch} placeholder={t('m_search_ph')} aria-label={t('m_search_ph')} size="sm" wrapperClassName="w-full lg:w-80" />
            </div>
            {plans.length === 0 && <EmptyState size="sm" icon={MagnifyingGlassIcon} title={t('no_results')} />}
            <ul className="divide-y divide-line-soft border-t border-line-soft">
              {plans.map(p => <MaintenanceRow key={p.id} p={p} canEdit={canEdit} showContact onEdit={() => mEd.openEdit(p)} onDelete={() => mEd.openDelete(p)} onRemind={() => mEd.remind(p)} onDone={() => mEd.markDone(p)} doneLoading={mEd.doneId === p.id} />)}
            </ul>
            {more(ms)}
          </Card>
        )}
        {ws.isSuccess && <OfficialTemplates area="support" />}
      </div>
      {wEd.ui}
      {mEd.ui}
    </DashboardLayout>
  )
}
