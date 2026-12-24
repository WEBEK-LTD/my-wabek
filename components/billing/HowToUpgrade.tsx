import React from 'react'
import { ChatBubbleLeftRightIcon, DevicePhoneMobileIcon, LifebuoyIcon, ShoppingBagIcon, SparklesIcon } from '@heroicons/react/24/outline'
import { Button, Card, Modal, cn } from '@/components/ui'
import { StoreBadges } from '@/components/marketing/StoreBadges'
import { useT } from '@/lib/i18n-local'
import { supportNumberLabel } from '@/lib/billing/support-number-label'
import { localizePlanText } from '@/lib/plan-text'
import messages from '@/locales/dashboard/billing'

export interface UpgradeChannels {
  support_whatsapp?: string | null
  /** Every support number, the main one first. */
  support_whatsapp_numbers?: string[]
  /** Google Play billing is set up: plans can be bought in the Android app too. */
  android_billing?: boolean
}

type Cycle = 'monthly' | 'yearly'

/** /dashboard/support link that opens a new ticket prefilled with the plan + cycle. */
export function supportRequestHref(subject: string, message: string): string {
  const q = new URLSearchParams({ new: '1', topic: 'billing', subject, message })
  return `/dashboard/support?${q.toString()}`
}

export function whatsAppHref(number: string, text: string): string {
  return `https://wa.me/${number.replace(/\D/g, '')}?text=${encodeURIComponent(text)}`
}

function useRequestText(planName: string | null, cycle: Cycle, email?: string | null) {
  const { t, lang } = useT(messages)
  const plan = planName ? localizePlanText(planName, lang) : ''
  const cycleWord = cycle === 'yearly' ? t('cycleYearlyWord') : t('cycleMonthlyWord')
  return {
    plan, cycleWord,
    subject: planName ? t('requestSubject', { plan, cycle: cycleWord }) : t('howTitle'),
    message: planName ? t('requestMessage', { plan, cycle: cycleWord }) : t('howSupportBody'),
    whatsapp: plan ? t('requestWhatsApp', { plan, cycle: cycleWord, email: email || '' }) : t('requestWhatsAppAny', { email: email || '' }),
  }
}

function Channels({ planName, cycle, channels, email, compact }: { planName: string | null; cycle: Cycle; channels: UpgradeChannels; email?: string | null; compact?: boolean }) {
  const { t, lang } = useT(messages)
  const txt = useRequestText(planName, cycle, email)
  const numbers = channels.support_whatsapp_numbers?.length ? channels.support_whatsapp_numbers : channels.support_whatsapp ? [channels.support_whatsapp] : []
  const box = 'flex flex-col gap-2 rounded-xl border border-line-soft bg-surface-2 p-4'
  return (
    <div className={cn('grid gap-3', compact ? 'grid-cols-1' : 'md:grid-cols-3')}>
      <div className={box} data-testid="upgrade-support">
        <LifebuoyIcon className="h-5 w-5 text-brand-ink" aria-hidden="true" />
        <p className="text-sm font-semibold text-ink">{t('howSupportTitle')}</p>
        <p className="flex-1 text-xs leading-relaxed text-muted">{t('howSupportBody')}</p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" icon={ChatBubbleLeftRightIcon} href={supportRequestHref(txt.subject, txt.message)}>{t('howSupportCta')}</Button>
          {numbers.length === 1 && (
            <Button size="sm" variant="secondary" href={whatsAppHref(numbers[0], txt.whatsapp)} target="_blank" rel="noopener noreferrer" data-testid="upgrade-whatsapp">
              {t('howWhatsAppCta')}
            </Button>
          )}
        </div>
        {numbers.length > 1 && (
          <div className="mt-1 space-y-1.5" data-testid="upgrade-whatsapp-list">
            <p className="text-xs font-semibold text-ink">{t('howWhatsAppCta')}</p>
            {numbers.map(n => {
              const { country, shown } = supportNumberLabel(n, lang)
              return (
                <a key={n} href={whatsAppHref(n, txt.whatsapp)} target="_blank" rel="noopener noreferrer" className="flex min-h-[44px] items-center gap-3 rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink hover:border-line-strong">
                  <ChatBubbleLeftRightIcon className="h-4 w-4 shrink-0 text-brand-ink" aria-hidden="true" />
                  <span className="flex min-w-0 flex-1 flex-col items-start">
                    {country && <span className="font-medium">{country}</span>}
                    <span dir="ltr" className="text-xs tabular-nums text-muted">{shown}</span>
                  </span>
                </a>
              )
            })}
          </div>
        )}
      </div>
      <div className={box} data-testid="upgrade-app">
        <DevicePhoneMobileIcon className="h-5 w-5 text-brand-ink" aria-hidden="true" />
        <p className="text-sm font-semibold text-ink">{t('howAppTitle')}</p>
        <p className="flex-1 text-xs leading-relaxed text-muted">{t(channels.android_billing ? 'howAppBody' : 'howAppBodyIphone')}</p>
        <StoreBadges lang={lang} tone="light" align="start" appleOnly={!channels.android_billing} className="[&>a]:h-11 [&>a]:min-w-[150px]" />
      </div>
      <div className={box} data-testid="upgrade-wix">
        <ShoppingBagIcon className="h-5 w-5 text-brand-ink" aria-hidden="true" />
        <p className="text-sm font-semibold text-ink">{t('howWixTitle')}</p>
        <p className="flex-1 text-xs leading-relaxed text-muted">{t('howWixBody')}</p>
      </div>
    </div>
  )
}

/** The "How to upgrade" panel shown on /dashboard/billing while website checkout is off. */
export function HowToUpgradePanel({ channels, email }: { channels: UpgradeChannels; email?: string | null }) {
  const { t } = useT(messages)
  return (
    <Card className="space-y-4" data-testid="how-to-upgrade" id="how-to-upgrade">
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-gradient text-[#04282C]"><SparklesIcon className="h-5 w-5" aria-hidden="true" /></span>
        <div className="min-w-0">
          <h2 className="text-lg font-bold text-ink">{t('howTitle')}</h2>
          <p className="mt-0.5 text-sm text-muted">{t('howBody')}</p>
        </div>
      </div>
      <Channels planName={null} cycle="monthly" channels={channels} email={email} />
    </Card>
  )
}

/** "Request this plan" dialog: the same channels, prefilled with the plan and cycle. */
export function RequestPlanDialog({ plan, cycle, channels, email, onClose }: {
  plan: { name: string } | null; cycle: Cycle; channels: UpgradeChannels; email?: string | null; onClose: () => void
}) {
  const { t, lang } = useT(messages)
  const name = plan ? localizePlanText(plan.name, lang) : ''
  const cycleWord = cycle === 'yearly' ? t('cycleYearlyWord') : t('cycleMonthlyWord')
  return (
    <Modal open={!!plan} onClose={onClose} title={t('requestTitle', { plan: name })} description={t('requestDesc', { plan: name, cycle: cycleWord })} icon={SparklesIcon} size="md">
      {plan && <Channels planName={plan.name} cycle={cycle} channels={channels} email={email} compact />}
    </Modal>
  )
}
