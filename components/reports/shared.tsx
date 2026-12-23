// Shared pieces of the report pages: formatting, state cards, filters.
import { symbolOrder } from '@/lib/symbol-order'
import React from 'react'
import { LockClosedIcon, NoSymbolIcon, SparklesIcon, WrenchScrewdriverIcon } from '@heroicons/react/24/outline'
import { Button, Card, Field, Input, Select, cn } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { useT } from '@/lib/i18n-local'
import common from '@/locales/dashboard/reports/common'
import { ignoredFilters, type FilterKey, type MetricKey, type ValueKind } from '@/lib/reports/core/widgets'

export type T = ReturnType<typeof useT<typeof common.en>>['t']

export function errorCode(e: unknown): string {
  return String((e as { response?: { data?: { code?: string } } })?.response?.data?.code || '')
}
export const errorStatus = (e: unknown) => Number((e as { response?: { status?: number } })?.response?.status || 0)

/** Number / money / % / minutes / days in the UI locale. */
export function useFmt() {
  const { t, locale, fmtNumber, isRTL } = useT(common)
  // In RTL text a Latin currency symbol ("US$") would be split by the bidi
  // algorithm ("$US"): isolate the amount as one left-to-right run.
  const iso = (s: string) => (isRTL && /[A-Za-z$€£]/.test(s) ? `\u2066${s}\u2069` : s)
  const money = (n: number | null | undefined, currency: string, compact = false) => {
    if (n === null || n === undefined || !Number.isFinite(n)) return '—'
    try {
      return iso(symbolOrder(new Intl.NumberFormat(locale, { style: 'currency', currency, maximumFractionDigits: compact || Math.abs(n) >= 1000 ? 0 : 2, notation: compact && Math.abs(n) >= 10000 ? 'compact' : 'standard' }).format(n)))
    } catch { return iso(`${fmtNumber(Math.round(n))} ${currency}`) }
  }
  const minutes = (m: number | null | undefined) => (m === null || m === undefined ? '—' : m >= 120 ? t('hours', { n: fmtNumber(Math.round(m / 6) / 10) }) : t('minutes', { n: fmtNumber(Math.round(m)) }))
  const days = (d: number | null | undefined) => (d === null || d === undefined ? '—' : t('days', { n: fmtNumber(d) }))
  const pct = (p: number | null | undefined) => (p === null || p === undefined ? '—' : t('percent', { n: fmtNumber(p) }))
  const value = (kind: ValueKind, n: number | null | undefined, currency: string, compact = false) =>
    kind === 'money' ? money(n, currency, compact) : kind === 'percent' ? pct(n) : kind === 'minutes' ? minutes(n) : kind === 'days' ? days(n) : (n === null || n === undefined ? '—' : fmtNumber(n))
  return { money, minutes, days, pct, value, num: fmtNumber }
}

/** Source keys → readable labels (deal.source, first-touch channels). */
export function useSourceLabel() {
  const { t } = useT(common)
  return (k: string) => {
    if (!k || k === 'manual') return t('src_manual')
    if (k === 'ctwa_ad') return t('src_ctwa_ad')
    if (k === 'ctwa_post') return t('src_ctwa_post')
    if (k.startsWith('link:')) return t('src_link', { channel: k.slice(5) })
    const known = `src_${k}` as keyof typeof common.en
    return (common.en as Record<string, string>)[known as string] ? t(known) : k.charAt(0).toUpperCase() + k.slice(1)
  }
}

