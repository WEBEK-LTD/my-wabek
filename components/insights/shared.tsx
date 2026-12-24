// Shared building blocks of the Insights page: translations, money, risk ring,
// driver chips, error text, section access.
import { symbolOrder } from '@/lib/symbol-order'
import React from 'react'
import { Badge, cn } from '@/components/ui'
import type { Tone } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import { useAuthStore } from '@/lib/store'
import { levelAllows, type PermLevel } from '@/lib/team-permissions'
import { errorBody, friendlyError } from '@/components/campaigns/shared'
import { churnLevel, type ChurnDriver, type RfmSegment } from '@/lib/insights/core'
import dict from '@/locales/dashboard/insights/common'
import { contactLabel as contactText } from '@/lib/channels/phone-display'

export type InsKey = keyof typeof dict.en
export const useInsT = () => useT(dict)

/** Money in the account's base currency, localised (Latin digits in Arabic). */
export function useMoney(currency: string | null | undefined) {
  const { locale } = useT(dict)
  return (v: number | string | null | undefined, compact = false) => {
    const n = typeof v === 'number' ? v : parseFloat(String(v ?? ''))
    if (!Number.isFinite(n)) return '—'
    try {
      // Whole amounts (and anything ≥ 1,000) without decimals, others with 2 — the same within a list.
      const frac = compact || Math.abs(n) >= 1000 || Number.isInteger(n) ? 0 : 2
      return symbolOrder(new Intl.NumberFormat(locale || 'en-GB', {
        style: 'currency', currency: currency || 'USD', minimumFractionDigits: frac, maximumFractionDigits: frac,
        ...(compact ? { notation: 'compact' as const, maximumFractionDigits: 1 } : {}),
      }).format(n))
    } catch {
      return `${n.toFixed(2)} ${currency || ''}`.trim()
    }
  }
}

/** Area section level of the signed-in person (owners / team admins: edit). */
export function useAreaAccess(area: 'insights' | 'b2b') {
  const u = useAuthStore(s => s.user)
  const perms = (u?.member_permissions || null) as Record<string, PermLevel> | null
  const isMember = !!u?.sub_account_of
  const admin = !isMember || u?.member_role === 'admin'
  const level: PermLevel = admin ? 'edit' : perms?.[area] || (u?.member_role === 'agent' ? 'edit' : 'view')
  return { canView: levelAllows(level, 'view'), canEdit: levelAllows(level, 'edit'), isAdmin: admin }
}

export function insErrorText(e: unknown, t: (k: InsKey, v?: Record<string, string | number>) => string): string {
  const d = errorBody(e) as { code?: string } | undefined
  switch (d?.code) {
    case 'ib_not_migrated': case 'crm_not_migrated': return t('err_not_migrated')
    case 'plan_feature': case 'plan_limit': return t('err_plan')
    case 'member_forbidden': return t('err_forbidden')
    case 'rate_limited': return t('err_rate')
    case 'outside_window': return t('err_outside_window')
  }
  return friendlyError(e, t('err_generic'))
}

export const LEVEL_TONE: Record<'low' | 'medium' | 'high', Tone> = { low: 'success', medium: 'warning', high: 'danger' }

export function RiskBadge({ score }: { score: number }) {
  const { t, fmtNumber } = useInsT()
  const level = churnLevel(score)
  return (
    <Badge tone={LEVEL_TONE[level]} size="sm" aria-label={t('risk_aria', { n: score })}>
      <span className="tabular">{fmtNumber(score)}</span> · {t(`level_${level}`)}
    </Badge>
  )
}

/** Horizontal risk meter 0–100. */
export function RiskMeter({ score, className }: { score: number; className?: string }) {
  const { t } = useInsT()
  const level = churnLevel(score)
  const color = level === 'high' ? 'bg-danger' : level === 'medium' ? 'bg-warning' : 'bg-success'
  return (
    <span className={cn('block h-1.5 w-full overflow-hidden rounded-full bg-surface-3', className)} role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={score} aria-label={t('risk_aria', { n: score })}>
      <span className={cn('block h-full rounded-full transition-[width] duration-500', color)} style={{ width: `${Math.max(3, Math.min(100, score))}%` }} />
    </span>
  )
}

export function driverText(d: ChurnDriver, t: (k: InsKey, v?: Record<string, string | number>) => string): string {
  return t(`dr_${d.key}` as InsKey, { n: d.value ?? '' })
}

/** The top reasons of a churn score: red for risk points, green for protective ones. */
export function DriverChips({ drivers, max = 3 }: { drivers: ChurnDriver[]; max?: number }) {
  const { t } = useInsT()
  const list = (drivers || []).slice(0, max)
  if (!list.length) return <span className="text-xs text-muted">—</span>
  return (
    <ul className="flex flex-wrap gap-1.5">
      {list.map(d => (
        <li key={d.key} className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-2xs font-medium',
          d.points > 0 ? 'bg-danger-bg text-danger' : 'bg-success-bg text-success')}>
          <span className="tabular" aria-hidden="true">{d.points > 0 ? `+${d.points}` : d.points}</span>
          <span>{driverText(d, t)}</span>
        </li>
      ))}
    </ul>
  )
}

export const SEGMENT_TONE: Record<RfmSegment, Tone> = {
  champions: 'success', loyal: 'success', potential_loyalists: 'brand', new_customers: 'info', promising: 'info',
  need_attention: 'warning', about_to_sleep: 'warning', at_risk: 'danger', cant_lose: 'danger', hibernating: 'neutral', lost: 'neutral',
}

export function SegmentBadge({ segment }: { segment: string | null | undefined }) {
  const { t } = useInsT()
  if (!segment) return <span className="text-xs text-muted">—</span>
  return <Badge tone={SEGMENT_TONE[segment as RfmSegment] || 'neutral'} size="sm" dot>{t(`seg_${segment}` as InsKey)}</Badge>
}

export const contactLabel = (c: { name?: string | null; phone?: string | null } | null | undefined) =>
  contactText(c, '—')
