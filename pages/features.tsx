import React from 'react'
import Link from 'next/link'
import {
  ArrowRightIcon, BellAlertIcon, BoltIcon, CalendarDaysIcon, ChartBarIcon, ChatBubbleLeftRightIcon, CheckIcon, DevicePhoneMobileIcon,
  InboxStackIcon, CodeBracketIcon, KeyIcon, MegaphoneIcon, RectangleStackIcon, SparklesIcon, UserGroupIcon,
} from '@heroicons/react/24/outline'
import { Button } from '@/components/ui'
import { cn } from '@/components/ui/utils'
import { MarketingPage, PageHero, Section } from '@/components/marketing/MarketingPage'
import { CtaBand, IconTile } from '@/components/marketing/Blocks'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/public/features'
import { PageSeo } from '@/components/seo/PageSeo'
import { withSeo } from '@/lib/seo/server'

type Tone = 'brand' | 'violet' | 'warning' | 'success'
type Key = keyof typeof messages.en

const FEATURES: { icon: React.ElementType; tone: Tone; tk: Key; dk: Key; bk: Key }[] = [
  { icon: MegaphoneIcon, tone: 'brand', tk: 'feat_campaigns_title', dk: 'feat_campaigns_desc', bk: 'feat_badge_marketing' },
  { icon: SparklesIcon, tone: 'violet', tk: 'feat_ai_title', dk: 'feat_ai_desc', bk: 'feat_badge_ai' },
  { icon: InboxStackIcon, tone: 'brand', tk: 'feat_inbox_title', dk: 'feat_inbox_desc', bk: 'feat_badge_support' },
  { icon: ChatBubbleLeftRightIcon, tone: 'warning', tk: 'feat_chatbot_title', dk: 'feat_chatbot_desc', bk: 'feat_badge_automation' },
  { icon: ChartBarIcon, tone: 'success', tk: 'feat_analytics_title', dk: 'feat_analytics_desc', bk: 'feat_badge_analytics' },
  { icon: UserGroupIcon, tone: 'violet', tk: 'feat_contacts_title', dk: 'feat_contacts_desc', bk: 'feat_badge_crm' },
  { icon: BoltIcon, tone: 'warning', tk: 'feat_automation_title', dk: 'feat_automation_desc', bk: 'feat_badge_automation' },
  { icon: KeyIcon, tone: 'brand', tk: 'feat_otp_title', dk: 'feat_otp_desc', bk: 'feat_badge_security' },
  { icon: RectangleStackIcon, tone: 'success', tk: 'feat_quick_title', dk: 'feat_quick_desc', bk: 'feat_badge_support' },
  { icon: DevicePhoneMobileIcon, tone: 'violet', tk: 'feat_multi_title', dk: 'feat_multi_desc', bk: 'feat_badge_platform' },
  { icon: BellAlertIcon, tone: 'warning', tk: 'feat_notif_title', dk: 'feat_notif_desc', bk: 'feat_badge_platform' },
  { icon: CodeBracketIcon, tone: 'brand', tk: 'feat_api_title', dk: 'feat_api_desc', bk: 'feat_badge_platform' },
]

