import React, { useState } from 'react'
import { useRouter } from 'next/router'
import {
  AcademicCapIcon, ArrowRightIcon, BookOpenIcon, ChartBarIcon, CheckBadgeIcon, ClipboardDocumentCheckIcon, PlayCircleIcon, Squares2X2Icon, UserGroupIcon,
} from '@heroicons/react/24/outline'
import { Button, Field, Input } from '@/components/ui'
import { MarketingPage, PageHero, Section } from '@/components/marketing/MarketingPage'
import { IconTile } from '@/components/marketing/Blocks'
import { featureFaqAnswer, usePublicPlans, type PublicPlan } from '@/components/marketing/plans'
import { PageSeo } from '@/components/seo/PageSeo'
import { useSeo } from '@/components/seo/SeoContext'
import { useT } from '@/lib/i18n-local'
import { withSeo } from '@/lib/seo/server'
import { normalizeSerial } from '@/lib/platform-growth/academy/core'
import messages from '@/locales/public/academy'

type Key = keyof typeof messages.en

const FEATURES: { icon: React.ElementType; t: Key; d: Key }[] = [
  { icon: PlayCircleIcon, t: 'f_lessons_t', d: 'f_lessons_d' },
  { icon: Squares2X2Icon, t: 'f_levels_t', d: 'f_levels_d' },
  { icon: ClipboardDocumentCheckIcon, t: 'f_quiz_t', d: 'f_quiz_d' },
  { icon: ChartBarIcon, t: 'f_progress_t', d: 'f_progress_d' },
]

const STEPS: { icon: React.ElementType; t: Key; d: Key }[] = [
  { icon: BookOpenIcon, t: 'how_1_t', d: 'how_1_d' },
  { icon: ClipboardDocumentCheckIcon, t: 'how_2_t', d: 'how_2_d' },
  { icon: UserGroupIcon, t: 'how_3_t', d: 'how_3_d' },
]

const MORE: { k: Key; href: string }[] = [
  { k: 'more_docs', href: '/docs' },
  { k: 'more_mobile', href: '/docs/guides/mobile-app' },
  { k: 'more_affiliates', href: '/affiliates' },
]

/** Public page for the in-app Academy (#127) and the certificate check (/academy/verify/[serial]). */
export default function AcademyPage() {
  const { t, lang, dir, locale } = useT(messages)
  const router = useRouter()
  const plans = usePublicPlans(useSeo().page?.plans as PublicPlan[] | null | undefined)
  const planLine = featureFaqAnswer(plans, 'allow_academy', locale, {
    some: names => t('plan_in', { plans: names }), generic: () => t('plan_generic'), none: () => t('plan_none'),
  })
  const [serial, setSerial] = useState('')
  const [invalid, setInvalid] = useState(false)

  const verify = (e: React.FormEvent) => {
    e.preventDefault()
    const s = normalizeSerial(serial)
    if (!s) { setInvalid(true); return }
    router.push(`/academy/verify/${encodeURIComponent(s)}?lang=${lang}`)
  }

  return (
    <>
      <PageSeo title={t('seo_title')} description={t('seo_desc')} crumbs={[{ name: t('eyebrow'), path: '/academy' }]} />
      <MarketingPage
        active="/academy"
        lang={lang}
        dir={dir}
        hero={
          <PageHero
            eyebrow={t('hero_eyebrow')}
            title={t('title')}
            subtitle={t('subtitle')}
            actions={
              <>
                <Button href="/dashboard/academy" size="lg" icon={AcademicCapIcon} className="rounded-[14px] px-7 shadow-glow">{t('cta_open')}</Button>
                <Button href="/auth/register" variant="on-deep-ghost" size="lg" className="rounded-[14px] px-7">{t('cta_register')}</Button>
              </>
            }
          >
            <p className="mt-6 text-sm font-medium text-[#B5D3D0]">{planLine}</p>
          </PageHero>
        }
      >
        <Section title={t('what_title')}>
          <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {FEATURES.map(f => (
              <li key={f.t} className="rounded-card border border-line bg-surface p-6 shadow-card">
                <IconTile icon={f.icon} />
                <h3 className="mt-4 text-base font-semibold text-ink">{t(f.t)}</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-body">{t(f.d)}</p>
              </li>
            ))}
          </ul>
        </Section>

        <Section title={t('how_title')} className="pt-0 sm:pt-0">
          <ol className="grid gap-5 lg:grid-cols-3">
            {STEPS.map(s => (
              <li key={s.t} className="rounded-card border border-line bg-surface p-6 shadow-card">
                <IconTile icon={s.icon} />
                <h3 className="mt-4 text-base font-semibold text-ink">{t(s.t)}</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-body">{t(s.d)}</p>
              </li>
            ))}
          </ol>
        </Section>

        <Section className="pt-0">
          <div className="grid gap-5 lg:grid-cols-2">
            <article className="flex flex-col gap-4 rounded-card border border-line bg-surface p-6 shadow-card sm:p-8">
              <IconTile icon={CheckBadgeIcon} tone="violet" />
              <span className="text-sm font-semibold text-brand-ink">{t('cert_eyebrow')}</span>
              <h2 className="text-2xl font-bold text-ink">{t('cert_title')}</h2>
              <p className="text-[15px] leading-[1.85] text-body">{t('cert_desc')}</p>
              <p className="text-[15px] leading-[1.85] text-body">{t('cert_how')}</p>
              <Button href="/docs/guides/reseller" variant="secondary" size="sm" icon={BookOpenIcon} className="mt-auto w-fit">{t('cert_link')}</Button>
            </article>

            <article id="verify" className="flex flex-col gap-4 rounded-card border border-line bg-surface p-6 shadow-card sm:p-8">
              <h2 className="text-2xl font-bold text-ink">{t('verify_title')}</h2>
              <p className="text-[15px] leading-[1.85] text-body">{t('verify_desc')}</p>
              <form onSubmit={verify} noValidate className="mt-auto flex flex-col gap-3 sm:flex-row sm:items-end">
                <Field label={t('verify_label')} error={invalid ? t('verify_invalid') : undefined} className="min-w-0 flex-1">
                  <Input
                    dir="ltr"
                    value={serial}
                    onChange={e => { setSerial(e.target.value); setInvalid(false) }}
                    placeholder="WBK-XXXX-XXXX"
                    autoComplete="off"
                    spellCheck={false}
                    className="uppercase"
                  />
                </Field>
                <Button type="submit" size="md" iconEnd={ArrowRightIcon} className="rtl:[&_svg]:-scale-x-100">{t('verify_cta')}</Button>
              </form>
            </article>
          </div>
        </Section>

        <Section title={t('more_title')} narrow className="pt-0">
          <nav aria-label={t('more_title')} className="flex flex-wrap justify-center gap-2.5">
            {MORE.map(m => <Button key={m.href} href={m.href} variant="secondary" size="sm">{t(m.k)}</Button>)}
          </nav>
        </Section>
      </MarketingPage>
    </>
  )
}

export const getServerSideProps = withSeo({ plans: true })
