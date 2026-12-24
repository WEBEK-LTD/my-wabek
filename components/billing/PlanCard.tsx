import { symbolOrder } from '@/lib/symbol-order'
import React, { useState } from 'react'
import { CheckIcon, SparklesIcon } from '@heroicons/react/24/outline'
import { Badge, Button, cn } from '@/components/ui'
import { fmtLimit } from '@/components/settings/format'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/billing'
import { localizePlanText } from '@/lib/plan-text'
import { planCodeOf } from '@/lib/plan-codes'

type Key = keyof typeof messages.en
type T = (key: Key, vars?: Record<string, string | number>) => string

export interface Plan {
  id: string
  name: string
  code?: string | null
  description?: string | null
  price_monthly: number
  price_yearly?: number | null
  stripe_price_id_monthly?: string | null
  stripe_price_id_yearly?: string | null
  sort_order?: number
  max_messages_month?: number
  max_contacts?: number
  max_instances?: number
  max_team_members?: number
  max_sub_accounts?: number
  allow_api_access?: boolean
  allow_chatbot?: boolean
  allow_automation?: boolean
  allow_white_label?: boolean
  allow_sub_accounts?: boolean
  allow_reseller?: boolean
  features?: string[] | null
  reseller_id?: string
  reseller_plan_id?: string
  currency?: string
}

export function planFeatures(plan: Plan, t: T, lang: string): string[] {
  // Limits come resolved from the server: negative = unlimited, 0 = none. A column
  // the plan does not have says nothing about it.
  const line = (n: number | null | undefined, counted: Key, unlimited: Key, from = 1, endless = Infinity): string | null => {
    if (n === null || n === undefined) return null
    if (n < 0 || n >= endless) return t(unlimited)
    return n >= from ? t(counted, { n: fmtLimit(n, lang) }) : null
  }
  return [
    line(plan.max_messages_month, 'featMessages', 'featMessagesUn'),
    line(plan.max_contacts, 'featContacts', 'featContactsUn'),
    line(plan.max_instances ?? 1, plan.max_instances !== undefined && Number(plan.max_instances) > 1 ? 'featNumberMany' : 'featNumberOne', 'featNumberUn', 1, MANY),
    line(plan.max_team_members, 'featTeam', 'featTeamUn', 2, MANY),
    plan.allow_api_access ? t('featApi') : null,
    plan.allow_chatbot ? t('featChatbot') : null,
    plan.allow_automation ? t('featAutomation') : null,
    plan.allow_white_label ? t('featWhiteLabel') : null,
    plan.allow_sub_accounts ? line(plan.max_sub_accounts, 'featSubAccounts', 'featSubAccountsUn', 1, MANY) : null,
    plan.allow_reseller ? t('featReseller') : null,
    ...(plan.features || []).map(f => localizePlanText(String(f), lang)),
  ].filter(Boolean) as string[]
}

/** The plan marked "Most popular": Pro whatever its name, else the second paid plan. */
export function popularPlanId(plans: Plan[]): string | null {
  const paid = plans.filter(p => Number(p.price_monthly) > 0).sort((a, b) => Number(a.price_monthly) - Number(b.price_monthly))
  return (paid.find(p => planCodeOf(p) === 'pro') || paid[1])?.id ?? null
}

/** Yearly saving vs 12 × monthly, in whole percent (0 when not cheaper). */
export function yearlySaving(plan: Plan): number {
  const m = Number(plan.price_monthly || 0)
  const y = Number(plan.price_yearly || 0)
  if (!(m > 0) || !(y > 0)) return 0
  const pct = Math.round((1 - y / (m * 12)) * 100)
  return pct > 0 ? pct : 0
}

/** A million numbers, people or sub-accounts stands for "no limit" (messages and contacts are shown as they are). */
const MANY = 1_000_000

/** Feature lines before "Show more". */
const SHORT = 9

