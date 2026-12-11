// Plan / setup gate for the CRM scheduling screens + shared helpers.
import React from 'react'
import { useQuery } from 'react-query'
import axios from 'axios'
import { CalendarDaysIcon, LockClosedIcon, SparklesIcon, WrenchScrewdriverIcon } from '@heroicons/react/24/outline'
import { Button, Card, Skeleton } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { apiError } from '@/components/analytics/format'
import { useT } from '@/lib/i18n-local'
import common from '@/locales/dashboard/appointments/common'

export interface SchedulingOverview {
  access: { appointments: boolean; deposits: boolean; queue: boolean; events: boolean; google: boolean; maxStaff: number; maxQueueLines: number; maxEventsMonth: number }
  migrated: boolean
  settings?: Record<string, any>
  booking_url?: string | null
  google_available?: boolean
  instances?: { id: string; display_name?: string | null; phone_number?: string | null; instance_type?: string | null; status?: string | null }[]
  setup?: { services: number; staff: number; has_number: boolean }
  stats?: { today: number; today_pending: number; today_high_risk: number; week: number; waitlist: number }
}

export function useSchedulingOverview() {
  return useQuery<SchedulingOverview>('appointments-overview', () => axios.get('/api/appointments/overview').then(r => r.data), { staleTime: 30_000, retry: 1 })
}

/** Message for an API error: our own code first, then the app-wide mapping. */
export function useApiErrorText() {
  const { t } = useT(common)
  return (e: unknown, fallback?: string) => {
    const code = (e as { response?: { data?: { code?: string } } })?.response?.data?.code
    const key = code ? (`err_${code}` as keyof typeof common.en) : null
    if (key && key in common.en) return t(key)
    return apiError(e, fallback)
  }
}

function GateCard({ icon: Icon, title, desc, action }: { icon: React.ElementType; title: string; desc: string; action?: React.ReactNode }) {
  return (
    <div className="flex min-h-[55vh] items-center justify-center py-8">
      <div className="relative mx-auto w-full max-w-lg overflow-hidden rounded-panel border border-line bg-surface p-8 text-center shadow-card sm:p-10">
        <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-brand-gradient opacity-[0.12]" />
        <span className="relative mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-2xl bg-brand-gradient text-[#04282C] shadow-glow">
          <Icon className="h-8 w-8" aria-hidden="true" />
        </span>
        <h2 className="relative mb-2 text-2xl font-bold text-ink">{title}</h2>
        <p className="relative mb-7 text-sm leading-relaxed text-muted">{desc}</p>
        {action && <div className="relative">{action}</div>}
      </div>
    </div>
  )
}

/**
 * Renders children only when the plan includes `feature` and migration 170 is
 * applied; otherwise an upgrade / not-ready screen. Loading and errors included.
 */
export function SchedulingGate({ feature, children }: { feature: 'appointments' | 'queue' | 'events'; children: (o: SchedulingOverview) => React.ReactNode }) {
  const { t } = useT(common)
  const q = useSchedulingOverview()
  if (q.isLoading) {
    return (
      <div className="flex flex-col gap-6" aria-busy="true">
        <Skeleton className="h-10 w-64" />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{[0, 1, 2, 3].map(i => <Card key={i}><Skeleton lines={2} /></Card>)}</div>
        <Card><Skeleton lines={8} /></Card>
      </div>
    )
  }
  if (q.isError || !q.data) return <Card><LoadError onRetry={() => q.refetch()} /></Card>
  const o = q.data
  if (!o.access[feature]) {
    return (
      <GateCard
        icon={LockClosedIcon}
        title={t('upgrade_title', { feature: t(`feature_${feature}` as 'feature_appointments') })}
        desc={t('upgrade_desc')}
        action={<Button href="/dashboard/billing" icon={SparklesIcon} size="lg">{t('upgrade_cta')}</Button>}
      />
    )
  }
  if (!o.migrated) return <GateCard icon={WrenchScrewdriverIcon} title={t('not_ready_title')} desc={t('not_ready_desc')} />
  return <>{children(o)}</>
}

export const STATUS_TONE: Record<string, 'neutral' | 'brand' | 'success' | 'warning' | 'violet' | 'danger' | 'info'> = {
  pending_payment: 'warning', pending: 'warning', confirmed: 'success', completed: 'brand', cancelled: 'neutral', no_show: 'danger',
}
export const RISK_TONE: Record<string, 'success' | 'warning' | 'danger'> = { low: 'success', medium: 'warning', high: 'danger' }

export { CalendarDaysIcon }
