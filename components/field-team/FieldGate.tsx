// Plan / setup gate for the field-team screens + shared helpers.
import React from 'react'
import { useQuery } from 'react-query'
import axios from 'axios'
import { LockClosedIcon, SparklesIcon, WrenchScrewdriverIcon } from '@heroicons/react/24/outline'
import { Button, Card, Skeleton } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { apiError } from '@/components/analytics/format'
import { useT } from '@/lib/i18n-local'
import common from '@/locales/dashboard/field-team/common'

export type FieldFeature = 'cards' | 'kiosk' | 'labels' | 'map' | 'challenges'
export interface Person { id: string; name: string; email: string | null; role: 'owner' | 'admin' | 'agent' | 'viewer'; avatar_url: string | null }
export interface FieldOverview {
  access: { features: Record<FieldFeature, boolean>; limits: Record<FieldFeature, number> }
  migrated: boolean
  usage: { geocodes: number; serials: number }
  people: Person[]
  me: string
  is_manager: boolean
}

export function useFieldOverview() {
  return useQuery<FieldOverview>('field-overview', () => axios.get('/api/field/overview').then(r => r.data), { staleTime: 30_000, retry: 1 })
}

/** Message for an API error: our own code first, then the app-wide mapping. */
export function useFieldErrorText() {
  const { t } = useT(common)
  return (e: unknown, fallback?: string) => {
    const code = (e as { response?: { data?: { code?: string } } })?.response?.data?.code
    const key = code ? (`err_${code}` as keyof typeof common.en) : null
    if (key && key in common.en) return t(key)
    return apiError(e, fallback || t('error_generic'))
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

/** Children only when the plan includes `feature` and the migrations ran; else an upgrade / not-ready screen. */
export function FieldGate({ feature, children }: { feature: FieldFeature; children: (o: FieldOverview) => React.ReactNode }) {
  const { t } = useT(common)
  const q = useFieldOverview()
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
  if (!o.access.features[feature]) {
    return <GateCard icon={LockClosedIcon} title={t('upgrade_title', { feature: t(`feature_${feature}`) })} desc={t('upgrade_desc')}
      action={<Button href="/dashboard/billing" icon={SparklesIcon} size="lg">{t('upgrade_cta')}</Button>} />
  }
  if (!o.migrated) return <GateCard icon={WrenchScrewdriverIcon} title={t('not_ready_title')} desc={t('not_ready_desc')} />
  return <>{children(o)}</>
}

/** "3 of 15 used" / "3 used · unlimited". */
export function usageText(t: (k: 'used_of' | 'used_unlimited', v: Record<string, string | number>) => string, used: number, limit: number, fmt: (n: number) => string) {
  return limit < 0 ? t('used_unlimited', { used: fmt(used) }) : t('used_of', { used: fmt(used), limit: fmt(limit) })
}

/** Small "uuid-ish" id for client-side operation ids. */
export const clientId = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID().replace(/-/g, '') : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`)
