// CRM › Customer insights (roadmap #90 churn + forecast, #91 RFM + CLV,
// #92 product match from photos, #95 no-show risk view).
import React, { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/router'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ArrowPathIcon, CalendarDaysIcon, ChartBarIcon, ChartPieIcon, Cog6ToothIcon, ExclamationTriangleIcon, LockClosedIcon, PhotoIcon,
  PresentationChartLineIcon, SparklesIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { Button, Card, EmptyState, PageHeader, Skeleton, Tabs } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { Notice } from '@/components/settings/Shared'
import { OverviewTab, type Features } from '@/components/insights/OverviewTab'
import { CustomersTab } from '@/components/insights/CustomersTab'
import { SegmentsTab } from '@/components/insights/SegmentsTab'
import { PhotosTab } from '@/components/insights/PhotosTab'
import { NoShowTab, type NoShowRow } from '@/components/insights/NoShowTab'
import { SettingsModal } from '@/components/insights/SettingsModal'
import { insErrorText, useAreaAccess, useInsT } from '@/components/insights/shared'
import { errorBody } from '@/components/campaigns/shared'
import type { InsightRun } from '@/lib/insights/compute'
import type { InsightSettings } from '@/lib/insights/settings'

interface Overview {
  run: InsightRun | null
  settings: InsightSettings
  features: Features
  photo_usage: { used: number; limit: number }
  no_show: NoShowRow[]
  can_edit: boolean
}

type TabId = 'overview' | 'at_risk' | 'segments' | 'value' | 'photos' | 'no_show'

export default function InsightsPage() {
  const { t, fmtRelative } = useInsT()
  const router = useRouter()
  const qc = useQueryClient()
  const access = useAreaAccess('insights')
  const [tab, setTab] = useState<TabId>('overview')
  const [settingsOpen, setSettingsOpen] = useState(false)

  const q = useQuery<Overview>('insights-overview', () => axios.get('/api/crm/insights/overview').then(r => r.data), { retry: false })
  const recompute = useMutation(() => axios.post('/api/crm/insights/recompute').then(r => r.data), {
    onSuccess: () => { toast.success(t('refreshed')); qc.invalidateQueries('insights-overview'); qc.invalidateQueries('insights-customers') },
    onError: (e: unknown) => { toast.error(insErrorText(e, t)) },
  })

  const data = q.data
  const features: Features = data?.features || { churn: false, rfm: false, photo: false }
  const canEdit = data?.can_edit ?? access.canEdit
  const tabs: Array<{ id: TabId; label: string; icon: React.ElementType; on: boolean }> = [
    { id: 'overview', label: t('tab_overview'), icon: PresentationChartLineIcon, on: features.churn || features.rfm },
    { id: 'at_risk', label: t('tab_at_risk'), icon: ExclamationTriangleIcon, on: features.churn },
    { id: 'segments', label: t('tab_segments'), icon: ChartPieIcon, on: features.rfm },
    { id: 'value', label: t('tab_value'), icon: ChartBarIcon, on: features.rfm },
    { id: 'photos', label: t('tab_photos'), icon: PhotoIcon, on: features.photo },
    { id: 'no_show', label: t('tab_no_show'), icon: CalendarDaysIcon, on: true },
  ]
  const visible = tabs.filter(x => x.on)

  // ?tab= deep link; fall back to the first tab the plan allows.
  useEffect(() => {
    const want = router.query.tab
    if (typeof want === 'string' && visible.some(v => v.id === want)) setTab(want as TabId)
    else if (data && !visible.some(v => v.id === tab)) setTab(visible[0]?.id || 'no_show')
  }, [router.query.tab, data]) // eslint-disable-line react-hooks/exhaustive-deps
  const changeTab = (id: string) => { setTab(id as TabId); router.replace({ pathname: router.pathname, query: { tab: id } }, undefined, { shallow: true }) }

  const forbiddenPlan = q.isError && (errorBody(q.error) as { code?: string } | undefined)?.code === 'plan_feature'
  const run = data?.run || null
  const needsRun = (features.churn || features.rfm) && !run
  const runTabs: TabId[] = ['overview', 'at_risk', 'segments', 'value']

  return (
    <DashboardLayout>
      <div className="space-y-6">
        <PageHeader eyebrow={t('eyebrow')} title={t('title')} description={t('desc')}
          actions={data && !forbiddenPlan ? (
            <div className="flex flex-wrap items-center gap-2">
              {run && <span className="text-xs text-muted">{t('computed_at', { when: fmtRelative(run.created_at) })}</span>}
              {(features.churn || features.rfm) && (
                <Button variant="secondary" icon={ArrowPathIcon} loading={recompute.isLoading} onClick={() => recompute.mutate()}>
                  {recompute.isLoading ? t('refreshing') : t('refresh')}
                </Button>
              )}
              {canEdit && <Button variant="ghost" icon={Cog6ToothIcon} onClick={() => setSettingsOpen(true)}>{t('settings')}</Button>}
            </div>
          ) : undefined} />

        {!canEdit && data && <Notice tone="info" icon={LockClosedIcon}>{t('view_only')}</Notice>}

        {q.isLoading ? (
          <div className="space-y-4" aria-busy="true" aria-label={t('refreshing')}>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">{[0, 1, 2, 3].map(i => <Card key={i} padding="sm"><Skeleton className="h-3 w-1/2" /><Skeleton className="mt-3 h-7 w-2/3" /><Skeleton className="mt-2 h-3 w-1/3" /></Card>)}</div>
            <Card><Skeleton className="h-5 w-1/3" /><Skeleton className="mt-4 h-44 w-full" /></Card>
          </div>
        ) : forbiddenPlan ? (
          <EmptyState variant="card" icon={LockClosedIcon} title={t('locked_title')} description={t('locked_desc')}
            action={<Link href="/dashboard/billing"><Button>{t('upgrade')}</Button></Link>} />
        ) : q.isError ? (
          <Card><LoadError title={t('load_failed')} description={insErrorText(q.error, t)} onRetry={() => q.refetch()} /></Card>
        ) : data && (
          <>
            {visible.length > 1 && <Tabs tabs={visible.map(v => ({ id: v.id, label: v.label, icon: v.icon }))} value={tab} onChange={changeTab} aria-label={t('title')} idPrefix="insights" />}
            <div role="tabpanel" id={`insights-panel-${tab}`} aria-labelledby={`insights-tab-${tab}`}>
              {runTabs.includes(tab) && needsRun ? (
                <EmptyState variant="card" icon={SparklesIcon} title={t('empty_title')} description={t('empty_desc')}
                  action={<Button icon={ArrowPathIcon} loading={recompute.isLoading} onClick={() => recompute.mutate()}>{t('compute_now')}</Button>} />
              ) : runTabs.includes(tab) && run && run.customers === 0 && tab !== 'overview' ? (
                <EmptyState variant="card" icon={SparklesIcon} title={t('no_customers_title')} description={t('no_customers_desc')} />
              ) : tab === 'overview' && run ? (
                <div className="space-y-4">
                  {run.customers === 0 && <Notice tone="info" icon={SparklesIcon} title={t('no_customers_title')}>{t('no_customers_desc')}</Notice>}
                  <OverviewTab run={run} features={features} onTab={changeTab} />
                </div>
              ) : tab === 'at_risk' && run ? (
                <section className="space-y-3">
                  <div><h2 className="text-base font-semibold text-ink">{t('at_risk_title')}</h2><p className="text-sm text-muted">{t('at_risk_desc')}</p></div>
                  <CustomersTab mode="at_risk" currency={run.currency} canEdit={canEdit} churn={features.churn} />
                </section>
              ) : tab === 'segments' && run ? (
                <SegmentsTab run={run} canEdit={canEdit} churn={features.churn} />
              ) : tab === 'value' && run ? (
                <section className="space-y-3">
                  <div><h2 className="text-base font-semibold text-ink">{t('value_title')}</h2><p className="text-sm text-muted">{t('value_desc')}</p></div>
                  <CustomersTab mode="value" currency={run.currency} canEdit={canEdit} churn={features.churn} />
                </section>
              ) : tab === 'photos' ? (
                <PhotosTab mode={data.settings.photo_mode} usage={data.photo_usage} canEdit={canEdit} minScore={data.settings.photo_min_score} onSettings={() => setSettingsOpen(true)} />
              ) : tab === 'no_show' ? (
                <NoShowTab rows={data.no_show || []} />
              ) : null}
            </div>
          </>
        )}
      </div>
      {data && <SettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} value={data.settings} features={{ churn: features.churn, photo: features.photo }} />}
    </DashboardLayout>
  )
}
