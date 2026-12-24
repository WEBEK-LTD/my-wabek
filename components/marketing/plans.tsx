import React, { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import axios from 'axios'
import { CheckIcon, CreditCardIcon, DevicePhoneMobileIcon, ExclamationTriangleIcon, MinusIcon } from '@heroicons/react/24/outline'
import { Button, EmptyState, Skeleton, Table, THead, TBody, TR, TH, TD } from '@/components/ui'
import { cn } from '@/components/ui/utils'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/public/plans'
import { localizePlan } from '@/lib/plan-text'
import { APP_STORE_URL, PLAY_STORE_URL } from '@/lib/app-stores'
import { useWhiteLabel } from '@/hooks/useWhiteLabel'

/**
 * A row of the public `plans` table as returned by GET /api/plans.
 * Limit and feature columns are optional: they are rendered when the API
 * includes them (see pages/api/plans.ts).
 */
export interface PublicPlan {
  id: string
  name: string
  description?: string | null
  price_monthly: number | string | null
  price_yearly?: number | string | null
  features?: string[] | null
  is_popular?: boolean
  sort_order?: number
  /** Optional card overrides (fallback catalogue). */
  cta_text?: string
  cta_href?: string
  badge?: string
  [column: string]: unknown
}

export type Cycle = 'monthly' | 'yearly'

type PlanT = (k: keyof typeof messages.en, vars?: Record<string, string | number>) => string

/**
 * The original fallback catalogue (hooks/usePlans FALLBACK_PLANS), localised.
 * Shown when the database has no plans or /api/plans cannot be reached.
 */
export function fallbackPlans(t: PlanT): PublicPlan[] {
  const f = (p: string) => [1, 2, 3, 4, 5].map(i => t(`fb_${p}_f${i}` as keyof typeof messages.en))
  return [
    { id: 'free', name: t('fb_free_name'), price_monthly: 0, price_yearly: 0, is_popular: false, sort_order: 0, features: f('free'), cta_text: t('fb_cta_free') },
    { id: 'starter', name: t('fb_starter_name'), price_monthly: 29, price_yearly: 23 * 12, is_popular: true, sort_order: 1, features: f('starter'), badge: t('mk_most_popular') },
    { id: 'pro', name: t('fb_pro_name'), price_monthly: 79, price_yearly: 63 * 12, is_popular: false, sort_order: 2, features: f('pro') },
    { id: 'business', name: t('fb_business_name'), price_monthly: 199, price_yearly: 159 * 12, is_popular: false, sort_order: 3, features: f('business') },
  ]
}

/**
 * Loads the plans from /api/plans, falling back to the original catalogue when none are published.
 * `initial`: plans already loaded by the server render (public pages using withSeo({ plans: true }));
 * the browser then skips the request, so prices are part of the server HTML.
 */
export function usePublicPlans(initial?: PublicPlan[] | null) {
  const { t, lang } = useT(messages)
  const [apiPlans, setApiPlans] = useState<PublicPlan[] | null>(initial ?? null)
  const [loading, setLoading] = useState(initial == null)
  const [loadFailed, setLoadFailed] = useState(false)

  const load = useCallback(() => {
    setLoading(true)
    setLoadFailed(false)
    axios.get('/api/plans')
      .then(r => setApiPlans(Array.isArray(r.data?.plans) ? r.data.plans : []))
      .catch(() => { setApiPlans([]); setLoadFailed(true) })
      .finally(() => setLoading(false))
  }, [])

  useEffect(() => { if (initial == null) load() }, [load]) // eslint-disable-line react-hooks/exhaustive-deps
  const isFallback = !loading && (!apiPlans || apiPlans.length === 0)
  const plans = useMemo(
    () => (isFallback ? fallbackPlans(t) : (apiPlans || []).map(p => localizePlan(p, lang))),
    [isFallback, apiPlans, t, lang],
  )
  // loadFailed: /api/plans could not be reached (isFallback is also true when no plans are published).
  return { plans, loading, error: false, isFallback, loadFailed, reload: load }
}

export const num = (v: unknown): number => {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? ''))
  return Number.isFinite(n) ? n : 0
}

