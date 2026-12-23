import { symbolOrder } from '@/lib/symbol-order'
import { useState } from 'react'
import type { GetServerSideProps } from 'next'
import axios from 'axios'
import {
  ArrowDownIcon, ArrowUturnLeftIcon, BeakerIcon, ChatBubbleLeftRightIcon, CheckCircleIcon, ClipboardDocumentListIcon, PhoneIcon,
} from '@heroicons/react/24/outline'
import { Button, Card } from '@/components/ui'
import { MarketingPage, PageHero, Section } from '@/components/marketing/MarketingPage'
import { CheckItem, FaqList, IconTile } from '@/components/marketing/Blocks'
import { PageSeo } from '@/components/seo/PageSeo'
import { MigrationRequestForm } from '@/components/whitelabel-migrate/MigrationRequestForm'
import { useT } from '@/lib/i18n-local'
import { withSeo } from '@/lib/seo/server'
import messages from '@/locales/dashboard/whitelabel-migrate/migrate-public'
import formMessages from '@/locales/dashboard/whitelabel-migrate/migration-form'
import { DATA_SIZES, PRICED_SIZES, RECORD_TYPES, SOURCE_CRMS, type PricedSize, type ServiceSettings } from '@/lib/migration/service'

type Key = keyof typeof messages.en
type FKey = keyof typeof formMessages.en
interface Props { service: Pick<ServiceSettings, 'enabled' | 'free_for_annual' | 'price' | 'prices' | 'currency'> | null }

const STEPS: { icon: React.ElementType; t: Key; d: Key }[] = [
  { icon: ClipboardDocumentListIcon, t: 'how_1_t', d: 'how_1_d' },
  { icon: PhoneIcon, t: 'how_2_t', d: 'how_2_d' },
  { icon: BeakerIcon, t: 'how_3_t', d: 'how_3_d' },
  { icon: ArrowUturnLeftIcon, t: 'how_4_t', d: 'how_4_d' },
]

