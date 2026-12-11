import React, { useState } from 'react'
import { CreditCardIcon, LockClosedIcon, ShieldCheckIcon } from '@heroicons/react/24/outline'
import { useWhiteLabel } from '@/hooks/useWhiteLabel'
import { Button } from '@/components/ui'
import { cn } from '@/components/ui/utils'
import { MarketingPage, PageHero, Section } from '@/components/marketing/MarketingPage'
import { CtaBand, FaqList } from '@/components/marketing/Blocks'
import { CompareError, CompareGroups, CompareSkeleton, PlanHighlights } from '@/components/pricing/CompareGroups'
import { Cycle, PlanCards, hasYearly, maxYearlySaving, usePublicPlans, type PublicPlan } from '@/components/marketing/plans'
import { useSeo } from '@/components/seo/SeoContext'
import { offersFromPlans } from '@/lib/seo/head'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/public/pricing'
import { PageSeo } from '@/components/seo/PageSeo'
import { withSeo } from '@/lib/seo/server'

type Key = keyof typeof messages.en

const FAQS = [1, 2, 3, 4, 5, 6] as const

export default function PricingPage() {
  const { brandName } = useWhiteLabel()
  const name = brandName || 'WABEK'
  const { t, lang, dir, fmtNumber } = useT(messages)
  const [cycle, setCycle] = useState<Cycle>('monthly')
  const plans = usePublicPlans(useSeo().page?.plans as PublicPlan[] | null | undefined)
  const T = (key: Key) => t(key, { name })
  const yearly = hasYearly(plans.plans)
  const saving = maxYearlySaving(plans.plans)

  const toggle = yearly && (
    <div role="radiogroup" aria-label={T('billing')} className="mt-2 inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/[0.06] p-1">
      {(['monthly', 'yearly'] as Cycle[]).map(c => (
        <button
          key={c}
          type="button"
          role="radio"
          aria-checked={cycle === c}
          onClick={() => setCycle(c)}
          className={cn(
            'inline-flex h-10 items-center gap-2 rounded-full px-5 text-sm font-semibold transition-colors',
            cycle === c ? 'bg-[#EAF7F5] text-[#04282C]' : 'text-deep-muted hover:text-white',
          )}
        >
          {c === 'monthly' ? T('monthly') : T('annual')}
          {c === 'yearly' && saving > 0 && (
            <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-bold', cycle === c ? 'bg-brand-gradient text-[#04282C]' : 'bg-brand-green/20 text-brand-green')}>
              {t('save', { n: fmtNumber(saving) })}
            </span>
          )}
        </button>
      ))}
    </div>
  )

  return (
    <>
      <PageSeo
        title={T('title')}
        description={T('subtitle')}
        crumbs={[{ name: T('pricing'), path: '/pricing' }]}
        faq={FAQS.map(n => ({ q: T(`faq${n}_q`), a: T(`faq${n}_a`) }))}
        offers={plans.loading ? undefined : offersFromPlans(plans.plans)}
      />
      <MarketingPage
        active="/pricing"
        lang={lang}
        dir={dir}
        hero={<PageHero eyebrow={T('pricing')} title={T('title')} subtitle={T('subtitle')} className="pb-28 sm:pb-32">{toggle}</PageHero>}
      >
        <section aria-labelledby="plans-heading" className="relative mx-auto -mt-20 max-w-[1280px] px-4 sm:px-8">
          <h2 id="plans-heading" className="sr-only">{T('plans_heading')}</h2>
          <PlanCards
            {...plans}
            onRetry={plans.reload}
            cycle={cycle}
            notes
            labels={{ ctaFree: T('get_started') }}
            extra={plans.isFallback ? undefined : (_p, i, featured) => <PlanHighlights plans={plans.plans} index={i} featured={featured} />}
          />
          <ul className="mt-8 flex flex-wrap items-center justify-center gap-x-8 gap-y-3 text-sm text-muted">
            <li className="inline-flex items-center gap-2"><ShieldCheckIcon className="h-5 w-5 text-brand-ink" aria-hidden="true" />{T('free_plan')}</li>
            <li className="inline-flex items-center gap-2"><CreditCardIcon className="h-5 w-5 text-brand-ink" aria-hidden="true" />{T('no_card')}</li>
            <li className="inline-flex items-center gap-2"><LockClosedIcon className="h-5 w-5 text-brand-ink" aria-hidden="true" />{T('stripe')}</li>
          </ul>
        </section>

        {/* Limits and features from the live plan columns (lib/pricing/compare.ts) */}
        {(plans.loading || plans.loadFailed || (!plans.isFallback && plans.plans.length > 0)) && (
          <Section id="compare" title={T('compare_plans')} subtitle={T('compare_sub')} className="scroll-mt-20">
            {plans.loading ? <CompareSkeleton />
              : plans.loadFailed ? <CompareError onRetry={plans.reload} />
              : <CompareGroups plans={plans.plans} caption={T('compare_plans')} />}
          </Section>
        )}

        <Section title={T('faq_title')} subtitle={T('faq_sub')} narrow>
          <FaqList items={FAQS.map(n => ({ q: T(`faq${n}_q`), a: T(`faq${n}_a`) }))} />
        </Section>

        <CtaBand
          title={T('cta_title')}
          subtitle={T('cta_sub')}
          note={`${T('free_plan')} · ${T('no_card')}`}
          actions={
            <>
              <Button href="/auth/register" size="xl" className="rounded-2xl px-8 text-lg font-bold">{T('get_started')}</Button>
              <Button href="/support#contact" variant="on-deep-ghost" size="xl" className="rounded-2xl px-7">{T('contact')}</Button>
            </>
          }
        />
      </MarketingPage>
    </>
  )
}

export const getServerSideProps = withSeo({ plans: true })