export const hasYearly = (plans: PublicPlan[]) => plans.some(p => num(p.price_yearly) > 0)

export const formatPrice = (n: number) => {
  const rounded = Math.round(n * 100) / 100
  return '$' + (Number.isInteger(rounded) ? rounded.toLocaleString('en-US') : rounded.toFixed(2))
}

/** Largest yearly saving across plans, in whole percent (0 if none). */
export function maxYearlySaving(plans: PublicPlan[]): number {
  let best = 0
  for (const p of plans) {
    const m = num(p.price_monthly), y = num(p.price_yearly)
    if (m > 0 && y > 0 && y < m * 12) best = Math.max(best, Math.round((1 - y / (m * 12)) * 100))
  }
  return best
}

/** Which plan to emphasise: the one flagged popular, else none. */
const isFeatured = (p: PublicPlan) => !!p.is_popular

/**
 * Free-trial length of a plan when the plan row publishes one (plans.trial_days), else 0.
 * Not shown on the public cards: paid plans are not bought on the website (support,
 * the mobile app stores or Wix), so a website trial line would be misleading.
 */
export const trialDays = (p: PublicPlan) => Math.max(0, Math.floor(num(p.trial_days)))

/** Limits at or above this are placeholders for "no limit" (e.g. 1,000,000 contacts). */
export const UNLIMITED_FROM = 1_000_000

/**
 * FAQ answer that depends on a plan flag (e.g. allow_white_label): names the
 * live plans that include it, or a generic answer while the live plans are
 * unknown (fallback catalogue / column not published).
 */
export function featureFaqAnswer(
  state: { plans: PublicPlan[]; loading: boolean; isFallback: boolean },
  column: string,
  locale: string,
  text: { some: (names: string) => string; generic: () => string; none: () => string },
): string {
  if (state.loading || state.isFallback || !state.plans.some(p => typeof p[column] === 'boolean')) return text.generic()
  const names = state.plans.filter(p => p[column] === true).map(p => p.name)
  if (!names.length) return text.none()
  try {
    return text.some(new Intl.ListFormat(locale, { style: 'long', type: 'conjunction' }).format(names))
  } catch {
    return text.some(names.join(', '))
  }
}

export interface PlanCardsProps {
  plans: PublicPlan[]
  loading: boolean
  error: boolean
  onRetry: () => void
  cycle?: Cycle
  /** Show up to N features per card (default: all). */
  maxFeatures?: number
  /** Strings that differ between pages. */
  labels?: { cta?: string; ctaFree?: string; talk?: string }
  /** Pricing-page notes: "Free forever" / billing line, and "No credit card required" under the Free plan. */
  notes?: boolean
  /** Extra block rendered under each card's feature list (e.g. pricing-page CRM highlights). */
  extra?: (plan: PublicPlan, index: number, featured: boolean) => React.ReactNode
  className?: string
}

/**
 * PlanCards — real plans as cards, with loading, empty and error states.
 * Plans are not paid for on the website (web checkout is off): every card's main
 * button opens a free account, and paid plans add "Talk to us" (support), which
 * is how a plan is upgraded besides the mobile app and Wix. See UpgradeNote.
 */
