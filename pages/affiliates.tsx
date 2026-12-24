import { useQuery } from 'react-query'
import axios from 'axios'
import {
  BanknotesIcon, ClockIcon, CursorArrowRaysIcon, LinkIcon, PercentBadgeIcon, ReceiptPercentIcon, ShieldCheckIcon, UserPlusIcon, WalletIcon,
} from '@heroicons/react/24/outline'
import { Button, Skeleton } from '@/components/ui'
import { MarketingPage, PageHero, Section } from '@/components/marketing/MarketingPage'
import { CheckItem, CtaBand, FaqList, IconTile } from '@/components/marketing/Blocks'
import { PageSeo } from '@/components/seo/PageSeo'
import { withSeo } from '@/lib/seo/server'
import { useT } from '@/lib/i18n-local'
import { useMoney } from '@/components/platform-growth/affiliates/money'
import type { Terms } from '@/components/platform-growth/affiliates/types'
import messages from '@/locales/public/affiliates'
import dash from '@/locales/dashboard/platform-growth/affiliate'

const JOIN = '/auth/register?redirect=%2Fdashboard%2Faffiliate'
const SIGN_IN = '/auth/login?redirect=%2Fdashboard%2Faffiliate'

// Public page of the affiliate program (#116). The terms shown are read live
// from the program settings — nothing here is a made-up figure.
export default function AffiliatesPage() {
  const { t, lang, dir, fmtNumber } = useT(messages)
  const { t: td } = useT(dash)
  const money = useMoney()
  const { data, isLoading, isError } = useQuery<{ program: Terms }>('pg-affiliate-program', () => axios.get('/api/platform-growth/affiliates/program').then(r => r.data), { staleTime: 60_000 })
  const p = data?.program
  const open = p?.enabled !== false

  const actions = (
    <>
      <Button href={JOIN} size="lg" icon={UserPlusIcon} className="rounded-[14px] px-7 shadow-glow" disabled={!open}>{t('cta_join')}</Button>
      <Button href={SIGN_IN} variant="on-deep-ghost" size="lg" className="rounded-[14px] px-7">{t('cta_signin')}</Button>
    </>
  )

  const terms: { icon: React.ElementType; label: string; value: string }[] = p ? [
    { icon: PercentBadgeIcon, label: t('t_rate'), value: `${fmtNumber(p.base_rate_pct)}%` },
    { icon: ReceiptPercentIcon, label: t('t_recurring'), value: p.recurring_months < 0 ? t('t_lifetime') : t('t_months', { n: fmtNumber(p.recurring_months) }) },
    { icon: CursorArrowRaysIcon, label: t('t_cookie'), value: t('t_days', { n: fmtNumber(p.cookie_days) }) },
    { icon: ClockIcon, label: t('t_hold'), value: t('t_days', { n: fmtNumber(p.hold_days) }) },
    { icon: WalletIcon, label: t('t_min'), value: money(p.min_payout, 'USD') },
    { icon: BanknotesIcon, label: t('t_methods'), value: p.payout_methods.map(m => `\u2068${td(`method_${m}` as keyof typeof dash.en)}\u2069`).join(' · ') },
  ] : []

  return (
    <>
      <PageSeo title={t('seo_title')} description={t('seo_desc')} crumbs={[{ name: t('eyebrow'), path: '/affiliates' }]} />
      <MarketingPage active="/affiliates" lang={lang} dir={dir}
        hero={<PageHero eyebrow={t('eyebrow')} title={t('title')} subtitle={t('subtitle')} actions={actions}>
          {p && !p.enabled && <p className="mx-auto mt-4 w-fit rounded-full bg-white/10 px-4 py-1.5 text-sm text-deep-ink">{t('closed')}</p>}
        </PageHero>}>

        <Section className="pt-14 sm:pt-16" eyebrow={t('terms_eyebrow')} title={t('terms_title')} subtitle={t('terms_note')}>
          {isLoading ? (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-label={t('loading_terms')} aria-busy="true">
              {[0, 1, 2, 3, 4, 5].map(i => <Skeleton key={i} className="h-28 rounded-card" />)}
            </div>
          ) : isError || !p ? (
            <p role="alert" className="rounded-card border border-line bg-surface p-6 text-center text-sm text-muted">{t('terms_error')}</p>
          ) : (
            <>
              <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {terms.map(x => (
                  <li key={x.label} className="flex items-start gap-4 rounded-card border border-line bg-surface p-5 shadow-card">
                    <IconTile icon={x.icon} />
                    <div className="min-w-0">
                      <p className="text-sm text-muted">{x.label}</p>
                      <p className="mt-1 text-xl font-bold text-ink">{x.value}</p>
                    </div>
                  </li>
                ))}
              </ul>
              {p.tiers.length > 0 && (
                <div className="mt-5 rounded-card border border-line bg-surface p-5 shadow-card">
                  <p className="font-semibold text-ink">{t('t_tiers')}</p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {p.tiers.map(tier => (
                      <span key={tier.min_paid} className="rounded-full bg-chip px-3 py-1.5 text-sm font-semibold text-chip-ink">{t('t_tier', { rate: fmtNumber(tier.rate_pct), n: fmtNumber(tier.min_paid) })}</span>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </Section>

        <Section eyebrow={t('how_eyebrow')} title={t('how_title')}>
          <ol className="grid gap-4 md:grid-cols-3">
            {([['step1', UserPlusIcon], ['step2', LinkIcon], ['step3', BanknotesIcon]] as const).map(([k, Icon], i) => (
              <li key={k} className="relative rounded-card border border-line bg-surface p-6 shadow-card">
                <span className="absolute end-5 top-5 text-4xl font-black text-line" aria-hidden="true">{fmtNumber(i + 1)}</span>
                <IconTile icon={Icon} tone={i === 1 ? 'violet' : i === 2 ? 'success' : 'brand'} />
                <h3 className="mt-4 text-lg font-bold text-ink">{t(`${k}_title`)}</h3>
                <p className="mt-2 text-sm leading-relaxed text-muted">{t(`${k}_desc`)}</p>
              </li>
            ))}
          </ol>
        </Section>

        <Section eyebrow={t('rules_eyebrow')} title={t('rules_title')} narrow>
          <div className="rounded-card border border-line bg-surface p-6 shadow-card">
            <div className="mb-4 flex items-center gap-3"><IconTile icon={ShieldCheckIcon} tone="warning" /></div>
            <ul className="flex flex-col gap-3">
              {(['rule_self', 'rule_refund', 'rule_reseller', 'rule_review', 'rule_manual'] as const).map(k => <CheckItem key={k}>{t(k)}</CheckItem>)}
            </ul>
          </div>
        </Section>

        <Section title={t('faq_title')} narrow>
          <FaqList items={([1, 2, 3, 4] as const).map(n => ({ q: t(`faq${n}_q`), a: t(`faq${n}_a`) }))} />
        </Section>

        <CtaBand title={t('final_title')} subtitle={t('final_sub')}
          actions={<Button href={JOIN} size="xl" className="rounded-2xl px-8 text-lg font-bold" disabled={!open}>{t('cta_join')}</Button>} />
      </MarketingPage>
    </>
  )
}

export const getServerSideProps = withSeo()