export function PlanCard({ plan, cycle, isCurrent, isPopular, hasSub, onChoose, choosing, readOnly, requestOnly }: {
  plan: Plan
  cycle: 'monthly' | 'yearly'
  isCurrent: boolean
  isPopular: boolean
  hasSub: boolean
  /** Called with the billing cycle this plan is actually bought with. */
  onChoose: (cycle: 'monthly' | 'yearly') => void
  choosing?: boolean
  /** Show the plan without a buy button (team members, App Store subscribers). */
  readOnly?: boolean
  /**
   * Website checkout is off (Admin → Settings → Billing): the button is
   * "Request this plan" (onChoose opens the How-to-upgrade dialog), and a yearly
   * price no longer needs a Stripe price.
   */
  requestOnly?: boolean
}) {
  const { t, lang, locale } = useT(messages)
  // Yearly is only offered for plans that have a yearly price (and a yearly
  // Stripe price); others stay monthly and say so.
  const hasYearlyPrice = Number(plan.price_yearly) > 0 && (requestOnly || !!plan.stripe_price_id_yearly)
  const yearly = cycle === 'yearly' && hasYearlyPrice
  const monthlyOnly = cycle === 'yearly' && !hasYearlyPrice
  const price = yearly ? Number(plan.price_yearly) : Number(plan.price_monthly)
  const priceId = yearly ? plan.stripe_price_id_yearly : plan.stripe_price_id_monthly
  const features = planFeatures(plan, t, lang)
  const [all, setAll] = useState(false)
  const shown = all || features.length <= SHORT + 1 ? features : features.slice(0, SHORT)
  const saving = yearly ? yearlySaving(plan) : 0
  const currency = (plan.currency || 'USD').toUpperCase()
  const fmt = (n: number) => symbolOrder(new Intl.NumberFormat(locale, { style: 'currency', currency, maximumFractionDigits: n % 1 ? 2 : 0 }).format(n))

  return (
    <article className={cn(
      'relative flex flex-col rounded-panel bg-surface p-6 transition duration-200 hover:-translate-y-0.5 hover:shadow-card-hover',
      isCurrent ? 'border-2 border-brand-teal shadow-ring' : isPopular ? 'border-2 border-brand-teal/60 shadow-hero' : 'border border-line shadow-card',
    )}>
      {(isCurrent || isPopular) && (
        <span className="absolute -top-3 start-6">
          {isCurrent
            ? <Badge tone="brand" className="shadow-card">{t('yourPlan')}</Badge>
            : <span className="inline-flex items-center gap-1 rounded-full bg-brand-gradient px-3 py-1 text-xs font-semibold text-[#04282C] shadow-glow"><SparklesIcon className="h-3.5 w-3.5" aria-hidden="true" />{t('popular')}</span>}
        </span>
      )}
      <h3 className="text-lg font-bold text-ink">{localizePlanText(plan.name, lang)}</h3>
      {plan.description && <p className="mt-1 text-sm text-muted">{localizePlanText(plan.description, lang)}</p>}

      <div className="mt-5 flex items-end gap-1.5">
        {price === 0 ? (
          <span className="text-4xl font-bold text-ink">{t('free')}</span>
        ) : (
          <>
            <span className="text-4xl font-bold text-ink tabular" dir="ltr">{fmt(price)}</span>
            <span className="mb-1.5 text-sm text-muted">/ {yearly ? t('perYear') : t('perMonth')}</span>
          </>
        )}
      </div>
      <p className={cn('mt-1 h-5 text-xs', monthlyOnly ? 'text-muted' : 'text-success')}>{monthlyOnly && price > 0 ? t('monthlyOnly') : saving > 0 ? t('saving', { pct: saving }) : ''}</p>

      <ul className="mt-5 flex-1 space-y-2.5">
        {shown.map((f, i) => (
          <li key={i} className="flex items-start gap-2.5 text-sm text-body">
            <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-chip text-chip-ink"><CheckIcon className="h-3 w-3" aria-hidden="true" /></span>
            {f}
          </li>
        ))}
        {shown.length < features.length && (
          <li>
            <button type="button" onClick={() => setAll(true)} className="rounded text-sm font-medium text-link hover:text-link-hover">
              {t('showAllFeatures', { n: features.length - shown.length })}
            </button>
          </li>
        )}
      </ul>

      <div className="mt-6">
        {isCurrent ? (
          <Button variant="secondary" fullWidth disabled icon={CheckIcon}>{t('yourPlan')}</Button>
        ) : readOnly ? null : price === 0 ? (
          <Button variant="secondary" fullWidth disabled>{t('freePlan')}</Button>
        ) : requestOnly ? (
          <Button variant={isPopular ? 'primary' : 'dark'} fullWidth onClick={() => onChoose(yearly ? 'yearly' : 'monthly')} data-testid="request-plan">
            {t('requestPlan')}
          </Button>
        ) : !priceId ? (
          <Button variant="secondary" fullWidth disabled>{t('soon')}</Button>
        ) : (
          <Button variant={isPopular ? 'primary' : 'dark'} fullWidth loading={choosing} onClick={() => onChoose(yearly ? 'yearly' : 'monthly')}>
            {hasSub ? t('switchPlan') : t('startNow')}
          </Button>
        )}
      </div>
    </article>
  )
}
