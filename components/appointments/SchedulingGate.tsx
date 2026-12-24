// Plan / setup gate for the CRM scheduling screens + shared helpers.
import React from 'react'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { CalendarDaysIcon, GlobeAltIcon, LockClosedIcon, SparklesIcon, WrenchScrewdriverIcon } from '@heroicons/react/24/outline'
import { Button, Card, Skeleton } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { apiError } from '@/components/analytics/format'
import { useT } from '@/lib/i18n-local'
import { sendErrorText } from '@/lib/send-error-text'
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
  const { t, lang } = useT(common)
  return (e: unknown, fallback?: string) => {
    const { code, reason } = (e as { response?: { data?: { code?: string; reason?: string | null } } })?.response?.data || {}
    if (code === 'send_failed' && reason) return t('not_sent', { reason: sendErrorText(reason, lang) })
    const key = code ? (`err_${code}` as keyof typeof common.en) : null
    if (key && key in common.en) return t(key)
    return apiError(e, fallback)
  }
}

/** What became of the message to the customer; null = none was due. */
export type Notified = { sent: boolean; error: string | null } | null | undefined

/** One sentence when the customer's message was not sent, null when all is well. */
export function useNotSentText() {
  const { t, lang } = useT(common)
  return (n: Notified) => (n && !n.sent ? t('not_sent', { reason: sendErrorText(n.error, lang) }) : null)
}

/** The fields the API refused (`invalid_fields` answers). */
export const apiFields = (e: unknown): string[] => {
  const f = (e as { response?: { data?: { fields?: unknown } } })?.response?.data?.fields
  return Array.isArray(f) ? f.map(String) : []
}

/** Zone of this browser, when it says more than "UTC". */
export function browserZone(): string | null {
  try { const z = Intl.DateTimeFormat().resolvedOptions().timeZone; return z && !/^(Etc\/)?(UTC|GMT|Universal|Zulu)$/i.test(z) ? z : null } catch { return null }
}

/** New accounts start in UTC: offers the zone of this device, in one click. `onUse` = the page saves it itself. */
export function TimeZoneHint({ timezone, onUse }: { timezone: string | undefined; onUse?: (zone: string) => void }) {
  const { t } = useT(common)
  const errText = useApiErrorText()
  const qc = useQueryClient()
  const zone = browserZone()
  const save = useMutation((tz: string) => axios.put('/api/appointments/settings', { timezone: tz }), {
    onSuccess: (_d, tz) => { qc.invalidateQueries(); toast.success(t('tz_saved', { zone: tz })) },
    onError: (e: unknown) => void toast.error(errText(e)),
  })
  if ((timezone || 'UTC') !== 'UTC' || !zone) return null
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-warning/30 bg-warning-bg px-4 py-3">
      <GlobeAltIcon className="h-5 w-5 shrink-0 text-warning" aria-hidden="true" />
      <p className="min-w-0 flex-1 basis-60 text-sm text-ink">{t('tz_hint', { zone })}</p>
      <Button type="button" size="sm" variant="secondary" loading={save.isLoading} onClick={() => (onUse ? onUse(zone) : save.mutate(zone))}>{t('tz_use', { zone })}</Button>
    </div>
  )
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
  if (!q.data) return <Card><LoadError onRetry={() => q.refetch()} /></Card>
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