export default function FeaturesPage() {
  const { t, lang, dir } = useT(messages)
  const lead = FEATURES[0]
  const api = FEATURES[FEATURES.length - 1]
  const rest = FEATURES.slice(1, -1)
  // "%NAME%" marks where the personalisation variable sits in the sample message.
  const [msgBefore, msgAfter = ''] = t('feat_mock_msg').split('%NAME%')

  return (
    <>
      <PageSeo title={t('feat_title')} description={t('feat_subtitle')} crumbs={[{ name: t('feat_title'), path: '/features' }]} />
      <MarketingPage
        active="/features"
        lang={lang}
        dir={dir}
        hero={
          <PageHero
            eyebrow={t('pub_product')}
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
        <Section className="pt-14 sm:pt-16">
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {/* Lead feature: wide deep card with an illustrative message preview */}
            <li className="relative overflow-hidden rounded-card bg-[#04282C] p-7 text-deep-ink shadow-hero sm:col-span-2 lg:col-span-2">
              <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-[radial-gradient(80%_120%_at_100%_0%,#0E6C72,rgba(14,108,114,0)_60%)]" />
              <div className="relative grid h-full items-center gap-7 md:grid-cols-[minmax(0,1fr)_minmax(0,330px)]">
                <div className="flex flex-col gap-4">
                  <span className="w-fit rounded-full bg-white/10 px-3 py-1 text-xs font-semibold text-brand-green">{t(lead.bk)}</span>
                  <IconTile icon={lead.icon} tone="deep" size="lg" />
                  <h2 className="text-2xl font-bold text-deep-ink">{t(lead.tk)}</h2>
                  <p className="max-w-xl text-base leading-[1.9] text-deep-muted">{t(lead.dk)}</p>
                </div>
                <figure aria-label={t('feat_mock_preview')} className="flex flex-col gap-3 rounded-2xl border border-white/10 bg-white/[0.05] p-4 backdrop-blur-sm">
                  <div className="flex items-center justify-between gap-3 text-xs">
                    <span className="inline-flex min-w-0 items-center gap-2 font-semibold text-deep-ink">
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-brand-gradient text-[#04282C]" aria-hidden="true"><MegaphoneIcon className="h-4 w-4" /></span>
                      <span className="truncate">{t('feat_mock_campaign')}</span>
                    </span>
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-white/10 px-2 py-1 text-[11px] text-deep-muted">
                      <CalendarDaysIcon className="h-3.5 w-3.5" aria-hidden="true" />{t('feat_mock_scheduled')}
                    </span>
                  </div>
                  <p className="rounded-2xl rounded-ss-md bg-[#0B3D41] px-3.5 py-3 text-sm leading-[1.8] text-deep-ink shadow-[0_8px_24px_rgba(0,0,0,0.18)]">
                    {msgBefore}
                    <span className="mx-0.5 inline-flex rounded-md bg-brand-green/15 px-1.5 font-mono text-[12.5px] text-brand-green">{'{' + t('feat_mock_var') + '}'}</span>
                    {msgAfter}
                  </p>
                  <ul className="flex flex-wrap gap-2 text-[11px] text-deep-muted">
                    {(['feat_mock_sent', 'feat_mock_delivered', 'feat_mock_read'] as const).map((k, i) => (
                      <li key={k} className="flex flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-lg bg-white/[0.06] px-2 py-1.5">
                        <span className={cn('flex shrink-0', i === 2 ? 'text-[#5FD6D0]' : 'text-deep-muted')} aria-hidden="true">
                          <CheckIcon className="h-3.5 w-3.5" strokeWidth={2.6} />
                          {i > 0 && <CheckIcon className="-ms-2 h-3.5 w-3.5" strokeWidth={2.6} />}
                        </span>
                        <span>{t(k)}</span>
                      </li>
                    ))}
                  </ul>
                </figure>
              </div>
            </li>
            {rest.map(f => (
              <li
                key={f.tk}
                className="group flex flex-col gap-4 rounded-card border border-line bg-surface p-6 shadow-card transition-[transform,box-shadow,border-color] duration-200 hover:-translate-y-1 hover:border-line-strong hover:shadow-card-hover"
              >
                <div className="flex items-start justify-between gap-3">
                  <IconTile icon={f.icon} tone={f.tone} />
                  <span className="rounded-full bg-surface-3 px-2.5 py-1 text-[11px] font-semibold text-muted">{t(f.bk)}</span>
                </div>
                <h2 className="text-[17px] font-semibold text-ink">{t(f.tk)}</h2>
                <p className="text-[15px] leading-[1.85] text-body">{t(f.dk)}</p>
              </li>
            ))}
            {/* Developer feature: full-width card with a request sample */}
            <li className="grid items-center gap-6 rounded-card border border-line bg-surface p-6 shadow-card sm:col-span-2 sm:p-7 lg:col-span-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,520px)]">
              <div className="flex flex-col gap-4">
                <div className="flex items-center gap-3">
                  <IconTile icon={api.icon} tone={api.tone} />
                  <span className="rounded-full bg-surface-3 px-2.5 py-1 text-[11px] font-semibold text-muted">{t(api.bk)}</span>
                </div>
                <h2 className="text-[17px] font-semibold text-ink">{t(api.tk)}</h2>
                <p className="max-w-xl text-[15px] leading-[1.85] text-body">{t(api.dk)}</p>
                <Link href="/docs" className="inline-flex w-fit items-center gap-1.5 text-sm font-semibold">
                  {t('feat_api_docs')}
                  <ArrowRightIcon className="h-4 w-4 rtl:-scale-x-100" aria-hidden="true" />
                </Link>
              </div>
              <div dir="ltr" className="min-w-0 overflow-hidden rounded-2xl border border-white/10 bg-[#021A1D] text-start shadow-[0_20px_50px_rgba(4,40,44,0.25)]">
                <div className="flex items-center gap-3 border-b border-white/10 px-4 py-2.5">
                  <span className="rounded-md bg-[#8BE07A]/15 px-2 py-0.5 font-mono text-[11.5px] font-semibold text-[#8BE07A]">POST</span>
                  <code className="min-w-0 flex-1 truncate font-mono text-[13px] text-[#EAF7F5]">/api/v1/send</code>
                  <span className="font-mono text-[11.5px] text-[#B5D3D0]">cURL</span>
                </div>
                <pre className="overflow-x-auto px-4 py-4 font-mono text-[11px] leading-[1.75] sm:text-[12.5px] text-[#EAF7F5]"><code>{'curl -X POST https://waabek.com/api/v1/send \\\n  -H '}<span className="text-[#F5C26B]">{'"X-API-Key: '}<span className="text-[#C7B6FA]">$WABEK_API_KEY</span>{'"'}</span>{' \\\n  -H '}<span className="text-[#F5C26B]">"Content-Type: application/json"</span>{' \\\n  -d '}<span className="text-[#F5C26B]">{"'{\n    \"to\": \"966500000000\",\n    \"message\": \"Your order #1042 has shipped.\"\n  }'"}</span></code></pre>
              </div>
            </li>
          </ul>
        </Section>

        <CtaBand
          title={t('feat_cta_title')}
          subtitle={t('feat_cta_subtitle')}
          actions={<Button href="/auth/register" size="xl" className="rounded-2xl px-8 text-lg font-bold">{t('feat_cta_btn')}</Button>}
        />
      </MarketingPage>
    </>
  )
}

export const getServerSideProps = withSeo()
