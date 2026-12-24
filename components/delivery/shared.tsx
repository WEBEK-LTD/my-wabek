// Own delivery — gate (plan / setup / access), section tabs, status badge,
// money and error helpers, shared types.
import { symbolOrder } from '@/lib/symbol-order'
import React, { useEffect, useRef } from 'react'
import { useRouter } from 'next/router'
import { useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import {
  BanknotesIcon, Cog6ToothIcon, LockClosedIcon, MapIcon, NoSymbolIcon, SparklesIcon, UserGroupIcon, WrenchScrewdriverIcon,
} from '@heroicons/react/24/outline'
import { Badge, Button, Card, Skeleton, Tabs } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { apiError } from '@/components/analytics/format'
import { useT } from '@/lib/i18n-local'
import { sendErrorText } from '@/lib/send-error-text'
import common from '@/locales/dashboard/delivery/common'

export type JobStatus = 'unassigned' | 'assigned' | 'picked_up' | 'on_the_way' | 'delivered' | 'failed' | 'cancelled'
export const FAILURE_REASONS = ['no_answer', 'not_home', 'wrong_address', 'refused', 'rescheduled', 'no_cash', 'damaged', 'other'] as const

export interface Job {
  id: string; status: JobStatus; order_kind: 'commerce' | 'cod'; order_id: string; order_ref: string | null
  courier_id: string | null; route_date: string; sequence: number; carried?: boolean
  customer_name: string | null; customer_phone: string | null; address_text: string | null; city: string | null
  lat: number | null; lng: number | null; currency: string; cod_amount: number; cash_collected: number | null
  notes: string | null; failure_reason: string | null; failure_note: string | null
  otp_sent_at: string | null; otp_verified_at: string | null; otp_locked: boolean; has_photo: boolean; has_signature: boolean
  eta_at: string | null; settlement_id: string | null
  assigned_at: string | null; picked_up_at: string | null; on_the_way_at: string | null; delivered_at: string | null; failed_at: string | null
  created_at: string
  links: { navigate: string | null; call: string | null; whatsapp: string | null; track: string }
  events?: { id: string; type: string; from_status: string | null; to_status: string | null; actor_kind: string; details: Record<string, unknown>; created_at: string }[]
  photo_url?: string | null; signature_svg?: string | null
}

export interface Courier {
  id: string; name: string; phone: string; vehicle: string | null; zone_ids: string[]; language: string; is_active: boolean
  member_user_id: string | null; has_link: boolean; link_hint: string | null; link_created_at: string | null
  last_lat: number | null; last_lng: number | null; last_seen_at: string | null
}

export interface DeliverySettings {
  timezone: string; timezone_chosen: boolean; instance_id: string | null; require_photo: boolean; require_signature: boolean; require_otp: boolean
  notify_on_the_way: boolean; notify_failed: boolean; minutes_per_stop: number; avg_speed_kmh: number
  auto_assign_by_zone: boolean; sync_commerce_status: boolean; messages: Record<string, Record<string, string>>
}

export interface SettingsResponse {
  settings: DeliverySettings; defaults: Record<string, Record<string, string>>
  instances: { id: string; name?: string | null; phone_number?: string | null; status?: string | null }[]
  access: { delivery: boolean; maxCouriers: number }; can_manage: boolean
}

export const STATUS_TONE: Record<JobStatus, 'neutral' | 'brand' | 'success' | 'warning' | 'violet' | 'danger' | 'info'> = {
  unassigned: 'warning', assigned: 'info', picked_up: 'violet', on_the_way: 'brand', delivered: 'success', failed: 'danger', cancelled: 'neutral',
}

export function StatusBadge({ status, size = 'sm' }: { status: JobStatus; size?: 'sm' | 'md' }) {
  const { t } = useT(common)
  return <Badge size={size} tone={STATUS_TONE[status]} dot pulse={status === 'on_the_way'}>{t(`st_${status}`)}</Badge>
}

export const statusLabel = (t: (k: never) => string, s: JobStatus) => (t as (k: string) => string)(`st_${s}`)

/** Message for an API error: delivery codes first, then the app-wide mapping. */
export function useDeliveryError() {
  const { t, lang } = useT(common)
  return (e: unknown, fallback?: string) => {
    const { code, reason, missing } = (e as { response?: { data?: { code?: string; reason?: string; missing?: string[] } } })?.response?.data || {}
    if (code === 'proof_missing' && missing?.length) {
      return t('err_proof_needs', { list: missing.map(m => t(`proof_${m}` as 'proof_photo')).join(t('list_sep')) })
    }
    const key = code ? (`err_${code}` as keyof typeof common.en) : null
    if (key && key in common.en) return code === 'otp_send_failed' && reason ? `${t(key)} ${sendErrorText(reason, lang)}` : t(key)
    return apiError(e, fallback || t('error_generic'))
  }
}

export function useMoney() {
  const { locale } = useT(common)
  return (amount: number | null | undefined, currency?: string | null) => {
    const n = Number(amount || 0)
    try { return symbolOrder(new Intl.NumberFormat(locale, { style: 'currency', currency: currency || 'USD', maximumFractionDigits: 2 }).format(n)) } catch { return `${n} ${currency || ''}`.trim() }
  }
}

export function useDeliverySettings() {
  return useQuery<SettingsResponse, unknown>('delivery-settings', () => axios.get('/api/delivery/settings').then(r => r.data), { staleTime: 30_000, retry: false })
}

const statusOf = (e: unknown) => (e as { response?: { status?: number; data?: { code?: string } } })?.response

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

/** Nobody chose a time zone and the account has none either: the one of the office that opens deliveries first. */
function useTimezoneOfBrowser(s?: SettingsResponse) {
  const qc = useQueryClient()
  const asked = useRef(false)
  const missing = !!s?.can_manage && !s.settings.timezone_chosen && s.settings.timezone === 'UTC'
  useEffect(() => {
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone
    if (!missing || asked.current || !timezone || timezone === 'UTC') return
    asked.current = true
    axios.put('/api/delivery/settings', { timezone }).then(r => { qc.setQueryData('delivery-settings', r.data); qc.invalidateQueries('delivery-board') }).catch(() => undefined)
  }, [missing, qc])
}

/** Renders children only with the plan, the migration and section access. */
export function DeliveryGate({ children }: { children: (s: SettingsResponse) => React.ReactNode }) {
  const { t } = useT(common)
  const q = useDeliverySettings()
  useTimezoneOfBrowser(q.data)
  if (q.isLoading) {
    return (
      <div className="flex flex-col gap-6" aria-busy="true">
        <Skeleton className="h-10 w-64" />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{[0, 1, 2, 3].map(i => <Card key={i}><Skeleton lines={2} /></Card>)}</div>
        <Card><Skeleton lines={8} /></Card>
      </div>
    )
  }
  if (q.isError || !q.data) {
    const r = statusOf(q.error)
    if (r?.status === 403 && r.data?.code === 'plan_feature') {
      return <GateCard icon={LockClosedIcon} title={t('upgrade_title')} desc={t('upgrade_desc')} action={<Button href="/dashboard/billing" icon={SparklesIcon} size="lg">{t('upgrade_cta')}</Button>} />
    }
    if (r?.status === 403) return <GateCard icon={NoSymbolIcon} title={t('no_access_title')} desc={t('no_access_desc')} />
    if (r?.status === 503) return <GateCard icon={WrenchScrewdriverIcon} title={t('not_ready_title')} desc={t('not_ready_desc')} />
    return <Card><LoadError onRetry={() => q.refetch()} /></Card>
  }
  return <>{children(q.data)}</>
}

const TABS = [
  { id: 'board', href: '/dashboard/delivery', icon: MapIcon },
  { id: 'couriers', href: '/dashboard/delivery/couriers', icon: UserGroupIcon },
  { id: 'cash', href: '/dashboard/delivery/cash', icon: BanknotesIcon },
  { id: 'settings', href: '/dashboard/delivery/settings', icon: Cog6ToothIcon },
] as const

export function DeliveryTabs() {
  const { t } = useT(common)
  const router = useRouter()
  const active = [...TABS].reverse().find(x => router.pathname === x.href || router.pathname.startsWith(x.href + '/'))?.id || 'board'
  return (
    <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
      <Tabs idPrefix="delivery" variant="underline" value={active} aria-label={t('eyebrow')}
        tabs={TABS.map(x => ({ id: x.id, label: t(`tab_${x.id}`), href: x.href, icon: x.icon }))} />
    </div>
  )
}

/** YYYY-MM-DD in a time zone. */
export function todayIn(tz: string): string {
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()) } catch { return new Date().toISOString().slice(0, 10) }
}
export function shiftDay(key: string, n: number): string {
  const d = new Date(key + 'T12:00:00Z')
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
