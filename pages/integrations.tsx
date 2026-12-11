import React from 'react'
import {
  BanknotesIcon, BookOpenIcon, ChatBubbleLeftRightIcon, CheckIcon, DocumentTextIcon, EnvelopeIcon, GlobeAltIcon,
  PuzzlePieceIcon, StarIcon, TableCellsIcon, UserGroupIcon, BoltIcon,
} from '@heroicons/react/24/outline'
import { Button } from '@/components/ui'
import { MarketingPage, PageHero, Section } from '@/components/marketing/MarketingPage'
import { CtaBand, IconTile } from '@/components/marketing/Blocks'
import { IntegrationLogo, IntegrationLogoKey } from '@/components/marketing/IntegrationLogo'
import { featureFaqAnswer, usePublicPlans, type PublicPlan } from '@/components/marketing/plans'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/public/integrations'
import { PageSeo } from '@/components/seo/PageSeo'
import { useSeo } from '@/components/seo/SeoContext'
import { withSeo } from '@/lib/seo/server'
import { YallappPartner } from '@/components/marketing/YallappPartner'
import { PublicConnectorsSection } from '@/components/crm-integrations/PublicConnectors'

type Key = keyof typeof messages.en

/**
 * `plan`: the plans-table column that gates the integration. The chip lists the live plans
 * that include it (from /api/plans), so nothing about plans is hard-coded here.
 */
const INTEGRATIONS: { logo: IntegrationLogoKey; extra?: IntegrationLogoKey; name: string; nameKey?: Key; bk: Key; dk: Key; docs: string; plan?: string; features: Key[] }[] = [
  { logo: 'wix', name: 'Wix', bk: 'integ_official', dk: 'integ_wix_desc', docs: '/docs/integrations/wix',
    features: ['f_order_confirmed', 'f_payment_received', 'f_shipping_updates', 'f_refund_cancel', 'f_abandoned_cart', 'f_auto_account'] },
  { logo: 'wordpress', extra: 'woocommerce', name: 'WordPress & WooCommerce', bk: 'integ_plugin', dk: 'integ_wp_desc', docs: '/docs/integrations/wordpress', plan: 'allow_api_access',
    features: ['f_new_order', 'f_order_status', 'f_customer_note', 'f_merge_fields', 'f_choose_number', 'f_test_message'] },
  { logo: 'zapier', name: 'Zapier & Make', nameKey: 'zapier_make', bk: 'integ_nocode', dk: 'integ_zapier_desc', docs: '/docs/integrations/zapier-make', plan: 'allow_zapier_make',
    features: ['f_t_contact', 'f_t_message', 'f_t_deal', 'f_t_order', 'f_t_ticket', 'f_actions'] },
  { logo: 'whmcs', name: 'WHMCS', bk: 'integ_module', dk: 'integ_whmcs_desc', docs: '/docs/integrations/whmcs', plan: 'allow_api_access',
    features: ['f_invoice_created', 'f_payment_confirm', 'f_invoice_overdue', 'f_ticket_updates', 'f_service_activation', 'f_merge_fields'] },
  { logo: 'meta', name: 'Meta WhatsApp Cloud API', bk: 'integ_official_api', dk: 'integ_meta_desc', docs: '/docs/getting-started/connect-number',
    features: ['f_embedded_signup', 'f_template_support', 'f_webhook_status', 'f_media_support', 'f_wa_flows', 'f_qr_option'] },
  { logo: 'api', name: 'REST API', bk: 'integ_developer', dk: 'integ_api_desc', docs: '/docs/api/authentication', plan: 'allow_api_access',
    features: ['f_send_all_types', 'f_contact_endpoints', 'f_signed_webhooks', 'f_api_key_auth', 'f_otp', 'f_full_docs'] },
]

const MORE: { icon: React.ElementType; tk: Key; dk: Key; docs: string; plan?: string; logo?: IntegrationLogoKey }[] = [
  { icon: BanknotesIcon, logo: 'stripe', tk: 'm_payments_t', dk: 'm_payments_d', docs: '/docs/guides/commerce', plan: 'allow_commerce' },
  { icon: ChatBubbleLeftRightIcon, tk: 'm_channels_t', dk: 'm_channels_d', docs: '/docs/guides/channels', plan: 'allow_omnichannel' },
  { icon: UserGroupIcon, tk: 'm_groups_t', dk: 'm_groups_d', docs: '/docs/guides/whatsapp-groups', plan: 'allow_wa_groups' },
  { icon: DocumentTextIcon, tk: 'm_flows_t', dk: 'm_flows_d', docs: '/docs/guides/whatsapp-flows', plan: 'allow_wa_flows' },
  { icon: TableCellsIcon, tk: 'm_sheets_t', dk: 'm_sheets_d', docs: '/docs/guides/google-sheets', plan: 'allow_google_sheets' },
  { icon: StarIcon, tk: 'm_reviews_t', dk: 'm_reviews_d', docs: '/docs/guides/google-reviews', plan: 'allow_google_reviews' },
  { icon: GlobeAltIcon, tk: 'm_chrome_t', dk: 'm_chrome_d', docs: '/docs/guides/chrome-extension', plan: 'allow_chrome_extension' },
  { icon: EnvelopeIcon, tk: 'm_email_t', dk: 'm_email_d', docs: '/docs/guides/email-marketing', plan: 'allow_email_marketing' },
  { icon: PuzzlePieceIcon, tk: 'm_market_t', dk: 'm_market_d', docs: '/docs/api/marketplace', plan: 'allow_marketplace' },
  { icon: BoltIcon, tk: 'm_webhooks_t', dk: 'm_webhooks_d', docs: '/docs/api/outgoing-webhooks' },
]

