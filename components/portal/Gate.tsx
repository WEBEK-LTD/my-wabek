// Upgrade / not-ready screens of the Chrome extension and customer portal pages.
import React from 'react'
import { LockClosedIcon, SparklesIcon, WrenchScrewdriverIcon } from '@heroicons/react/24/outline'
import { Button } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import common from '@/locales/dashboard/extension-portal/common'

function GateCard({ icon: Icon, title, desc, action }: { icon: React.ElementType; title: string; desc: string; action?: React.ReactNode }) {
  return (
    <div className="flex min-h-[50vh] items-center justify-center py-8">
      <div className="relative mx-auto w-full max-w-lg overflow-hidden rounded-panel border border-line bg-surface p-8 text-center shadow-card sm:p-10">
        <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-brand-gradient opacity-[0.12]" />
        <span className="relative mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-2xl bg-brand-gradient text-[#04282C] shadow-glow">
          <Icon className="h-8 w-8" aria-hidden="true" />
        </span>
        <h2 className="relative mb-2 text-2xl font-bold text-ink">{title}</h2>
        <p className="relative mb-7 text-sm leading-relaxed text-muted">{desc}</p>
        {action && <div className="relative">{action}</div>}
      </div>
    </div>
  )
}

export function UpgradeGate({ feature }: { feature: 'extension' | 'portal' }) {
  const { t } = useT(common)
  return <GateCard icon={LockClosedIcon} title={t('upgrade_title', { feature: t(`feature_${feature}`) })} desc={t('upgrade_desc')}
    action={<Button href="/dashboard/billing" icon={SparklesIcon} size="lg">{t('upgrade_cta')}</Button>} />
}

export function NotReadyGate() {
  const { t } = useT(common)
  return <GateCard icon={WrenchScrewdriverIcon} title={t('setup_title')} desc={t('setup_desc')} />
}
