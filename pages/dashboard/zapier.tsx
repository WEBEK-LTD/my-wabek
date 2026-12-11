import { useEffect } from 'react'
import { useRouter } from 'next/router'
import axios from 'axios'
import toast from 'react-hot-toast'
import { useQuery } from 'react-query'
import { InformationCircleIcon } from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import { PageHeader, Skeleton } from '@/components/ui'
import UpgradeWall from '@/components/UpgradeWall'
import { LoadError } from '@/components/analytics/LoadError'
import { isPlanError } from '@/components/growth/shared'
import { ZapierPanel, LockedNote } from '@/components/zapier/ZapierPanel'
import { SheetsPanel } from '@/components/zapier/SheetsPanel'
import { apiCode, errKey, type Overview } from '@/components/zapier/shared'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/channels/zapier'

const RETURN_TOASTS: Record<string, 'sheets_connected' | 'sheets_denied' | 'sheets_state' | 'err_plan' | 'err_generic'> = {
  connected: 'sheets_connected', denied: 'sheets_denied', state: 'sheets_state', plan: 'err_plan', failed: 'err_generic',
}

export default function ZapierPage() {
  const { t } = useT(messages)
  const router = useRouter()
  const canEdit = usePermissions().can('integrations', 'edit')
  const { data, isLoading, error, refetch } = useQuery<Overview>('zapier-overview', () => axios.get('/api/zapier/overview').then(r => r.data), { retry: false })

  // Back from Google sign-in: ?sheets=connected|denied|state|plan|failed
  useEffect(() => {
    const v = router.query.sheets
    if (typeof v !== 'string' || !RETURN_TOASTS[v]) return
    if (v === 'connected') toast.success(t(RETURN_TOASTS[v])); else toast.error(t(RETURN_TOASTS[v]))
    router.replace('/dashboard/zapier', undefined, { shallow: true })
  }, [router.query.sheets]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <DashboardLayout title={t('page_title')}>
      <div className="flex flex-col gap-6">
        <PageHeader eyebrow={t('eyebrow')} title={t('title')} description={t('description')} />
        {error ? (
          isPlanError(error) ? <UpgradeWall feature="allow_zapier_make" requiredPlan="Pro" /> : <LoadError onRetry={() => refetch()} description={t(errKey(apiCode(error).code))} />
        ) : isLoading || !data ? (
          <div className="flex flex-col gap-6" aria-busy="true">
            <Skeleton className="h-44 rounded-panel" />
            <Skeleton className="h-64 rounded-panel" />
          </div>
        ) : (
          <>
            {!canEdit && (
              <div className="flex items-start gap-2.5 rounded-card border border-line bg-surface-2 px-4 py-3 text-sm text-body">
                <InformationCircleIcon className="mt-0.5 h-5 w-5 shrink-0 text-brand-ink" aria-hidden="true" />
                <p>{t('view_only')}</p>
              </div>
            )}
            {data.plan.zapier ? <ZapierPanel data={data} canEdit={canEdit} /> : <LockedNote text={t('upgrade_zapier')} />}
            {data.plan.sheets ? <SheetsPanel canEdit={canEdit} /> : <LockedNote text={t('upgrade_sheets')} />}
          </>
        )}
      </div>
    </DashboardLayout>
  )
}