export function PlanCards({ plans, loading, error, onRetry, cycle = 'monthly', maxFeatures, labels, notes, extra, className }: PlanCardsProps) {
  const { t } = useT(messages)
  const isFreeCard = (p: PublicPlan) => num(p.price_monthly) === 0 && (cycle !== 'yearly' || num(p.price_yearly) === 0)
  // Paid cards have a second "Talk to us" button; the Free card puts its
  // "No credit card required" line (pricing page) in the same-height slot so the
  // main buttons line up side by side.
  const hasPaid = plans.some(p => !isFreeCard(p))
  if (loading) {
    return (
      <div className={cn('grid gap-4 [grid-template-columns:repeat(auto-fit,minmax(260px,1fr))]', className)} aria-busy="true">
        <span className="sr-only" role="status">{t('loading_plans')}</span>
        {[0, 1, 2].map(i => (
          <div key={i} className="flex flex-col gap-4 rounded-[26px] border border-line bg-surface p-8">
            <Skeleton className="h-5 w-24" />
            <Skeleton className="h-10 w-32" />
            <Skeleton lines={3} />
            <Skeleton className="h-12 w-full" />
          </div>
        ))}
      </div>
    )
  }
  if (error) {
    return (
      <EmptyState
        variant="card"
        icon={ExclamationTriangleIcon}
        title={t('mk_plans_error')}
        action={<Button variant="secondary" onClick={onRetry}>{t('mk_retry')}</Button>}
        className={className}
      />
    )
  }
  if (!plans.length) {
    return (
      <EmptyState
        variant="card"
        icon={CreditCardIcon}
        title={t('mk_plans_empty')}
        action={<Button href="/auth/register">{t('pub_start_free')}</Button>}
        className={className}
      />
    )
  }

  return (
    <div className={cn('grid gap-4 [grid-template-columns:repeat(auto-fit,minmax(260px,1fr))]', className)}>
      {plans.map((p, index) => {
        const featured = isFeatured(p)
        const monthly = num(p.price_monthly)
        const yearly = num(p.price_yearly)
        const useYearly = cycle === 'yearly' && yearly > 0
        const free = monthly === 0 && (!useYearly || yearly === 0)
        const price = useYearly ? yearly : monthly
        const features = Array.isArray(p.features) ? p.features : []
        const shown = maxFeatures ? features.slice(0, maxFeatures) : features
        const cta = p.cta_text || (free ? labels?.ctaFree || t('plan_start_free') : labels?.cta || t('pub_start_free'))
        const ctaHref = p.cta_href || '/auth/register'
        // Paid plans start on a free account and are upgraded through our team (or the app);
        // a card whose own button already goes to support does not repeat it.
        const selfServe = !p.cta_href || p.cta_href === '/auth/register'
        const talk = !free && selfServe
        const note = free ? t('free_forever')
          : useYearly ? t('billed_yearly', { total: formatPrice(yearly) })
          : !selfServe ? ''
          : t('billed_monthly')
        const badge = p.badge || (featured ? t('mk_most_popular') : '')
        return (
          <article
            key={p.id}
            className={cn(
              'relative flex min-w-0 flex-col gap-5 rounded-[26px] p-7 transition-[transform,box-shadow] duration-200 hover:-translate-y-1 sm:p-8',
              featured
                ? 'bg-[#04282C] text-deep-ink shadow-[0_30px_80px_rgba(4,40,44,0.3)] ring-1 ring-white/10'
                : 'border border-line bg-surface text-ink shadow-card hover:shadow-card-hover',
            )}
          >
            {badge && (
              <span className="absolute -top-3 start-7 rounded-full bg-brand-gradient px-3 py-1 text-xs font-semibold text-[#04282C] shadow-glow">
                {badge}
              </span>
            )}
            <h3 className={cn('text-xl font-semibold', featured ? 'text-deep-ink' : 'text-ink')}>{p.name}</h3>
            <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-1">
              <span className="tabular text-[42px] font-bold leading-none" dir="ltr">{formatPrice(free ? 0 : price)}</span>
              <span className={cn('text-sm', featured ? 'text-deep-muted' : 'text-muted')}>{free ? t('mk_free') : useYearly ? t('mk_per_year') : t('mk_per_month')}</span>
            </div>
            {useYearly && !free && (
              <p className={cn('-mt-3 text-[13px]', featured ? 'text-deep-muted' : 'text-muted')}>
                <span dir="ltr">≈ {formatPrice(yearly / 12)}</span> {t('mk_per_month')}
              </p>
            )}
            {notes && note && (
              <p className={cn('-mt-2 text-[13px] font-medium', featured ? 'text-brand-green' : 'text-brand-ink')}>{note}</p>
            )}
            {p.description && <p dir="auto" className={cn('text-[15px] leading-[1.8]', featured ? 'text-deep-muted' : 'text-body')}>{p.description}</p>}
            {shown.length > 0 && (
              <ul className={cn('flex flex-1 flex-col gap-2.5 border-t pt-5', featured ? 'border-white/10' : 'border-line-soft')}>
                {shown.map((f, i) => (
                  <li key={i} className="flex items-start gap-2.5 text-sm leading-relaxed">
                    <CheckIcon aria-hidden="true" className={cn('mt-0.5 h-4 w-4 shrink-0', featured ? 'text-brand-green' : 'text-brand-ink')} strokeWidth={2.6} />
                    <span dir="auto">{f}</span>
                  </li>
                ))}
              </ul>
            )}
            {extra?.(p, index, featured)}
            <div className="mt-auto flex flex-col gap-2 pt-1">
              <Button
                href={ctaHref}
                variant={featured ? 'primary' : 'secondary'}
                size="lg"
                fullWidth
                className="rounded-[14px]"
              >
                {cta}
              </Button>
              {talk ? (
                <Button
                  href="/support#contact"
                  variant={featured ? 'on-deep-ghost' : 'ghost'}
                  size="md"
                  fullWidth
                  className="rounded-[14px]"
                >
                  {labels?.talk || t('plan_talk')}
                </Button>
              ) : free && notes ? (
                <p className={cn('flex min-h-[2.75rem] items-center justify-center text-center text-xs', featured ? 'text-deep-muted' : 'text-muted')}>{t('no_card')}</p>
              ) : hasPaid ? (
                <span aria-hidden="true" className="hidden h-11 sm:block" />
              ) : null}
            </div>
          </article>
        )
      })}
    </div>
  )
}

