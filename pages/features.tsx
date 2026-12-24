import React from 'react'
import Link from 'next/link'
import type { GetServerSideProps } from 'next'
import { ArrowRightIcon, CheckIcon } from '@heroicons/react/24/outline'
import { Button } from '@/components/ui'
import { MarketingPage, PageHero } from '@/components/marketing/MarketingPage'
import { CtaBand, IconTile } from '@/components/marketing/Blocks'
import { GROUP_STYLE } from '@/components/marketing/FeatureGroupIcons'
import { StoreBadges } from '@/components/marketing/StoreBadges'
import { usePublicPlans, type PublicPlan } from '@/components/marketing/plans'
import { useSeo } from '@/components/seo/SeoContext'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/public/features'
import { PageSeo } from '@/components/seo/PageSeo'
import { withSeo } from '@/lib/seo/server'
import { FEATURE_GROUPS, availableOn, docsPath, type GroupDocs } from '@/lib/marketing/pillars'

type Key = keyof typeof messages.en
interface Props { docs?: GroupDocs }

export default function FeaturesPage({ docs = {} }: Props) {
  const { t, lang, dir, locale } = useT(messages)
  const plans = usePublicPlans(useSeo().page?.plans as PublicPlan[] | null | undefined)
  // Plan hints only from the live plan rows (never from the fallback catalogue).
  const live = !plans.loading && !plans.isFallback ? plans.plans : []
  const list = (names: string[]) => {
    try { return new Intl.ListFormat(locale, { style: 'long', type: 'conjunction' }).format(names) } catch { return names.join(', ') }
  }
  const hint = (gates?: string[]) => {
    const a = availableOn(live, gates)
    if (!a) return null
    return a === 'all' ? t('feat_all_plans') : t('feat_available', { plans: list(a) })
  }
  const anyHint = live.length > 0 && FEATURE_GROUPS.some(g => g.features.some(f => availableOn(live, f.gates)))

  const navLink = (id: string, className: string) => (
    <a key={id} href={`#${id}`} className={className}>{t(`g_${id}_t` as Key)}</a>
  )

  return (
    <>
      <PageSeo title={t('feat_title')} description={t('feat_subtitle')} crumbs={[{ name: t('pub_product'), path: '/features' }]} />
      <MarketingPage
        active="/features"
        lang={lang}
        dir={dir}
        hero={
          <PageHero
            eyebrow={t('hero_eyebrow')}
            title={t('feat_title')}
            subtitle={t('feat_subtitle')}
            actions={
              <>
                <Button href="/auth/register" size="lg" className="rounded-[14px] px-7 shadow-glow">{t('pub_start_free')}</Button>
                <Button href="/pricing" variant="on-deep-ghost" size="lg" className="rounded-[14px] px-7">{t('mk_view_pricing')}</Button>
              </>
            }
          />
        }
      >
        <div className="mx-auto grid w-full max-w-[1280px] gap-8 px-4 pb-16 pt-10 sm:px-8 sm:pb-20 lg:grid-cols-[230px_minmax(0,1fr)] lg:gap-12 lg:pt-16">
          {/* Area navigation: chips below lg, sticky list beside the content on desktop */}
          <aside>
            <nav aria-label={t('feat_nav')} className="lg:hidden">
              <p className="mb-3 text-xs font-semibold text-muted">{t('feat_nav')}</p>
              <ul className="flex flex-wrap gap-2">
                {FEATURE_GROUPS.map(g => (
                  <li key={g.id}>
                    {navLink(g.id, 'inline-flex h-9 items-center rounded-full border border-line bg-surface px-3.5 text-[13px] font-medium text-body transition-colors hover:border-line-strong hover:text-ink')}
                  </li>
                ))}
              </ul>
            </nav>
            <nav aria-label={t('feat_nav')} className="sticky top-24 hidden max-h-[calc(100vh-7rem)] overflow-y-auto lg:block">
              <p className="mb-3 px-3 text-xs font-semibold text-muted">{t('feat_nav')}</p>
              <ul className="flex flex-col gap-0.5">
                {FEATURE_GROUPS.map(g => {
                  const Icon = GROUP_STYLE[g.id].icon
                  return (
                    <li key={g.id}>
                      <a href={`#${g.id}`} className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-body transition-colors hover:bg-surface-2 hover:text-ink">
                        <Icon className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
                        <span className="min-w-0">{t(`g_${g.id}_t` as Key)}</span>
                      </a>
                    </li>
                  )
                })}
              </ul>
            </nav>
          </aside>

          <div className="flex min-w-0 flex-col gap-16 sm:gap-20">
            {FEATURE_GROUPS.map(g => {
              const style = GROUP_STYLE[g.id]
              const slug = docs[g.id]
              return (
                <section key={g.id} id={g.id} aria-labelledby={`${g.id}-title`} className="scroll-mt-24">
                  <header className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
                    <div className="flex items-start gap-4">
                      <IconTile icon={style.icon} tone={style.tone} size="lg" />
                      <div className="flex min-w-0 flex-col gap-1.5">
                        <h2 id={`${g.id}-title`} className="text-2xl font-bold leading-[1.3] text-ink sm:text-[28px]">{t(`g_${g.id}_t` as Key)}</h2>
                        <p className="max-w-2xl text-[15px] leading-[1.8] text-body">{t(`g_${g.id}_d` as Key)}</p>
                      </div>
                    </div>
                    {slug && (
                      <Link href={docsPath(lang, slug)} className="inline-flex shrink-0 items-center gap-1.5 text-sm font-semibold sm:pb-1">
                        {t('feat_docs')}
                        <ArrowRightIcon className="h-4 w-4 rtl:-scale-x-100" aria-hidden="true" />
                      </Link>
                    )}
                  </header>
                  <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                    {g.features.map(f => {
                      const h = hint(f.gates)
                      return (
                        <li key={f.id} className="flex flex-col gap-3 rounded-card border border-line bg-surface p-5 shadow-card transition-[border-color,box-shadow] duration-200 hover:border-line-strong hover:shadow-card-hover sm:p-6">
                          <h3 className="flex items-start gap-2 text-[16px] font-semibold leading-snug text-ink">
                            <span aria-hidden="true" className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-chip text-chip-ink">
                              <CheckIcon className="h-3.5 w-3.5" strokeWidth={2.6} />
                            </span>
                            {t(`f_${f.id}_t` as Key)}
                          </h3>
                          <p className="text-[14.5px] leading-[1.85] text-body">{t(`f_${f.id}_d` as Key)}</p>
                          {h && <p className="mt-auto pt-1 text-xs font-medium text-muted">{h}</p>}
                        </li>
                      )
                    })}
                  </ul>
                  {g.id === 'mobile' && (
                    <div className="mt-6 flex flex-col items-start gap-3">
                      <StoreBadges lang={lang} tone="light" align="start" />
                    </div>
                  )}
                </section>
              )
            })}
            {anyHint && <p className="text-xs text-muted">{t('feat_plans_note')}</p>}
          </div>
        </div>

        <CtaBand
          title={t('feat_cta_title')}
          subtitle={t('feat_cta_subtitle')}
          actions={<Button href="/auth/register" size="xl" className="rounded-2xl px-8 text-lg font-bold">{t('feat_cta_btn')}</Button>}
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
