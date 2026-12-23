// CRM → Warranties & maintenance (#80).
import { useCallback, useMemo, useState } from 'react'
import { useRouter } from 'next/router'
import { useQuery } from 'react-query'
import axios from 'axios'
import {
  ClockIcon, ExclamationTriangleIcon, MagnifyingGlassIcon, PlusIcon, QrCodeIcon, ShieldCheckIcon, WrenchScrewdriverIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import { Button, Card, EmptyState, PageHeader, SearchInput, Skeleton, StatCard, Tabs } from '@/components/ui'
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
interface WarrantiesResponse { warranties: Warranty[]; counts: Record<Filter, number>; today: string }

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

  const ws = useQuery<WarrantiesResponse>('crm-warranties', () => axios.get('/api/crm/warranties').then(r => r.data), { retry: false })
  const ms = useQuery<{ plans: MaintenancePlan[]; today: string }>('crm-maintenance', () => axios.get('/api/crm/warranties/maintenance').then(r => r.data),
    { retry: false, enabled: ws.isSuccess })
  const today = ws.data?.today || todayIn()
  const invalidate = ['crm-warranties', 'crm-maintenance']
  const wEd = useWarrantyEditor({ today, invalidate })
  const mEd = useMaintenanceEditor({ today, warranties: ws.data?.warranties, invalidate })

  const all = ws.data?.warranties || []
  const counts = ws.data?.counts
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase()
    return all.filter(w => {
      if (filter === 'active' && w.state !== 'active' && w.state !== 'expiring') return false
      if ((filter === 'expiring' || filter === 'expired' || filter === 'void') && w.state !== filter) return false
      if (!q) return true
      const c = Array.isArray(w.contacts) ? w.contacts[0] : w.contacts
      return [w.product_name, w.serial_number, c?.name, c?.phone].some(v => String(v || '').toLowerCase().includes(q))
    })
  }, [all, filter, search])
  const plans = ms.data?.plans || []
  const dueSoon = plans.filter(p => p.state === 'due_soon' || p.state === 'overdue').length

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
              { id: 'maintenance', label: t('tab_maintenance'), icon: WrenchScrewdriverIcon, count: ms.data ? fmtNumber(plans.length) : undefined },
              { id: 'pages', label: t('tab_pages'), icon: QrCodeIcon },
            ]} />
        </PageHeader>

        {tab !== 'pages' && !ws.isError && (
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard label={t('stat_active')} value={fmtNumber(counts?.active ?? 0)} icon={ShieldCheckIcon} loading={ws.isLoading} />
            <StatCard label={t('stat_expiring')} value={fmtNumber(counts?.expiring ?? 0)} icon={ClockIcon} loading={ws.isLoading} subTone="warning" />
            <StatCard label={t('stat_expired')} value={fmtNumber(counts?.expired ?? 0)} icon={ExclamationTriangleIcon} loading={ws.isLoading} />
            <StatCard label={t('stat_due')} value={fmtNumber(dueSoon)} icon={WrenchScrewdriverIcon} loading={ws.isLoading || ms.isLoading} />
          </div>
        )}

        {tab === 'pages' ? (
          <QrPagesTab canEdit={canEdit} create={newPage} onCreateSeen={newPageSeen} />
        ) : ws.isError ? (
          <Card><CrmErrorState error={ws.error} onRetry={() => ws.refetch()} /></Card>
        ) : tab === 'warranties' ? (
          ws.isLoading ? (
            <Card><Skeleton lines={6} /></Card>
          ) : all.length === 0 ? (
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
            </Card>
          )
        ) : ms.isError ? (
          <Card><CrmErrorState error={ms.error} onRetry={() => ms.refetch()} /></Card>
        ) : ms.isLoading || ws.isLoading ? (
          <Card><Skeleton lines={6} /></Card>
        ) : plans.length === 0 ? (
          <EmptyState variant="card" icon={WrenchScrewdriverIcon} title={t('m_empty_title')} description={t('m_empty_desc')}
            action={canEdit ? <Button icon={PlusIcon} onClick={mEd.openNew}>{t('new_plan')}</Button> : undefined} />
        ) : (
          <Card padding="none">
            <ul className="divide-y divide-line-soft">
              {plans.map(p => <MaintenanceRow key={p.id} p={p} canEdit={canEdit} showContact onEdit={() => mEd.openEdit(p)} onDelete={() => mEd.openDelete(p)} onRemind={() => mEd.remind(p)} onDone={() => mEd.markDone(p)} doneLoading={mEd.doneId === p.id} />)}
            </ul>
          </Card>
        )}
        {ws.isSuccess && <OfficialTemplates area="support" />}
      </div>
      {wEd.ui}
      {mEd.ui}
    </DashboardLayout>
  )
}