const LIMIT_COLUMNS = [
  'max_messages_month', 'max_contacts', 'max_instances', 'max_campaigns', 'max_team_members',
  'max_chatbot_flows', 'max_quick_replies', 'max_segments', 'max_links', 'max_sub_accounts', 'max_ai_replies',
]
const FEATURE_COLUMNS: [string, string][] = [
  ['allow_ai', 'mk_feature_allow_ai'],
  ['allow_chatbot', 'feature_allow_chatbot'],
  ['allow_automation', 'feature_allow_automation'],
  ['allow_analytics', 'feature_allow_analytics'],
  ['allow_api_access', 'feature_allow_api_access'],
  ['allow_white_label', 'feature_allow_white_label'],
  ['allow_sub_accounts', 'feature_allow_sub_accounts'],
  ['allow_reseller', 'feature_allow_reseller'],
]

type CompareRow = { label: string; cells: (boolean | string)[] }

/**
 * Builds the comparison rows from the plan columns themselves: max_* limits
 * (negative or ≥ UNLIMITED_FROM = unlimited) and allow_* flags. Only columns
 * present in the API response produce rows. The admin-written feature lists
 * are free text ("Everything in Starter", "API access"…) that cannot be
 * compared reliably, so they stay on the plan cards only.
 */
export function buildComparison(plans: PublicPlan[], t: (k: string) => string, fmt: (n: number) => string = n => n.toLocaleString('en-US')): { limits: CompareRow[]; features: CompareRow[] } {
  const present = (col: string) => plans.some(p => p[col] !== undefined && p[col] !== null)
  const limits: CompareRow[] = LIMIT_COLUMNS.filter(present).map(col => ({
    label: t(`mk_limit_${col}`),
    cells: plans.map(p => {
      const v = p[col]
      if (v === undefined || v === null) return '—'
      const n = num(v)
      if (n < 0 || n >= UNLIMITED_FROM) return t('mk_limit_unlimited')
      if (n === 0) return '—'
      return fmt(n)
    }),
  }))

  const features: CompareRow[] = FEATURE_COLUMNS.filter(([col]) => present(col)).map(([col, key]) => ({
    label: t(key),
    cells: plans.map(p => p[col] === true),
  }))
  return { limits, features }
}

