import React from 'react'
import { ArrowPathIcon, BanknotesIcon, CreditCardIcon, GiftIcon, KeyIcon, ShoppingCartIcon, UserGroupIcon } from '@heroicons/react/24/outline'
import { Button, Card, CardHeader } from '@/components/ui'
import { useAdminT } from '../i18n'
import { Notice } from '../shared'
import { TextRow, ToggleRow, type Bound } from './controls'
import messages from '@/locales/admin/settings/payments'

const on = (v: unknown) => v === true || v === 'true' || v === 1 || v === '1'

/**
 * Billing switches (system_settings, saved with the page's Save bar) and
 * pointers to where Stripe keys, plans and payouts are managed.
 */
export function PaymentsSection({ settings, set }: Bound) {
  const { t } = useAdminT(messages)
  return (
    <div className="space-y-5">
      <Card className="space-y-4" data-testid="billing-settings">
        <CardHeader icon={ShoppingCartIcon} title={t('billingTitle')} subtitle={t('billingSubtitle')} />
        <ToggleRow settings={settings} set={set} k="web_checkout_enabled" label={t('webCheckout')} desc={t('webCheckoutDesc')} />
        {!on(settings.web_checkout_enabled) && <Notice tone="info">{t('webCheckoutOff')}</Notice>}
        <ToggleRow settings={settings} set={set} k="android_billing_live" label={t('androidBilling')} desc={t('androidBillingDesc')} />
        <TextRow settings={settings} set={set} k="support_whatsapp_number" label={t('supportWhatsApp')} desc={t('supportWhatsAppDesc')} placeholder="+201001234567" ltr />
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line-soft bg-surface-2 p-4">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-ink">{t('manualActivation')}</p>
            <p className="text-xs text-muted">{t('manualActivationDesc')}</p>
          </div>
          <Button size="xs" variant="secondary" icon={UserGroupIcon} href="/admin/users">{t('users')}</Button>
        </div>
      </Card>
      <Card className="space-y-4">
        <CardHeader icon={CreditCardIcon} title="Stripe" subtitle={t('monthlyYearlySubscriptionsBilled')} />
        <Notice tone="info" icon={KeyIcon} title={t('keysLiveEnvironmentVariables')}>
          {t('stripeKeysReadServer')}
        </Notice>
        <div className="grid gap-3 sm:grid-cols-3">
          {[
            { icon: ArrowPathIcon, title: t('syncPlans'), desc: t('createStripePricesEach'), href: '/admin/plans', cta: t('plans') },
            { icon: GiftIcon, title: t('giftCodes'), desc: t('activatePlansWithoutPayment'), href: '/admin/plans', cta: t('gifts') },
            { icon: BanknotesIcon, title: t('resellerPayouts'), desc: t('recordCommissionTransfers'), href: '/admin/payouts', cta: t('payouts') },
          ].map(x => (
            <div key={x.title} className="flex flex-col gap-2 rounded-xl border border-line-soft bg-surface-2 p-4">
              <x.icon className="h-5 w-5 text-brand-ink" aria-hidden="true" />
              <p className="text-sm font-semibold text-ink">{x.title}</p>
              <p className="flex-1 text-xs text-muted">{x.desc}</p>
              <Button size="xs" variant="secondary" href={x.href} className="self-start">{x.cta}</Button>
            </div>
          ))}
        </div>
      </Card>
    </div>
  )
}
