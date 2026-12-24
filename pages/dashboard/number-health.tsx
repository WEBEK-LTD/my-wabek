import { useState } from 'react'
import { useQuery } from 'react-query'
import axios from 'axios'
import { BellAlertIcon, ExclamationTriangleIcon, FireIcon, InformationCircleIcon, PlusIcon, SignalIcon } from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import { Button, Card, EmptyState, PageHeader, Skeleton, StatCard, TabPanel, Tabs } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { HealthCard, type NumberHealth } from '@/components/number-health/HealthCard'
import { WarmupPanel, type WarmupRow } from '@/components/number-health/Warmup'
import { AlertList, AlertSettingsModal, type AlertRow } from '@/components/number-health/Alerts'
import { NotMigrated, PlanLock, type NhAccess } from '@/components/number-health/shared'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/number-health/health'
import common from '@/locales/dashboard/number-health/common'

interface Overview { access: NhAccess; numbers: Array<NumberHealth & { warmup: WarmupRow | null }>; alerts: AlertRow[]; locked?: boolean; not_migrated?: boolean; timezone?: string }

export default function NumberHealthPage() {
  const { t, fmtNumber } = useT(messages)
  const { t: tc } = useT(common)
  const canEdit = usePermissions().can('send_quality', 'edit')
  const [tab, setTab] = useState('numbers')
  const [settingsOpen, setSettingsOpen] = useState(false)
  const { data, isLoading, isError, refetch } = useQuery<Overview>('number-health', () => axios.get('/api/number-health').then(r => r.data), { refetchInterval: 120_000 })

  const numbers = data?.numbers || []
  const healthy = numbers.filter(n => n.severity === 'ok').length
  const attention = numbers.filter(n => n.severity === 'warning' || n.severity === 'critical').length
  const weekAgo = Date.now() - 7 * 86400_000
  const alerts7 = (data?.alerts || []).filter(a => Date.parse(a.created_at) > weekAgo)
  const unread = (data?.alerts || []).filter(a => !a.read_at).length
  const warming = numbers.filter(n => n.warmup?.status === 'active').length
  const warmupAllowed = data?.access.features.allow_warmup !== false

  return (
    <DashboardLayout title={t('title')}>
      <div className="flex flex-col gap-6">
        <PageHeader eyebrow={tc('eyebrow')} title={t('title')} description={t('description')}
          actions={data && !data.locked ? <Button variant="secondary" icon={BellAlertIcon} onClick={() => setSettingsOpen(true)}>{t('alert_settings')}</Button> : undefined} />

        {!canEdit && data && !data.locked && <p className="rounded-xl bg-surface-2 px-4 py-2.5 text-sm text-muted">{tc('view_only')}</p>}

        {isError ? (
          <Card><LoadError onRetry={() => refetch()} /></Card>
        ) : isLoading || !data ? (
          <>
            <div className="grid grid-cols-2 gap-3 sm:gap-3.5 lg:grid-cols-4">{[0, 1, 2, 3].map(i => <StatCard key={i} label="" value="" loading />)}</div>
            <div className="grid gap-4 lg:grid-cols-2">{[0, 1].map(i => <Card key={i}><Skeleton lines={6} /></Card>)}</div>
          </>
        ) : data.locked ? (
          <PlanLock feature="allow_number_health" />
        ) : (
          <>
            {data.not_migrated && <NotMigrated />}
            <div className="grid grid-cols-2 gap-3 sm:gap-3.5 lg:grid-cols-4">
              <StatCard label={t('stat_numbers')} value={fmtNumber(numbers.length)} sub={t('stat_numbers_sub', { n: fmtNumber(healthy) })} subTone="success" icon={SignalIcon} />
              <StatCard label={t('stat_attention')} value={fmtNumber(attention)} sub={t('stat_attention_sub')} subTone={attention ? 'warning' : 'muted'} icon={ExclamationTriangleIcon} />
              <StatCard label={t('stat_alerts')} value={fmtNumber(alerts7.length)} sub={t('stat_alerts_sub', { n: fmtNumber(unread) })} subTone={unread ? 'brand' : 'muted'} icon={BellAlertIcon} />
              <StatCard label={t('stat_warmup')} value={fmtNumber(warming)} sub={t('stat_warmup_sub')} icon={FireIcon} />
            </div>

            {numbers.length === 0 ? (
              <EmptyState variant="card" icon={SignalIcon} title={t('empty_title')} description={t('empty_desc')}
                action={<Button icon={PlusIcon} href="/dashboard/instances">{t('empty_cta')}</Button>} />
            ) : (
              <>
                <Tabs idPrefix="nh" value={tab} onChange={setTab} tabs={[
                  { id: 'numbers', label: t('tab_numbers'), count: numbers.length },
                  { id: 'warmup', label: t('tab_warmup'), count: warming || undefined, locked: !warmupAllowed },
                  { id: 'alerts', label: t('tab_alerts'), count: unread || undefined },
                ]} />
                <TabPanel idPrefix="nh" id="numbers" active={tab}>
                  <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_300px]">
                    <div className="grid gap-4 lg:grid-cols-2">
                      {numbers.map(n => <HealthCard key={n.id} n={n} onChanged={() => refetch()} />)}
                    </div>
                    <Card variant="muted" className="h-fit">
                      <h2 className="flex items-center gap-2 font-semibold text-ink"><InformationCircleIcon className="h-5 w-5 text-brand-ink" aria-hidden="true" />{t('exp_title')}</h2>
                      <ul className="mt-3 flex flex-col gap-3 text-sm text-body">
                        <li>{t('exp_quality')}</li>
                        <li>{t('exp_limit')}</li>
                        <li className="text-muted">{t('exp_tip')}</li>
                      </ul>
                    </Card>
                  </div>
                </TabPanel>
                <TabPanel idPrefix="nh" id="warmup" active={tab}>
                  {warmupAllowed ? <WarmupPanel numbers={numbers} timezone={data.timezone} canEdit={canEdit} onChanged={() => refetch()} /> : <PlanLock feature="allow_warmup" />}
                </TabPanel>
                <TabPanel idPrefix="nh" id="alerts" active={tab}>
                  <AlertList alerts={data.alerts} onChanged={() => refetch()} />
                </TabPanel>
              </>
            )}
          </>
        )}
      </div>
      {settingsOpen && <AlertSettingsModal open onClose={() => setSettingsOpen(false)} canEdit={canEdit} />}
    </DashboardLayout>
  )
}
