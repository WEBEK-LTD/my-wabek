import React from 'react'
import Link from 'next/link'
import Head from 'next/head'
import { APP_STORE_ID, APP_STORE_URL, PLAY_STORE_URL } from '@/lib/app-stores'
import type { GetServerSideProps } from 'next'
import {
  ArrowLeftIcon, ArrowsRightLeftIcon, CalendarDaysIcon, ChatBubbleLeftRightIcon, CheckCircleIcon, ClipboardDocumentCheckIcon,
  ShoppingBagIcon, SparklesIcon, StarIcon,
  UserPlusIcon, QrCodeIcon, ArrowUpTrayIcon, RocketLaunchIcon,
} from '@heroicons/react/24/outline'
import { useWhiteLabel } from '@/hooks/useWhiteLabel'
import { Button, Logo } from '@/components/ui'
import { MarketingPage, Section } from '@/components/marketing/MarketingPage'
import { CtaBand, FaqList, FeatureRow, IconTile, LogoStrip, MiniUiCard, StatsBand } from '@/components/marketing/Blocks'
import { ProductPreview } from '@/components/marketing/ProductPreview'
import { StoreBadges } from '@/components/marketing/StoreBadges'
import { PlanCards, UpgradeNote, usePublicPlans, type PublicPlan } from '@/components/marketing/plans'
import { useSeo } from '@/components/seo/SeoContext'
import { offersFromPlans } from '@/lib/seo/head'
import { featureFaqAnswer, num } from '@/components/marketing/plans'
import { IntegrationLogo, IntegrationLogoKey } from '@/components/marketing/IntegrationLogo'
import HeroIllustration from '@/components/HeroIllustration'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/public/home'
import { PageSeo } from '@/components/seo/PageSeo'
import { withSeo } from '@/lib/seo/server'
import { YallappPartner } from '@/components/marketing/YallappPartner'
import { GROUP_STYLE } from '@/components/marketing/FeatureGroupIcons'
import { HOME_PILLARS, docsPath, type GroupDocs } from '@/lib/marketing/pillars'

type Key = keyof typeof messages.en

// Integrations that exist today (see /integrations), with their official logos.
const PARTNERS: { name: string; logo: IntegrationLogoKey }[] = [
  { name: 'Wix', logo: 'wix' },
  { name: 'WordPress', logo: 'wordpress' },
  { name: 'WooCommerce', logo: 'woocommerce' },
  { name: 'WHMCS', logo: 'whmcs' },
  { name: 'Zapier', logo: 'zapier' },
  { name: 'Meta Cloud API', logo: 'meta' },
  { name: 'Stripe billing', logo: 'stripe' },
  { name: 'REST API', logo: 'api' },
]

/** Section headings wrap in balanced lines (no lone last word). */
const bal = (s: string) => <span className="block text-balance">{s}</span>

/** Splits "Sara · Sales" into name and role. */
const person = (s: string) => {
  const [name, ...role] = s.split(' · ')
  return { label: name, sub: role.join(' · ') || undefined }
}