function PlanChip({ children }: { children: React.ReactNode }) {
  return <span className="inline-flex max-w-full rounded-full bg-surface-3 px-2.5 py-0.5 text-xs font-medium text-muted">{children}</span>
}

export default function IntegrationsPage() {
  const { t, lang, dir, locale } = useT(messages)
  const plansState = usePublicPlans(useSeo().page?.plans as PublicPlan[] | null | undefined)
  const planText = (column?: string) => column
    ? featureFaqAnswer(plansState, column, locale, { some: plans => t('plan_in', { plans }), generic: () => t('plan_depends'), none: () => t('plan_depends') })
    : null
  const name = (i: (typeof INTEGRATIONS)[number]) => (i.nameKey ? t(i.nameKey) : i.name)

  return (
    <>
      <PageSeo title={t('integ_title')} description={t('integ_subtitle')} crumbs={[{ name: t('integrations'), path: '/integrations' }]} />
      <MarketingPage
        active="/integrations"
        lang={lang}
        dir={dir}
        hero={
          <PageHero eyebrow={t('integrations')} title={t('integ_title')} subtitle={t('integ_subtitle')}>
            <ul className="mt-2 flex flex-wrap justify-center gap-2.5" aria-hidden="true">
              {INTEGRATIONS.map(i => (
                <li key={i.name} dir="ltr" className="flex items-center gap-2 rounded-xl border border-white/15 bg-white/[0.06] py-1.5 pe-3.5 ps-1.5 text-sm font-medium text-deep-ink">
                  <IntegrationLogo logo={i.logo} size="xs" />
                  {i.name}
                </li>
              ))}
            </ul>
          </PageHero>
        }
      >
        <Section className="pt-14 sm:pt-16">
          <ul className="grid gap-5 lg:grid-cols-2">
            {INTEGRATIONS.map(intg => {
              const plan = planText(intg.plan)
              return (
                <li
                  key={intg.name}
                  className="group flex min-w-0 flex-col gap-5 rounded-card border border-line bg-surface p-6 shadow-card transition-[transform,box-shadow] duration-200 hover:-translate-y-1 hover:shadow-card-hover sm:p-7"
                >
                  <div className="flex items-start gap-4">
                    <span className="relative shrink-0">
                      <IntegrationLogo logo={intg.logo} size="md" />
                      {intg.extra && <IntegrationLogo logo={intg.extra} size="badge" className="absolute -bottom-2 -end-2" />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-xl font-semibold text-ink"><bdi>{name(intg)}</bdi></h2>
                        <span className="rounded-full bg-chip px-2.5 py-0.5 text-xs font-semibold text-chip-ink">{t(intg.bk)}</span>
                      </div>
                      <p className="mt-2 text-[15px] leading-[1.85] text-body">{t(intg.dk)}</p>
                    </div>
                  </div>
                  <ul className="grid gap-x-4 gap-y-2.5 border-t border-line-soft pt-5 sm:grid-cols-2">
                    {intg.features.map(fk => (
                      <li key={fk} className="flex items-start gap-2 text-sm text-ink">
                        <CheckIcon className="mt-0.5 h-4 w-4 shrink-0 text-brand-ink" strokeWidth={2.6} aria-hidden="true" />
                        <span>{t(fk)}</span>
                      </li>
                    ))}
                  </ul>
                  <div className="mt-auto flex flex-wrap items-center gap-3">
                    <Button href={intg.docs} variant="secondary" size="sm" icon={BookOpenIcon}>{t('read_guide')}</Button>
                    {plan && <PlanChip>{plan}</PlanChip>}
                  </div>
                </li>
              )
            })}
          </ul>
        </Section>

        <PublicConnectorsSection planText={planText} />

        <Section eyebrow={t('more_eyebrow')} title={t('more_title')} subtitle={t('more_subtitle')} className="pt-0">
          <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {MORE.map(m => {
              const plan = planText(m.plan)
              return (
                <li key={m.tk} className="flex min-w-0 flex-col gap-4 rounded-card border border-line bg-surface p-6 shadow-card">
                  <div className="flex items-center gap-3">
                    {m.logo ? <IntegrationLogo logo={m.logo} size="badge" /> : <IconTile icon={m.icon} size="sm" />}
                    <h3 className="min-w-0 text-base font-semibold text-ink">{t(m.tk)}</h3>
                  </div>
                  <p className="text-sm leading-[1.85] text-body">{t(m.dk)}</p>
                  <div className="mt-auto flex flex-wrap items-center gap-3 pt-1">
                    <Button href={m.docs} variant="secondary" size="sm" icon={BookOpenIcon}>{t('read_guide')}</Button>
                    {plan && <PlanChip>{plan}</PlanChip>}
                  </div>
                </li>
              )
            })}
          </ul>
        </Section>

        {/* Official partner: Yallapp */}
        <YallappPartner className="pt-0" />

        <CtaBand
          title={t('integ_cta_title')}
          subtitle={t('integ_cta_subtitle')}
          actions={
            <>
              <Button href="/docs" size="xl" className="rounded-2xl px-8 text-lg font-bold">{t('integ_cta_docs')}</Button>
              <Button href="/auth/register" variant="on-deep-ghost" size="xl" className="rounded-2xl px-7">{t('integ_cta_start')}</Button>
            </>
          }
        />
      </MarketingPage>
    </>
  )
}

export const getServerSideProps = withSeo({ plans: true })
