// CRM → Journeys → builder (#114).
import { useMemo } from 'react'
import { useRouter } from 'next/router'
import { useQuery } from 'react-query'
import axios from 'axios'
import { ReactFlowProvider } from '@xyflow/react'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import { Card, Skeleton } from '@/components/ui'
import { GateFor } from '@/components/journeys/Gate'
import { JourneyBuilder, type JourneyResponse } from '@/components/journeys/builder/JourneyBuilder'
import { EMPTY_OPTIONS, type Options } from '@/components/journeys/builder/Inspector'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/journeys/builder'

export default function JourneyBuilderPage() {
  const { t } = useT(messages)
  const router = useRouter()
  const id = typeof router.query.id === 'string' ? router.query.id : ''
  const canEdit = usePermissions().can('journeys', 'edit')
  const q = useQuery<JourneyResponse>(['journey', id], () => axios.get(`/api/journeys/${id}`).then(r => r.data), { enabled: !!id, retry: false, refetchOnWindowFocus: false })
  const opts = useQuery<Options>('journey-options', () => axios.get('/api/journeys/options').then(r => r.data), { retry: false, staleTime: 60_000 })
  const adapters = q.data?.adapters
  const options = useMemo<Options>(() => ({ ...EMPTY_OPTIONS, ...(opts.data || {}), adapters: adapters || [] }), [opts.data, adapters])
  return (
    <DashboardLayout title={q.data?.journey.name || t('page_title')} hideSubnav ownPlanGate>
      {q.isLoading || !id ? (
        <div className="flex flex-col gap-3" aria-busy="true"><Skeleton className="h-14 w-full" /><Card><Skeleton className="h-[60vh] w-full" /></Card></div>
      ) : q.isError || !q.data ? <GateFor error={q.error} feature="journeys" onRetry={() => q.refetch()} /> : (
        <ReactFlowProvider>
          <JourneyBuilder key={q.data.journey.id}
            data={q.data} options={options} canEdit={canEdit} />
        </ReactFlowProvider>
      )}
    </DashboardLayout>
  )
}
