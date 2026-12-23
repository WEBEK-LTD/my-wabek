import React, { useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import { LockClosedIcon, SparklesIcon, WrenchScrewdriverIcon } from '@heroicons/react/24/outline'
import { Button, Card, ProgressBar, Tabs, cn } from '@/components/ui'
import { apiError } from '@/components/analytics/format'
import { useT } from '@/lib/i18n-local'
import common from '@/locales/dashboard/crm-quick-wins/common'
import type { Money } from '@/lib/crm-qw/logic'

export type RangeId = '7' | '30' | '90'

/** YYYY-MM-DD bounds for the last `days` days (today included). */
export function rangeDates(days: RangeId): { from: string; to: string } {
  const to = new Date()
  const from = new Date(to.getTime() - (Number(days) - 1) * 86400000)
  return { from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10) }
}

export function RangeTabs({ value, onChange }: { value: RangeId; onChange: (v: RangeId) => void }) {
  const { t } = useT(common)
  return (
    <Tabs variant="segmented" size="sm" value={value} onChange={v => onChange(v as RangeId)} aria-label={t('range_aria')}
      tabs={[{ id: '7', label: t('range_7') }, { id: '30', label: t('range_30') }, { id: '90', label: t('range_90') }]} />
  )
}

/** Monthly plan usage line (limit -1 = unlimited). */
export function PlanUsage({ used, limit, className }: { used: number; limit: number; className?: string }) {
  const { t, fmtNumber } = useT(common)
  if (limit < 0) return <p className={cn('text-xs text-muted', className)}>{t('plan_usage_unlimited', { used: fmtNumber(used) })}</p>
  return (
    <div className={cn('flex min-w-[min(200px,100%)] flex-col gap-1.5', className)}>
      <ProgressBar size="xs" value={used} max={Math.max(1, limit)} tone={used >= limit ? 'danger' : 'gradient'} aria-label={t('plan_usage', { used: fmtNumber(used), limit: fmtNumber(limit) })} />
      <p className="text-xs text-muted">{t('plan_usage', { used: fmtNumber(used), limit: fmtNumber(limit) })}</p>
    </div>
  )
}

/** Inline "not in your plan" card for a section of a page. */
export function LockedCard({ title, description }: { title?: string; description?: string }) {
  const { t } = useT(common)
  return (
    <Card className="relative overflow-hidden text-center">
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-20 bg-brand-gradient opacity-[0.1]" />
      <span className="relative mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-gradient text-[#04282C] shadow-glow">
        <LockClosedIcon className="h-6 w-6" aria-hidden="true" />
      </span>
      <h2 className="relative text-lg font-semibold text-ink">{title || t('plan_locked_title')}</h2>
      <p className="relative mx-auto mt-1 max-w-md text-sm text-muted">{description || t('plan_locked_desc')}</p>
      <Button href="/dashboard/billing" icon={SparklesIcon} className="relative mt-4">{t('upgrade')}</Button>
    </Card>
  )
}

/** Shown when the server answers `not_migrated` (tables not created yet). */
export function NotReadyCard() {
  const { t } = useT(common)
  return (
    <Card className="flex flex-col items-center gap-2 py-12 text-center">
      <span className="mb-1 flex h-11 w-11 items-center justify-center rounded-2xl bg-warning-bg text-warning"><WrenchScrewdriverIcon className="h-5 w-5" aria-hidden="true" /></span>
      <h2 className="text-[15px] font-semibold text-ink">{t('not_migrated_title')}</h2>
      <p className="max-w-md text-sm text-muted">{t('not_migrated_desc')}</p>
    </Card>
  )
}

export function errorCode(e: unknown): string {
  return String((e as { response?: { data?: { code?: string } } })?.response?.data?.code || '')
}

/** Error text: our translated message for a known code, else the app's generic API error text. */
export function errorText(e: unknown, map: Record<string, string>, fallback: string): string {
  const code = errorCode(e)
  return map[code] || apiError(e, fallback)
}

export function copyText(text: string, done: string, failed: string) {
  navigator.clipboard?.writeText(text).then(() => toast.success(done), () => toast.error(failed))
}

/** The site origin (same on the server and the first client render). */
export function useOrigin(): string {
  const [origin, setOrigin] = useState('https://waabek.com')
  useEffect(() => { setOrigin(window.location.origin) }, [])
  return origin
}

/** 1 250,00 EGP style amounts in the UI language. */
export function useMoney() {
  const { locale } = useT(common)
  return (amount: number | string | null | undefined, currency?: string | null) => {
    const n = Number(amount)
    if (amount === null || amount === undefined || !Number.isFinite(n)) return '—'
    if (currency && /^[A-Z]{3}$/.test(currency)) {
      try { return new Intl.NumberFormat(locale, { style: 'currency', currency, maximumFractionDigits: Number.isInteger(n) ? 0 : 2 }).format(n) } catch { /* unknown code */ }
    }
    const s = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(n)
    return currency ? `${s} ${currency}` : s
  }
}

/** Totals per currency: the first one in full size, the others below it. */
export function MoneyTotals({ totals, currency }: { totals?: Money[]; currency: string }) {
  const money = useMoney()
  const [main = { currency, amount: 0 }, ...others] = totals || []
  return (
    <>
      {money(main.amount, main.currency)}
      {others.map(m => <span key={m.currency} className="block text-xs font-medium leading-5 tracking-normal text-muted">+ <bdi>{money(m.amount, m.currency)}</bdi></span>)}
    </>
  )
}

export interface TimelineEvent { id: string; action: string; actor_type: string; actor_name?: string | null; created_at: string; detail?: Record<string, unknown> }

/** Vertical audit trail. `label` turns an action into a sentence. */
export function Timeline({ events, label }: { events: TimelineEvent[]; label: (e: TimelineEvent) => string }) {
  const { t, fmtDateTime } = useT(common)
  return (
    <ol className="relative flex flex-col gap-4 border-s border-line ps-5">
      {events.map(e => (
        <li key={e.id} className="relative">
          <span aria-hidden="true" className={cn('absolute -start-[25px] top-1 h-2.5 w-2.5 rounded-full ring-4 ring-surface',
            e.actor_type === 'customer' ? 'bg-brand-teal' : e.actor_type === 'user' ? 'bg-violet' : 'bg-line-strong')} />
          <p className="text-sm text-ink">{label(e)}</p>
          <p className="mt-0.5 text-xs text-muted">
            {e.actor_type === 'user' && e.actor_name ? e.actor_name : t(`actor_${e.actor_type}` as 'actor_system')} · <span className="tabular">{fmtDateTime(e.created_at)}</span>
          </p>
        </li>
      ))}
    </ol>
  )
}

/** Titled settings block. */
export function SettingsBlock({ title, description, children, icon: Icon }: { title: string; description?: string; icon?: React.ElementType; children: React.ReactNode }) {
  return (
    <Card>
      <div className="mb-4 flex items-start gap-3">
        {Icon && <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-chip text-brand-ink"><Icon className="h-[18px] w-[18px]" aria-hidden="true" /></span>}
        <div className="min-w-0">
          <h3 className="text-[15px] font-semibold text-ink">{title}</h3>
          {description && <p className="mt-0.5 text-sm text-muted">{description}</p>}
        </div>
      </div>
      <div className="flex flex-col gap-4">{children}</div>
    </Card>
  )
}

export const LANG_IDS = ['ar', 'en', 'fr', 'tr'] as const
export type LangId = typeof LANG_IDS[number]
