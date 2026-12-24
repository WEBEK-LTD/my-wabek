import React, { useState } from 'react'
import axios from 'axios'
import { BookOpenIcon, ChatBubbleLeftRightIcon, CheckCircleIcon, EnvelopeIcon, PaperAirplaneIcon } from '@heroicons/react/24/outline'
import { Button, Field, Input, Textarea } from '@/components/ui'
import { MarketingPage, PageHero, Section } from '@/components/marketing/MarketingPage'
import { FaqList, IconTile } from '@/components/marketing/Blocks'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/public/support'
import { PageSeo } from '@/components/seo/PageSeo'
import { withSeo } from '@/lib/seo/server'
import { useWhiteLabel } from '@/hooks/useWhiteLabel'
import { useSeo } from '@/components/seo/SeoContext'
import { featureFaqAnswer, usePublicPlans, type PublicPlan } from '@/components/marketing/plans'
import { apiErrorCode, isValidEmail } from '@/components/marketing/forms'
import { cn } from '@/components/ui/utils'

type Key = keyof typeof messages.en

/** Support address of the platform (also shown on /about). */
const PLATFORM_SUPPORT_EMAIL = 'support@waabek.com'

const FAQS = [1, 2, 3, 4, 5, 6, 7, 8] as const

/** Short cross-links under the FAQ (the answers are plain text for the FAQ JSON-LD). */
const LINKS: { k: Key; href: string }[] = [
  { k: 'link_connect', href: '/docs/getting-started/connect-number' },
  { k: 'link_mobile', href: '/docs/guides/mobile-app' },
  { k: 'link_migrate', href: '/migrate' },
  { k: 'link_status', href: '/status' },
]

const ERROR_KEYS: Record<string, Key> = {
  missing_fields: 'required',
  invalid_email: 'err_invalid_email',
  too_long: 'err_too_long',
  rate_limited: 'err_rate_limited',
}

interface Channel { icon: React.ElementType; tone: 'brand' | 'success' | 'violet'; title: string; desc: string; cta: string; href: string }