export function LockedCard({ title, description, compact }: { title?: string; description?: string; compact?: boolean }) {
  const { t } = useT(common)
  return (
    <Card className={cn('relative overflow-hidden text-center', compact && 'py-6')}>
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

/** Error / plan / permission / not-migrated card for a failed query. */
export function ErrorCard({ error, onRetry, lockedTitle, lockedDescription }: { error: unknown; onRetry?: () => void; lockedTitle?: string; lockedDescription?: string }) {
  const { t } = useT(common)
  const code = errorCode(error)
  if (code === 'plan_feature') return <LockedCard title={lockedTitle} description={lockedDescription} />
  if (code === 'not_migrated') {
    return (
      <Card className="flex flex-col items-center gap-2 py-12 text-center">
        <span className="mb-1 flex h-11 w-11 items-center justify-center rounded-2xl bg-warning-bg text-warning"><WrenchScrewdriverIcon className="h-5 w-5" aria-hidden="true" /></span>
        <h2 className="text-[15px] font-semibold text-ink">{t('not_migrated_title')}</h2>
        <p className="max-w-md text-sm text-muted">{t('not_migrated_desc')}</p>
      </Card>
    )
  }
  if (code === 'member_forbidden') {
    return (
      <Card className="flex flex-col items-center gap-2 py-12 text-center">
        <span className="mb-1 flex h-11 w-11 items-center justify-center rounded-2xl bg-surface-3 text-muted"><NoSymbolIcon className="h-5 w-5" aria-hidden="true" /></span>
        <h2 className="text-[15px] font-semibold text-ink">{t('forbidden_title')}</h2>
        <p className="max-w-md text-sm text-muted">{t('forbidden_desc')}</p>
      </Card>
    )
  }
  return <Card><LoadError title={t('load_error')} onRetry={onRetry} /></Card>
}

/* ── Filters ──────────────────────────────────────────────────────────────── */

export const PRESETS = ['7d', '30d', '90d', 'mtd', 'last_month', 'qtd', 'ytd', '12m'] as const
export type Preset = (typeof PRESETS)[number] | 'custom'

export interface FilterState {
  preset: Preset; from: string; to: string; compare: 'none' | 'previous' | 'year'
  pipeline_id: string; owner_id: string; source: string
}
export const DEFAULT_FILTERS: FilterState = { preset: '30d', from: '', to: '', compare: 'previous', pipeline_id: '', owner_id: '', source: '' }

export function filterParams(f: FilterState): Record<string, string> {
  const p: Record<string, string> = { compare: f.compare }
  if (f.preset === 'custom' && f.from && f.to) { p.from = f.from; p.to = f.to } else if (f.preset !== 'custom') p.preset = f.preset
  if (f.pipeline_id) p.pipeline_id = f.pipeline_id
  if (f.owner_id) p.owner_id = f.owner_id
  if (f.source) p.source = f.source
  return p
}

/**
 * One filter. A chosen value stays in the list when the data no longer has it
 * (named `gone`): a filter that cannot be seen cannot be cleared.
 */
export function FilterSelect({ label, all, gone, items, value, onChange, size, className }: {
  label: string; all: string; gone: string; items: { id: string; name: string }[]; value: string; onChange: (v: string) => void; size?: 'sm'; className?: string
}) {
  if (items.length < 2 && !value) return null
  const list = value && !items.some(x => x.id === value) ? [...items, { id: value, name: gone }] : items
  return (
    <Field label={label} className={className}>
      <Select size={size} value={value} onChange={e => onChange(e.target.value)} options={[{ value: '', label: all }, ...list.map(x => ({ value: x.id, label: x.name }))]} />
    </Field>
  )
}

/** The names of filters as the page shows them, as one phrase. */
export function useFilterNames() {
  const { t, locale } = useT(common)
  const label = { pipeline_id: t('pipeline_label'), owner_id: t('owner_label'), source: t('source_label') }
  return (keys: readonly FilterKey[]) => {
    const names = keys.map(k => label[k])
    try { return new Intl.ListFormat(locale, { type: 'conjunction' }).format(names) } catch { return names.join(', ') }
  }
}

/** Next to a figure that does not follow a chosen filter. */
export function FilterNote({ metric, filters, className }: { metric: MetricKey; filters?: Partial<Record<FilterKey, string | null>>; className?: string }) {
  const { t } = useT(common)
  const names = useFilterNames()
  const ignored = ignoredFilters(metric, filters || {})
  return ignored.length ? <p className={cn('text-xs font-normal text-muted', className)}>{t('not_filtered', { filters: names(ignored) })}</p> : null
}

export function Filters({ value, onChange, pipelines, members, sources, advanced }: {
  value: FilterState; onChange: (f: FilterState) => void
  pipelines: { id: string; name: string }[]; members: { id: string; name: string }[]; sources: string[]; advanced: boolean
}) {
  const { t } = useT(common)
  const sourceLabel = useSourceLabel()
  const set = (patch: Partial<FilterState>) => onChange({ ...value, ...patch })
  return (
    <div className="grid grid-cols-2 gap-3 sm:flex sm:flex-wrap sm:items-end" role="group" aria-label={t('filters')}>
      <Field label={t('range_label')} className="col-span-2 sm:w-48">
        <Select size="sm" value={value.preset} onChange={e => set({ preset: e.target.value as Preset })}
          options={[...PRESETS.map(p => ({ value: p, label: t(`preset_${p}`) })), { value: 'custom', label: t('preset_custom') }]} />
      </Field>
      {value.preset === 'custom' && (
        <>
          <Field label={t('from')} className="sm:w-40"><Input size="sm" type="date" dir="ltr" value={value.from} max={value.to || undefined} onChange={e => set({ from: e.target.value })} /></Field>
          <Field label={t('to')} className="sm:w-40"><Input size="sm" type="date" dir="ltr" value={value.to} min={value.from || undefined} onChange={e => set({ to: e.target.value })} /></Field>
        </>
      )}
      <Field label={t('compare_label')} className="sm:w-52">
        <Select size="sm" value={value.compare} onChange={e => set({ compare: e.target.value as FilterState['compare'] })}
          options={[{ value: 'previous', label: t('compare_previous') }, { value: 'year', label: t('compare_year') }, { value: 'none', label: t('compare_none') }]} />
      </Field>
      <FilterSelect size="sm" className="sm:w-48" label={t('pipeline_label')} all={t('all_pipelines')} gone={t('deleted_pipeline')}
        items={pipelines} value={value.pipeline_id} onChange={v => set({ pipeline_id: v })} />
      {advanced && (
        <>
          <FilterSelect size="sm" className="sm:w-48" label={t('owner_label')} all={t('all_owners')} gone={t('former_member')}
            items={members} value={value.owner_id} onChange={v => set({ owner_id: v })} />
          <FilterSelect size="sm" className="sm:w-52" label={t('source_label')} all={t('all_sources')} gone={sourceLabel(value.source)}
            items={sources.map(s => ({ id: s, name: sourceLabel(s) }))} value={value.source} onChange={v => set({ source: v })} />
        </>
      )}
    </div>
  )
}

/** "Dec 2026" style label for a YYYY-MM-01 bucket; day label for others. */
export function useBucketLabel() {
  const { locale } = useT(common)
  return (bucket: string, g: 'day' | 'week' | 'month') => {
    const d = new Date(`${bucket}T12:00:00Z`)
    try {
      return new Intl.DateTimeFormat(locale, g === 'month' ? { month: 'short', year: 'numeric', timeZone: 'UTC' } : { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(d)
    } catch { return bucket }
  }
}

export function SectionNote({ children }: { children: React.ReactNode }) {
  return <p className="rounded-card border border-warning/30 bg-warning-bg px-4 py-3 text-sm text-warning">{children}</p>
}
