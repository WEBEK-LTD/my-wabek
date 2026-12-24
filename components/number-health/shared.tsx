// Shared bits of the CRM send-quality pages.
import { symbolOrder } from '@/lib/symbol-order'
import { ClockIcon, LockClosedIcon, SparklesIcon } from '@heroicons/react/24/outline'
import { Badge, Button, Card, cn } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import common from '@/locales/dashboard/number-health/common'

export type Severity = 'ok' | 'info' | 'warning' | 'critical'
export const SEVERITY_TONE: Record<Severity, 'success' | 'neutral' | 'warning' | 'danger'> = { ok: 'success', info: 'neutral', warning: 'warning', critical: 'danger' }
export const QUALITY_DOT: Record<string, string> = { GREEN: 'bg-success', YELLOW: 'bg-warning', RED: 'bg-danger', UNKNOWN: 'bg-line-strong' }

export interface NhAccess {
  plan: string | null
  features: Record<string, boolean>
  limits: { template_assists_month: number; warmup_numbers: number }
}

export const FEATURE_TIER: Record<string, 'starter' | 'pro'> = {
  allow_number_health: 'starter', allow_warmup: 'starter', allow_send_rules: 'starter',
  allow_template_assistant: 'pro', allow_messaging_cost: 'pro', allow_best_send_time: 'pro', allow_ab_tests: 'pro',
}

/** Upgrade card shown when the plan does not include a feature. */
export function PlanLock({ feature, compact, className }: { feature: string; compact?: boolean; className?: string }) {
  const { t } = useT(common)
  const tier = FEATURE_TIER[feature] || 'pro'
  const title = t('lock_title', { feature: t(`f_${feature}` as never), tier: t(`tier_${tier}` as never) })
  if (compact) {
    return (
      <div className={cn('flex flex-wrap items-center gap-3 rounded-card border border-dashed border-line-strong bg-surface-2 px-4 py-3', className)}>
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-chip text-brand-ink"><LockClosedIcon className="h-4 w-4" aria-hidden="true" /></span>
        <p className="min-w-0 flex-1 text-sm text-body">{title}</p>
        <Button size="sm" variant="secondary" href="/dashboard/billing">{t('lock_cta')}</Button>
      </div>
    )
  }
  return (
    <Card padding="lg" className={cn('relative overflow-hidden text-center', className)}>
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-24 bg-brand-gradient opacity-[0.12]" />
      <span className="relative mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-gradient text-[#04282C] shadow-glow">
        <LockClosedIcon className="h-7 w-7" aria-hidden="true" />
      </span>
      <h2 className="relative text-xl font-bold text-ink">{title}</h2>
      <p className="relative mx-auto mt-2 max-w-md text-sm text-muted">{t('lock_desc')}</p>
      <Button href="/dashboard/billing" icon={SparklesIcon} className="relative mt-6">{t('lock_cta')}</Button>
    </Card>
  )
}

export function NotMigrated() {
  const { t } = useT(common)
  return (
    <Card className="flex items-start gap-3">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-warning-bg text-warning"><ClockIcon className="h-5 w-5" aria-hidden="true" /></span>
      <div>
        <h2 className="font-semibold text-ink">{t('not_migrated_title')}</h2>
        <p className="mt-0.5 text-sm text-muted">{t('not_migrated_desc')}</p>
      </div>
    </Card>
  )
}

export function SeverityBadge({ severity }: { severity: Severity }) {
  const { t } = useT(common)
  return <Badge tone={SEVERITY_TONE[severity]} dot>{t(`sev_${severity}` as never)}</Badge>
}

export function QualityLabel({ quality }: { quality: string | null | undefined }) {
  const { t } = useT(common)
  const q = (quality || 'UNKNOWN').toUpperCase()
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={cn('h-2.5 w-2.5 rounded-full', QUALITY_DOT[q] || QUALITY_DOT.UNKNOWN)} aria-hidden="true" />
      {t(`q_${q in QUALITY_DOT ? q : 'UNKNOWN'}` as never)}
    </span>
  )
}

/** "1K / day", "Unlimited" (short = "1K"). */
export function useTierLabel() {
  const { t, locale } = useT(common)
  return (tier: string | null | undefined, short = false): string => {
    const s = String(tier || '').replace(/^TIER_/, '')
    if (!s) return '—'
    if (s === 'UNLIMITED') return t('unlimited')
    const m = s.match(/^(\d+)(K)?$/)
    if (!m) return s
    const n = Number(m[1]) * (m[2] ? 1000 : 1)
    let compact = String(n)
    try { compact = new Intl.NumberFormat(locale, { notation: 'compact' }).format(n) } catch { /* plain */ }
    return short ? compact : t('per_day', { n: compact })
  }
}

/** Format USD with up to 4 decimals for unit prices and 2 for totals. */
export function useMoney() {
  const { locale } = useT(common)
  return (v: number | null | undefined, unit = false) => {
    if (v === null || v === undefined || Number.isNaN(v)) return '—'
    try {
      return symbolOrder(new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD', currencyDisplay: 'narrowSymbol', minimumFractionDigits: unit ? 4 : 2, maximumFractionDigits: unit ? 4 : 2 }).format(v))
    } catch { return `$${v.toFixed(unit ? 4 : 2)}` }
  }
}

/** Axios error → translated message for its `code` (from `byCode`), else the translated fallback. */
export function errText(e: unknown, fallback: string, byCode: Record<string, string> = {}): string {
  const code = errCode(e)
  return (code && byCode[code]) || fallback
}

export function errCode(e: unknown): string | null {
  return (e as { response?: { data?: { code?: string } } })?.response?.data?.code || null
}