export default function SupportPage() {
  const { t, lang, dir, locale } = useT(messages)
  const { brandName, supportEmail, supportWhatsApp, isCustomDomain } = useWhiteLabel()
  const plans = usePublicPlans(useSeo().page?.plans as PublicPlan[] | null | undefined)

  // White-label domains use their own contact details; the platform's address is the default on its own domain.
  const email = supportEmail || (isCustomDomain ? null : PLATFORM_SUPPORT_EMAIL)
  const waDigits = (supportWhatsApp || '').replace(/\D/g, '')
  const channels: Channel[] = [
    { icon: BookOpenIcon, tone: 'brand', title: t('support_docs_title'), desc: t('support_docs_desc'), cta: t('support_docs_cta'), href: '/docs' },
    ...(waDigits.length >= 8
      ? [{ icon: ChatBubbleLeftRightIcon, tone: 'success' as const, title: t('support_whatsapp_title'), desc: t('support_whatsapp_desc'), cta: t('support_whatsapp_cta'), href: `https://wa.me/${waDigits}` }]
      : []),
    ...(email
      ? [{ icon: EnvelopeIcon, tone: 'violet' as const, title: t('support_email_title'), desc: t('support_email_desc', { email }), cta: t('support_email_cta'), href: `mailto:${email}` }]
      : []),
  ]

  const faqAnswer = (n: number) => n === 6
    ? featureFaqAnswer(plans, 'allow_white_label', locale, {
        some: names => t('support_faq6_a', { plans: names }),
        generic: () => t('support_faq6_a_generic'),
        none: () => t('support_faq6_a_none'),
      })
    : t(`support_faq${n}_a` as Key)
  const faqs = FAQS.map(n => ({ q: t(`support_faq${n}_q` as Key), a: faqAnswer(n) }))
  const [form, setForm] = useState({ name: '', email: '', subject: '', message: '' })
  const [formLoading, setFormLoading] = useState(false)
  const [formDone, setFormDone] = useState(false)
  const [formError, setFormError] = useState('')

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm(f => ({ ...f, [k]: e.target.value }))

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.name.trim() || !form.email.trim() || !form.subject.trim() || !form.message.trim()) { setFormError(t('required')); return }
    if (!isValidEmail(form.email)) { setFormError(t('err_invalid_email')); return }
    setFormLoading(true); setFormError('')
    try {
      await axios.post('/api/status/contact', form)
      setFormDone(true)
    } catch (err) {
      const key = ERROR_KEYS[apiErrorCode(err) || '']
      setFormError(t(key || 'send_failed'))
    }
    setFormLoading(false)
  }

  return (
    <>
      <PageSeo
        title={t('support_title')}
        description={t('support_subtitle')}
        crumbs={[{ name: t('support_title'), path: '/support' }]}
        faq={faqs}
      />
      <MarketingPage
        active="/support"
        lang={lang}
        dir={dir}
        hero={<PageHero eyebrow={t('hero_eyebrow', { name: brandName || 'WABEK' })} title={t('support_title')} subtitle={t('support_subtitle')} className="pb-28 sm:pb-32" />}
      >
        {/* Channels */}
        <section className="relative mx-auto -mt-20 max-w-[1280px] px-4 sm:px-8">
          <ul className={cn('grid gap-4', channels.length > 2 ? 'md:grid-cols-3' : 'md:grid-cols-2')}>
            {channels.map(c => (
              <li key={c.href} className="flex flex-col gap-4 rounded-card border border-line bg-surface p-6 shadow-card transition-[transform,box-shadow] duration-200 hover:-translate-y-1 hover:shadow-card-hover sm:p-7">
                <IconTile icon={c.icon} tone={c.tone} size="lg" />
                <h2 className="text-lg font-semibold text-ink">{c.title}</h2>
                <p className="flex-1 break-words text-[15px] leading-[1.85] text-body">{c.desc}</p>
                <Button href={c.href} variant="secondary" size="sm" className="w-fit">{c.cta}</Button>
              </li>
            ))}
          </ul>
        </section>

        <Section title={t('support_faq_title')} narrow>
          <FaqList items={faqs} />
          <nav aria-label={t('links_title')} className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
            <span className="text-sm font-semibold text-muted">{t('links_title')}</span>
            {LINKS.map(l => (
              <Button key={l.href} href={l.href} variant="secondary" size="sm">{t(l.k)}</Button>
            ))}
          </nav>
        </Section>

        {/* Contact form: on a reseller's domain it goes to the reseller's address, so without one there is none */}
        {email && <Section id="contact" title={t('support_form_title')} subtitle={t('support_form_subtitle')} narrow className="scroll-mt-24 pt-4">
          <div className="mx-auto max-w-2xl rounded-panel border border-line bg-surface p-6 shadow-card sm:p-8">
            {formDone ? (
              <div className="flex flex-col items-center gap-3 py-8 text-center" role="status">
                <span className="flex h-16 w-16 items-center justify-center rounded-full bg-success-bg text-success">
                  <CheckCircleIcon className="h-9 w-9" aria-hidden="true" />
                </span>
                <p className="text-lg font-semibold text-ink">{t('sent_title')}</p>
                <p className="text-sm text-body">{t('sent_body')}</p>
              </div>
            ) : (
              <form onSubmit={submit} noValidate className="flex flex-col gap-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label={t('support_name')} required>
                    <Input value={form.name} onChange={set('name')} placeholder={t('support_name_ph')} autoComplete="name" />
                  </Field>
                  <Field label={t('support_email')} required>
                    <Input type="email" dir="ltr" value={form.email} onChange={set('email')} placeholder={t('support_email_ph')} autoComplete="email" />
                  </Field>
                </div>
                <Field label={t('support_subject')} required>
                  <Input value={form.subject} onChange={set('subject')} placeholder={t('support_subject_ph')} />
                </Field>
                <Field label={t('support_message')} required>
                  <Textarea rows={5} value={form.message} onChange={set('message')} placeholder={t('support_message_ph')} />
                </Field>
                {formError && <p role="alert" className="rounded-btn bg-danger-bg px-3.5 py-2.5 text-sm text-danger">{formError}</p>}
                <Button type="submit" size="lg" loading={formLoading} icon={PaperAirplaneIcon} className="rtl:[&_svg]:-scale-x-100">
                  {formLoading ? t('sending') : t('support_send')}
                </Button>
              </form>
            )}
          </div>
        </Section>}
      </MarketingPage>
    </>
  )
}

export const getServerSideProps = withSeo({ plans: true })