/** Illustrative API request/response, drawn as a code window (always LTR). */
function ApiSnippet() {
  const k = (s: string) => <span className="text-[#5FD6D0]">&quot;{s}&quot;</span>
  const v = (s: string) => <span className="text-[#A6E89A]">&quot;{s}&quot;</span>
  const p = 'text-[#6F9995]'
  return (
    <div dir="ltr" className="w-full max-w-[440px] overflow-hidden rounded-card bg-[#071C1F] text-start font-mono text-[12.5px] leading-[1.75] text-[#D7ECEA] shadow-hero ring-1 ring-white/10 transition-transform duration-300 group-hover:-translate-y-1">
      <div className="flex items-center gap-3 border-b border-white/[0.08] bg-white/[0.03] px-4 py-2.5">
        <span aria-hidden="true" className="flex gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-[#FF5F57]" />
          <span className="h-2.5 w-2.5 rounded-full bg-[#FEBC2E]" />
          <span className="h-2.5 w-2.5 rounded-full bg-[#28C840]" />
        </span>
        <span className="text-[11px] text-[#8FB3AF]">send-message.sh</span>
      </div>
      <div className="px-4 py-4 sm:px-5">
        <p>
          <span className="me-2 rounded-md bg-brand-teal/20 px-1.5 py-0.5 text-[11px] font-semibold text-[#5FD6D0]">POST</span>
          <span>/api/v1/send</span>
        </p>
        <pre className="mt-2 whitespace-pre-wrap break-all font-mono"><span className={p}>{'{'}</span>{'\n'}
{'  '}{k('to')}<span className={p}>: </span>{v('+20100…')}<span className={p}>,</span>{'\n'}
{'  '}{k('template')}<span className={p}>: </span>{v('order_update')}<span className={p}>,</span>{'\n'}
{'  '}{k('language')}<span className={p}>: </span>{v('ar')}{'\n'}
<span className={p}>{'}'}</span></pre>
      </div>
      <div className="border-t border-white/[0.08] bg-white/[0.03] px-4 py-3 sm:px-5">
        <p className="mb-1 flex items-center gap-2 text-[11px]">
          <span className="rounded-full bg-[#28C840]/15 px-2 py-0.5 font-semibold text-[#7BE38A]">200 OK</span>
          <span className="text-[#8FB3AF]">42 ms</span>
        </p>
        <pre className="whitespace-pre-wrap break-all font-mono"><span className={p}>{'{ '}</span>{k('id')}<span className={p}>: </span>{v('msg_8f2c…')}<span className={p}>, </span>{k('status')}<span className={p}>: </span>{v('queued')}<span className={p}>{' }'}</span></pre>
      </div>
    </div>
  )
}

const STEPS = [1, 2, 3, 4] as const
const STEP_ICONS: Record<(typeof STEPS)[number], React.ElementType> = { 1: UserPlusIcon, 2: QrCodeIcon, 3: ArrowUpTrayIcon, 4: RocketLaunchIcon }
const FAQ = [1, 2, 3, 4, 5, 6, 7, 8] as const

const INTEGRATIONS: { logo: IntegrationLogoKey; name: string; bk: Key; dk: Key }[] = [
  { logo: 'wix', name: 'Wix', bk: 'integ_official', dk: 'integ_wix_desc' },
  { logo: 'wordpress', name: 'WordPress', bk: 'integ_plugin', dk: 'integ_wp_desc' },
  { logo: 'zapier', name: 'Zapier', bk: 'integ_nocode', dk: 'integ_zapier_desc' },
  { logo: 'whmcs', name: 'WHMCS', bk: 'integ_module', dk: 'integ_whmcs_desc' },
  { logo: 'meta', name: 'Meta Cloud API', bk: 'integ_official_api', dk: 'integ_meta_desc' },
  { logo: 'api', name: 'REST API', bk: 'integ_developer', dk: 'integ_api_desc' },
]

