// Shared pieces of the AI phone bot and AI videos screens.
import { symbolOrder } from '@/lib/symbol-order'
import React, { useState } from 'react'
import { useQuery } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { ClipboardDocumentIcon, LockClosedIcon, WrenchScrewdriverIcon } from '@heroicons/react/24/outline'
import { Button, Card, EmptyState, Input, ProgressBar, Skeleton } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { apiError } from '@/components/analytics/format'
import { useT } from '@/lib/i18n-local'
import common from '@/locales/dashboard/voice-video/common'
import type { VvAccess } from '@/lib/voice-video/plan'
import type { Rates } from '@/lib/voice-video/costs'

export interface CostLine { key: string; amount: number }
export interface Credential { provider: string; connected: boolean; status: 'ok' | 'error' | 'unverified'; meta: Record<string, string>; last_error: string | null; last_checked_at: string | null }
export interface VvOverview {
  access: VvAccess; migrated: boolean; can_manage: boolean
  settings?: { voice_enabled: boolean; voice_enabled_at: string | null; voice_minutes_cap: number | null; video_enabled: boolean; video_enabled_at: string | null; videos_cap: number | null; alert_pct: number; rates: Rates; default_rates: Rates }
  usage?: { minutes: { used: number; cap: number; cost: number }; videos: { used: number; cap: number; cost: number } }
  estimates?: {
    minutes: number; voice: { perMinute: number; total: number; lines: CostLine[] }; voice_full: { perMinute: number; total: number; lines: CostLine[] }
    video_count: number; video: Record<'render' | 'heygen' | 'did' | 'synthesia', { perVideo: number; total: number }>
  }
  credentials?: Credential[]
  service?: { configured: boolean }
  numbers?: number
  /** no_access: a member limited to other numbers cannot send from it. */
  instances?: { id: string; display_name?: string | null; phone_number?: string | null; instance_type?: string | null; status?: string | null; no_access?: boolean }[]
  services?: { id: string; name: string }[]
  members?: { id: string; name: string }[]
}

export const OVERVIEW_KEY = 'vv-overview'
export function useVvOverview() {
  return useQuery<VvOverview>(OVERVIEW_KEY, () => axios.get('/api/voice-video/overview').then(r => r.data), { staleTime: 20_000, retry: false })
}

export function errorCode(e: unknown): string | null {
  return (e as { response?: { data?: { code?: string } } })?.response?.data?.code || null
}

/** The form field an API error is about. */
export function errorField(e: unknown): string | null {
  return (e as { response?: { data?: { field?: string } } })?.response?.data?.field || null
}

/** Message for an API error: the caller's own codes first, then the shared ones, then the app-wide mapping. */
export function useVvErrorText(extra?: (code: string) => string | null) {
  const { t } = useT(common)
  return (e: unknown, fallback?: string) => {
    const code = errorCode(e)
    const own = code ? extra?.(code) : null
    if (own) return own
    const key = code ? (`err_${code}` as keyof typeof common.en) : null
    if (key && key in common.en) return t(key)
    return apiError(e, fallback)
  }
}

/** USD with 2 decimals (4 for tiny per-unit amounts). */
export function useUsd() {
  const { locale } = useT(common)
  return (n: number | null | undefined, small = false) => {
    const v = Number(n) || 0
    const digits = small && v > 0 && v < 0.1 ? 4 : 2
    try {
      return symbolOrder(new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD', minimumFractionDigits: digits, maximumFractionDigits: digits }).format(v))
    } catch {
      return `$${v.toFixed(digits)}`
    }
  }
}

/** Loading / error / plan lock / not migrated around a page body. */
export function VvGate({ feature, header, children }: { feature: 'voice' | 'video'; header?: React.ReactNode; children: (o: VvOverview) => React.ReactNode }) {
  const { t } = useT(common)
  const q = useVvOverview()
  const wrap = (node: React.ReactNode) => <div className="flex flex-col gap-6">{header}{node}</div>
  if (q.isLoading) {
    return wrap(
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{[0, 1, 2, 3].map(i => <Card key={i}><Skeleton lines={2} /></Card>)}</div>
        <Card><Skeleton lines={6} /></Card>
      </div>
    )
  }
  const lock = wrap(<EmptyState variant="card" icon={LockClosedIcon} title={t('locked_title')} description={t('locked_desc')} action={<Button size="sm" href="/dashboard/billing">{t('locked_action')}</Button>} />)
  if (q.isError) {
    const code = errorCode(q.error)
    if (code === 'plan_feature') return lock
    if (code === 'member_forbidden') return wrap(<EmptyState variant="card" icon={LockClosedIcon} title={t('no_access')} />)
    return wrap(<Card><LoadError onRetry={() => q.refetch()} /></Card>)
  }
  const o = q.data!
  if (!o.access[feature]) return lock
  if (!o.migrated) return wrap(<EmptyState variant="card" icon={WrenchScrewdriverIcon} title={t('not_ready_title')} description={t('not_ready_desc')} />)
  return <>{children(o)}</>
}

export function UsageMeter({ label, used, cap, cost }: { label: string; used: number; cap: number; cost: number }) {
  const { t, fmtNumber } = useT(common)
  const usd = useUsd()
  const pct = cap > 0 ? Math.min(100, Math.round((used / cap) * 100)) : 0
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-sm font-medium text-ink">{label}</span>
        <span className="tabular text-sm text-muted">{cap < 0 ? t('usage_unlimited', { used: fmtNumber(used) }) : t('usage_of', { used: fmtNumber(used), cap: fmtNumber(cap) })}</span>
      </div>
      {cap >= 0 && <ProgressBar value={cap === 0 ? 100 : pct} max={100} size="sm" tone={pct >= 100 || cap === 0 ? 'danger' : pct >= 80 ? 'warning' : 'gradient'} aria-label={label} valueText={`${pct}%`} />}
      <span className="text-xs text-muted">{t('usage_cost', { amount: usd(cost) })}</span>
    </div>
  )
}

export function CopyField({ label, value }: { label: string; value: string }) {
  const { t } = useT(common)
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      toast.error(t('save_failed'))
    }
  }
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs font-medium text-muted">{label}</span>
      <div className="flex gap-2">
        <Input readOnly value={value} aria-label={label} dir="ltr" size="sm" className="font-mono text-xs" wrapperClassName="min-w-0 flex-1" onFocus={e => e.currentTarget.select()} />
        <Button size="sm" variant="secondary" icon={ClipboardDocumentIcon} onClick={copy}>{copied ? t('copied') : t('copy')}</Button>
      </div>
    </div>
  )
}

export function SectionTitle({ children, desc }: { children: React.ReactNode; desc?: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <h3 className="text-sm font-semibold text-ink">{children}</h3>
      {desc && <p className="text-xs leading-relaxed text-muted">{desc}</p>}
    </div>
  )
}