export default function MigratePage({ service }: Props) {
  const { t, lang, dir, locale } = useT(messages)
  const { t: tf } = useT(formMessages)
  const [sent, setSent] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const money = (n: number, c: string) => { try { return symbolOrder(new Intl.NumberFormat(locale, { style: 'currency', currency: c, maximumFractionDigits: 0 }).format(n)) } catch { return `${n} ${c}` } }
  const enabled = service?.enabled !== false
  const priceLine = !service ? null : service.price <= 0 ? t('price_free') : service.free_for_annual ? `${t('price_free_annual')} · ${t('price_from', { price: money(service.price, service.currency) })}` : t('price_from', { price: money(service.price, service.currency) })

  const submit = async (body: Record<string, unknown>) => {
    setError(null)
    try {
      await axios.post('/api/public/migration/request', body)
      setSent(true)
      return []
    } catch (e) {
      const d = (e as { response?: { status?: number; data?: { code?: string; fields?: string[] } } })?.response
      if (d?.data?.code === 'invalid_fields') return d.data.fields || []
      setError(d?.status === 429 ? t('rate_limited') : t('error'))
      return []
    }
  }

  return (
    <>
      <PageSeo title={t('seo_title')} description={t('seo_desc')} crumbs={[{ name: t('eyebrow'), path: '/migrate' }]} />
      <MarketingPage active="/migrate" lang={lang} dir={dir}
        hero={
          <PageHero eyebrow={t('eyebrow')} title={t('title')} subtitle={t('subtitle')}
            actions={
              <>
                <Button href="#request" size="lg" iconEnd={ArrowDownIcon} className="rounded-[14px] px-7 shadow-glow">{t('cta')}</Button>
                <Button href="/auth/register" variant="on-deep-ghost" size="lg" className="rounded-[14px] px-7">{t('cta_signup')}</Button>
              </>
            }>
            {priceLine && <p className="mt-6 text-sm font-medium text-[#B5D3D0]">{priceLine}</p>}
          </PageHero>
        }>
        {service && enabled && (
          <Section id="pricing" title={t('price_title')} subtitle={t('price_sub')} narrow>
            <div className="mx-auto max-w-2xl overflow-hidden rounded-card border border-line bg-surface shadow-card">
              <table className="w-full text-start text-sm">
                <thead className="bg-surface-2 text-muted">
                  <tr>
                    <th scope="col" className="px-5 py-3 text-start font-semibold">{t('price_size')}</th>
                    <th scope="col" className="px-5 py-3 text-end font-semibold">{t('price_price')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line-soft">
                  {DATA_SIZES.map(size => {
                    const priced = (PRICED_SIZES as readonly string[]).includes(size)
                    const amount = priced ? service.prices[size as PricedSize] : null
                    return (
                      <tr key={size}>
                        <th scope="row" className="px-5 py-3.5 text-start font-medium text-ink"><bdi>{tf(`size_${size}` as FKey)}</bdi></th>
                        <td className="px-5 py-3.5 text-end font-semibold text-ink tabular">
                          {amount === null ? t('price_quote') : amount <= 0 ? t('price_free') : <bdi dir="ltr">{money(amount, service.currency)}</bdi>}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            <ul className="mx-auto mt-5 grid max-w-2xl gap-2 text-start">
              {service.free_for_annual && <CheckItem>{t('price_annual_note')}</CheckItem>}
              <CheckItem>{t('price_diy_note')}</CheckItem>
            </ul>
          </Section>
        )}

        <Section title={t('sources_title')} subtitle={t('sources_note')}>
          <ul className="mx-auto flex max-w-4xl flex-wrap justify-center gap-2.5">
            {SOURCE_CRMS.filter(s => s !== 'other').map(s => (
              <li key={s} className="rounded-full border border-line bg-surface px-4 py-2 text-sm font-medium text-ink shadow-card">{tf(`src_${s}` as FKey)}</li>
            ))}
          </ul>
        </Section>

        <Section title={t('how_title')}>
          <ol className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {STEPS.map((s, i) => (
              <li key={s.t} className="rounded-card border border-line bg-surface p-5 shadow-card">
                <div className="flex items-center gap-3"><IconTile icon={s.icon} size="sm" /><span className="text-sm font-bold text-muted tabular">{i + 1}</span></div>
                <h3 className="mt-4 text-base font-semibold text-ink">{t(s.t)}</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-body">{t(s.d)}</p>
              </li>
            ))}
          </ol>
        </Section>

        <Section title={t('what_title')}>
          <div className="mx-auto grid max-w-4xl gap-6 md:grid-cols-[1fr_1fr]">
            <ul className="grid gap-3 sm:grid-cols-2">
              {RECORD_TYPES.map(r => <CheckItem key={r}>{tf(`rt_${r}` as FKey)}</CheckItem>)}
            </ul>
            <Card>
              <div className="flex items-start gap-3"><IconTile icon={ChatBubbleLeftRightIcon} size="sm" tone="violet" />
                <div><h3 className="font-semibold text-ink">{t('diy_title')}</h3><p className="mt-1 text-sm text-body">{t('diy_desc')}</p></div></div>
              <Button className="mt-4" variant="secondary" href="/dashboard/crm/import">{t('diy_cta')}</Button>
            </Card>
          </div>
        </Section>

        <Section id="request" title={t('form_title')} subtitle={t('form_desc')} narrow>
          <Card className="relative mx-auto max-w-2xl text-start">
            {!enabled ? <p className="rounded-card bg-warning-bg p-4 text-sm text-warning">{t('paused')}</p> : sent ? (
              <div className="py-6 text-center" role="status">
                <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-success-bg text-success"><CheckCircleIcon className="h-8 w-8" aria-hidden="true" /></span>
                <h3 className="mt-4 text-xl font-bold text-ink">{t('sent_title')}</h3>
                <p className="mx-auto mt-2 max-w-md text-sm text-body">{t('sent_desc')}</p>
                <Button className="mt-6" href="/auth/register">{t('cta_signup')}</Button>
              </div>
            ) : (
              <>
                {error && <p role="alert" className="mb-4 rounded-card bg-danger-bg p-3 text-sm text-danger">{error}</p>}
                <MigrationRequestForm onSubmit={submit} honeypot />
              </>
            )}
          </Card>
        </Section>

        <Section title={t('faq_title')} narrow>
          <FaqList className="mx-auto max-w-3xl text-start" items={([1, 2, 3] as const).map(n => ({ q: t(`faq_${n}_q` as Key), a: t(`faq_${n}_a` as Key) }))} />
        </Section>
      </MarketingPage>
    </>
  )
}

const seo = withSeo()

export const getServerSideProps: GetServerSideProps = async ctx => {
  const base = await seo(ctx)
  if (!('props' in base)) return base
  let service: Props['service'] = null
  try {
    const { loadSettings } = await import('@/lib/migration/server')
    const s = await loadSettings()
    service = { enabled: s.enabled, free_for_annual: s.free_for_annual, price: s.price, prices: s.prices, currency: s.currency }
  } catch { /* settings unavailable: the page renders without a price line */ }
  return { props: { ...(await base.props), service } }
}