/** PlanComparison — feature matrix built from the real plan data. */
export function PlanComparison({ plans, caption }: { plans: PublicPlan[]; caption: string }) {
  const { t: tk, fmtNumber } = useT(messages)
  const t = (k: string) => tk(k as keyof typeof messages.en)
  const { limits, features } = buildComparison(plans, t, n => fmtNumber(n))
  if (!plans.length || (!limits.length && !features.length)) return null

  const cell = (v: boolean | string) =>
    typeof v === 'boolean'
      ? v
        ? <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-chip text-chip-ink"><CheckIcon className="h-4 w-4" strokeWidth={2.6} aria-hidden="true" /><span className="sr-only">{t('mk_included')}</span></span>
        : <span className="inline-flex h-7 w-7 items-center justify-center text-line-strong"><MinusIcon className="h-4 w-4" aria-hidden="true" /><span className="sr-only">{t('mk_not_included')}</span></span>
      : <span className="tabular font-medium text-ink" dir="ltr">{v}</span>

  const group = (title: string, rows: CompareRow[]) => rows.length > 0 && (
    <>
      <TR>
        <TD colSpan={plans.length + 1} className="bg-surface-2 py-2.5 text-xs font-semibold text-muted">{title}</TD>
      </TR>
      {rows.map((r, i) => (
        <TR key={title + i}>
          <TD className="sticky start-0 z-10 whitespace-normal bg-surface font-medium text-ink"><span dir="auto">{r.label}</span></TD>
          {r.cells.map((c, ci) => <TD key={ci} align="center">{cell(c)}</TD>)}
        </TR>
      ))}
    </>
  )

  return (
    <div className="relative overflow-hidden rounded-card border border-line bg-surface shadow-card">
      {/* On narrow screens the table scrolls sideways; the label column stays pinned. */}
      <Table minWidth={Math.max(520, 170 + plans.length * 110)} caption={caption}>
        <THead>
          <TR>
            <TH className="sticky start-0 z-10 w-[34%]"><span className="sr-only">{t('price_feature')}</span></TH>
            {plans.map(p => (
              <TH key={p.id} align="center">
                <span className={cn('text-sm font-semibold', p.is_popular ? 'text-link' : 'text-ink')}>{p.name}</span>
              </TH>
            ))}
          </TR>
        </THead>
        <TBody>
          {group(t('mk_compare_limits'), limits)}
          {group(t('mk_compare_features'), features)}
        </TBody>
      </Table>
    </div>
  )
}

/**
 * "Upgrade by contacting our team or in the WABEK app (iOS / Android)." — shown
 * near the plan cards (pricing page, home pricing section). Paid plans are not
 * bought on the website: support activates them, or the customer subscribes in the
 * iOS / Android app (store billing). On white-label domains the WABEK-branded apps
 * are not mentioned.
 */
export function UpgradeNote({ className, icon = true }: { className?: string; icon?: boolean }) {
  const { t } = useT(messages)
  const { brandName } = useWhiteLabel()
  const link = 'font-semibold text-link underline-offset-2 hover:text-link-hover hover:underline'
  const slots: Record<string, React.ReactNode> = {
    contact: <Link href="/support#contact" className={link}>{t('upgrade_contact')}</Link>,
    ios: <a href={APP_STORE_URL} target="_blank" rel="noopener noreferrer" className={link}>{t('upgrade_ios')}</a>,
    android: <a href={PLAY_STORE_URL} target="_blank" rel="noopener noreferrer" className={link}>{t('upgrade_android')}</a>,
  }
  const parts = t(brandName ? 'upgrade_note_wl' : 'upgrade_note').split(/(\{\w+\})/)
  return (
    <span className={cn('inline-flex items-start gap-2', className)}>
      {icon && <DevicePhoneMobileIcon className="mt-px h-5 w-5 shrink-0 text-brand-ink" aria-hidden="true" />}
      <span>
        {parts.map((part, i) => {
          const m = /^\{(\w+)\}$/.exec(part)
          return m && slots[m[1]] ? <React.Fragment key={i}>{slots[m[1]]}</React.Fragment> : <React.Fragment key={i}>{part}</React.Fragment>
        })}
      </span>
    </span>
  )
}

/** Small link used under pricing teasers. */
export function PricingLink({ children }: { children: React.ReactNode }) {
  return <Link href="/pricing" className="font-semibold text-link hover:text-link-hover">{children}</Link>
}