export default function HomePage({ docs = {} }: { docs?: GroupDocs }) {
  const { brandName, customLogo } = useWhiteLabel()
  const name = brandName || 'WABEK'
  const { t, lang, dir, locale } = useT(messages)
  const plans = usePublicPlans(useSeo().page?.plans as PublicPlan[] | null | undefined)
  const hasFreePlan = plans.isFallback || plans.plans.some(p => num(p.price_monthly) === 0)
  // White-label answer from the live plans (which plans have allow_white_label).
  const faqAnswer = (n: number) => n === 6
    ? featureFaqAnswer(plans, 'allow_white_label', locale, {
        some: names => t('faq6_a', { plans: names }),
        generic: () => t('faq6_a_generic'),
        none: () => t('faq6_a_none'),
      })
    : n === 8
      // More channels: answer from the live plans (allow_omnichannel).
      ? featureFaqAnswer(plans, 'allow_omnichannel', locale, {
          some: names => t('faq8_a', { plans: names }),
          generic: () => t('faq8_a_generic'),
          none: () => t('faq8_a_none'),
        })
      : t(`faq${n}_a` as Key)
  // The apps are WABEK-branded: no app pillar or app section on a white-label domain.
  const pillars = HOME_PILLARS.filter(p => !(brandName && p.id === 'mobile'))
  const faq = FAQ.map(n => ({ q: t(`faq${n}_q` as Key, { name }), a: faqAnswer(n) }))

  const arrow = <ArrowLeftIcon className="h-4 w-4 ltr:rotate-180" aria-hidden="true" />
  const more = (href: string, label: string) => (
    <div className="mt-8 flex justify-center">
      <Link href={href} className="inline-flex items-center gap-1.5 text-[15px] font-semibold">{label} {arrow}</Link>
    </div>
  )

  const hero = (
    <>
      <section className="relative mx-auto flex max-w-[1280px] flex-col items-center gap-6 px-4 pt-12 text-center sm:gap-[26px] sm:px-8 sm:pt-[70px]">
        <Logo src={customLogo} name={brandName} size={110} wordmark={false} hiRes glow decorative />
        <span className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/[0.06] px-3.5 py-1.5 text-[13px] font-medium text-deep-muted">
          <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-brand-green" />
          {t('hero_badge')}
        </span>
        <h1 className="max-w-[1000px] text-[38px] font-bold leading-[1.2] tracking-[-0.5px] text-deep-ink sm:text-[56px] lg:text-[72px] lg:leading-[1.15] lg:tracking-[-1px] rtl:leading-[1.45] rtl:tracking-normal rtl:lg:leading-[1.4] rtl:lg:tracking-normal">
          {t('hero_title1')}{' '}<br />{t('hero_title2')} <span className="text-gradient">{t('hero_title3')}</span>
        </h1>
        <p className="max-w-[640px] text-[17px] font-light leading-[1.8] text-deep-muted sm:text-xl">{t('hero_sub')}</p>
        <div className="flex flex-wrap justify-center gap-3">
          <Button href="/auth/register" size="xl" className="rounded-2xl px-8 text-[17px] font-bold shadow-glow">
            {t('hero_cta1')}
          </Button>
          <Button href="/features" variant="on-deep-ghost" size="xl" className="rounded-2xl px-[30px] text-[17px]">
            {t('hero_cta2')}
          </Button>
        </div>
        <StoreBadges lang={lang} tone="deep" />
        <p className="text-[13px] text-deep-muted">
          {t('hero_note')} <Link href="/docs" className="font-semibold text-deep-ink underline-offset-4 hover:underline">{t('mk_read_docs')}</Link>
        </p>
      </section>
      <ProductPreview />
    </>
  )

  return (
    <>
      <PageSeo
        home
        absoluteTitle={t('meta_title', { name })}
        description={t('meta_description')}
        faq={faq}
        offers={plans.loading ? undefined : offersFromPlans(plans.plans)}
        mobileApps={brandName ? undefined : [{ os: 'iOS', url: APP_STORE_URL }, { os: 'Android', url: PLAY_STORE_URL }]}
      />

      {/* Safari on iPhone shows its "Open in the App Store" banner. */}
      {!brandName && <Head><meta key="apple-itunes-app" name="apple-itunes-app" content={`app-id=${APP_STORE_ID}`} /></Head>}

      <MarketingPage active="/" lang={lang} dir={dir} hero={hero} rings>
        {/* Hero cards (campaign, inbox, auto-reply, chat) */}
        <HeroIllustration />

        {/* Product facts (no usage figures) */}
        <StatsBand
          label={t('stats_label')}
          locale={locale}
          items={[
            { value: 4, label: t('stat1'), duration: 1200 },
            { value: 0, display: 'Cloud API + QR', label: t('stat2') },
            ...(hasFreePlan ? [{ value: 0, display: '$0', label: t('stat3') }] : []),
            { value: 0, display: 'REST API', label: t('stat4') },
          ]}
        />

        {/* Integrations */}
        <LogoStrip
          title={t('partners_title')}
          items={PARTNERS.map(p => ({ name: p.name, logo: <IntegrationLogo logo={p.logo} size="xs" eager /> }))}
        />

        {/* Official partner: Yallapp */}
        <YallappPartner />

        {/* Product rows */}
        <Section title={bal(t('mk_home_h1'))} subtitle={bal(t('mk_home_sub'))} className="pt-20 sm:pt-24">
          <div id="product" className="flex scroll-mt-24 flex-col gap-20">
            <FeatureRow
              kicker={t('mk_row1_k')}
              title={t('mk_row1_t')}
              description={t('mk_row1_d')}
              points={[t('mk_row1_p1'), t('mk_row1_p2'), t('mk_row1_p3')]}
              panel="linear-gradient(150deg, #0E6C72, #04282C)"
              visual={
                <MiniUiCard
                  title={t('mk_row1_mock')}
                  tag={t('mk_row1_tag')}
                  note={t('mk_illustrative')}
                  rows={[
                    { avatar: '/brand/people/sara.jpg', status: 'online', ...person(t('mk_row1_m1')), value: t('mk_row1_v1'), bar: 26 },
                    { avatar: '/brand/people/karim.jpg', status: 'online', ...person(t('mk_row1_m2')), value: t('mk_row1_v2'), bar: 16 },
                    { icon: SparklesIcon, iconTone: 'violet', label: t('mk_row1_m3'), value: t('mk_row1_v3'), bar: 58 },
                  ]}
                />
              }
            />
            <FeatureRow
              reverse
              kicker={t('mk_row2_k')}
              title={t('mk_row2_t')}
              description={t('mk_row2_d')}
              points={[t('mk_row2_p1'), t('mk_row2_p2'), t('mk_row2_p3')]}
              panel="linear-gradient(150deg, #1D6B4A, #0B3B2E)"
              visual={
                <MiniUiCard
                  title={t('mk_row2_mock')}
                  tag={t('mk_row2_tag')}
                  note={t('mk_illustrative')}
                  rows={[
                    { icon: CheckCircleIcon, iconTone: 'success', label: t('mk_row2_m1'), value: '412', bar: 94 },
                    { icon: ArrowsRightLeftIcon, iconTone: 'violet', label: t('mk_row2_m2'), value: '27', bar: 6 },
                    { icon: StarIcon, iconTone: 'warning', label: t('mk_row2_m3'), value: '4.8 / 5', bar: 96 },
                  ]}
                />
              }
            />
            <FeatureRow
              kicker={t('mk_row3_k')}
              title={t('mk_row3_t')}
              description={t('mk_row3_d')}
              points={[t('mk_row3_p1'), t('mk_row3_p2'), t('mk_row3_p3')]}
              panel="linear-gradient(150deg, #12B5BE, #1D6B4A)"
              action={<Button href="/docs" variant="secondary" iconEnd={ArrowLeftIcon} className="ltr:[&_svg]:rotate-180">{t('mk_read_docs')}</Button>}
              visual={<ApiSnippet />}
            />
          </div>
        </Section>

        {/* Platform pillars → /features sections and their guides */}
        <Section id="features" eyebrow={t('pillars_eyebrow')} title={bal(t('pillars_title'))} subtitle={bal(t('pillars_sub'))} className="scroll-mt-24 pt-8">
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {pillars.map(p => {
              const style = GROUP_STYLE[p.group]
              const slug = docs[p.group]
              const link = 'inline-flex items-center gap-1 text-sm font-semibold'
              return (
                <li key={p.id} className="group flex flex-col gap-3 rounded-card border border-line bg-surface p-5 shadow-card transition-[transform,box-shadow] duration-200 hover:-translate-y-1 hover:shadow-card-hover sm:p-6">
                  <IconTile icon={style.icon} tone={style.tone} />
                  <h3 className="text-[17px] font-semibold text-ink">{t(`pl_${p.id}_t` as Key)}</h3>
                  <p className="text-[14.5px] leading-[1.8] text-body">{t(`pl_${p.id}_d` as Key)}</p>
                  <div className="mt-auto flex flex-wrap items-center gap-x-4 gap-y-1 pt-1">
                    <Link href={`/features#${p.group}`} className={link}>{t('pl_explore')} {arrow}</Link>
                    {p.id === 'mobile'
                      ? <a href="#app" className={link}>{t('pl_app')}</a>
                      : slug && <Link href={docsPath(lang, slug)} className={link}>{t('pl_guide')}</Link>}
                  </div>
                </li>
              )
            })}
          </ul>
          {more('/features', t('features_link'))}
        </Section>

        {/* Steps */}
        <Section title={bal(t('steps_title'))} subtitle={bal(t('steps_subtitle'))} className="pt-4">
          <ol className="relative grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {STEPS.map(n => (
              <li key={n} className="group relative flex flex-col gap-4 rounded-card border border-line bg-surface p-6 shadow-card transition-[transform,box-shadow] duration-200 hover:-translate-y-1 hover:shadow-card-hover">
                {/* Step number in the brand gradient, and the step's icon */}
                <div className="flex items-start justify-between gap-3">
                  <span dir="ltr" className="tabular text-[44px] font-extrabold leading-none tracking-tight text-gradient">{String(n).padStart(2, '0')}</span>
                  <IconTile icon={STEP_ICONS[n]} />
                </div>
                <span aria-hidden="true" className="h-px w-full bg-gradient-to-r from-brand-teal/40 via-brand-green/30 to-transparent rtl:bg-gradient-to-l" />
                <h3 className="text-lg font-semibold text-ink">{t(`step${n}_title`)}</h3>
                <p className="-mt-2 text-sm leading-[1.8] text-body">{t(`step${n}_desc`)}</p>
              </li>
            ))}
          </ol>
        </Section>

        {/* Integrations */}
        <Section title={bal(t('integrations_title'))} subtitle={bal(t('integrations_subtitle'))} className="pt-4">
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {INTEGRATIONS.map(i => (
              <li key={i.name} className="flex flex-col gap-4 rounded-card border border-line bg-surface p-6 shadow-card transition-[transform,box-shadow] duration-200 hover:-translate-y-1 hover:shadow-card-hover">
                <div className="flex items-center gap-3">
                  <IntegrationLogo logo={i.logo} />
                  <div className="min-w-0">
                    <span className="mb-1 inline-flex rounded-full bg-chip px-2.5 py-0.5 text-[11px] font-semibold text-chip-ink">{t(i.bk)}</span>
                    <h3 className="text-[17px] font-semibold text-ink" dir="ltr">{i.name}</h3>
                  </div>
                </div>
                <p className="text-[15px] leading-[1.85] text-body">{t(i.dk)}</p>
              </li>
            ))}
          </ul>
          {more('/integrations', t('integrations_link'))}
        </Section>

        {/* Mobile app (WABEK-branded apps: hidden on white-label domains) */}
        {!brandName && (
          <Section id="app" className="scroll-mt-24 pt-4">
            <FeatureRow
              kicker={t('app_k')}
              title={t('app_t')}
              description={t('app_d')}
              points={[t('app_p1'), t('app_p2'), t('app_p3'), t('app_p4')]}
              panel="linear-gradient(150deg, #0E6C72, #1D6B4A)"
              action={<StoreBadges lang={lang} tone="light" align="start" />}
              visual={
                <MiniUiCard
                  title={t('app_mock')}
                  tag={t('app_tag')}
                  note={t('mk_illustrative')}
                  rows={[
                    { icon: ChatBubbleLeftRightIcon, iconTone: 'brand', label: t('app_m1'), value: '6' },
                    { icon: ClipboardDocumentCheckIcon, iconTone: 'violet', label: t('app_m2'), value: '4' },
                    { icon: ShoppingBagIcon, iconTone: 'warning', label: t('app_m3'), value: '3' },
                    { icon: CalendarDaysIcon, iconTone: 'success', label: t('app_m4'), value: '5' },
                  ]}
                />
              }
            />
          </Section>
        )}

        {/* Pricing */}
        <Section id="pricing" eyebrow={t('mk_pricing_title')} title={bal(t('pricing_title'))} subtitle={bal(t('pricing_subtitle'))} className="scroll-mt-24">
          <PlanCards {...plans} onRetry={plans.reload} maxFeatures={4} />
          <p className="mt-6 flex justify-center text-center text-sm text-muted"><UpgradeNote /></p>
          {more('/pricing', t('pricing_link'))}
        </Section>

        {/* FAQ */}
        <Section title={bal(t('faq_title'))} narrow>
          <FaqList items={faq} />
        </Section>

        <CtaBand
          eyebrow={t('mk_cta_title')}
          title={t('cta_title')}
          subtitle={t('cta_subtitle', { name })}
          note={t('cta_note')}
          actions={
            <>
              <Button href="/auth/register" size="xl" className="rounded-2xl px-[34px] text-lg font-bold">{t('cta_btn')}</Button>
              <Button href="/pricing" variant="on-deep-ghost" size="xl" className="rounded-2xl px-7">{t('pricing_link')}</Button>
            </>
          }
        />
      </MarketingPage>
    </>
  )
}

const seo = withSeo({ plans: true })

export const getServerSideProps: GetServerSideProps = async ctx => {
  const base = await seo(ctx)
  if (!('props' in base)) return base
  const { resolveGroupDocs } = await import('@/lib/marketing/docs-links')
  return { props: { ...(await base.props), docs: resolveGroupDocs() } }
}
