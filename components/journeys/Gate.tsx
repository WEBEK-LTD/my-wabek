// Upgrade / not-ready / error screens shared by the journeys, sandbox and landing-page pages.
import React from 'react'
import { LockClosedIcon, SparklesIcon, WrenchScrewdriverIcon } from '@heroicons/react/24/outline'
import { Button, Card } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { apiError } from '@/components/analytics/format'
import { useT } from '@/lib/i18n-local'
import common from '@/locales/dashboard/journeys/common'

type Feature = 'journeys' | 'sandbox' | 'landing'
const PLAN: Record<Feature, 'plan_business' | 'plan_pro' | 'plan_starter'> = { journeys: 'plan_business', sandbox: 'plan_pro', landing: 'plan_starter' }

export const errorCode = (e: unknown): string | undefined => (e as { response?: { data?: { code?: string } } })?.response?.data?.code

/** Message for an API error: our own codes first, then the app-wide mapping. */
export function useJourneyError() {
  const { t } = useT(common)
  return (e: unknown, fallback?: string) => {
    const code = errorCode(e)
    const key = code ? (`err_${code}` as keyof typeof common.en) : null
    if (key && key in common.en) return t(key)
    return apiError(e, fallback)
  }
}

function GateCard({ icon: Icon, title, desc, action }: { icon: React.ElementType; title: string; desc: string; action?: React.ReactNode }) {
  return (
    <div className="flex min-h-[55vh] items-center justify-center py-8">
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

/**
 * When the main query failed with a plan / setup error, the screen to show
 * instead of the page (null for other errors, which the page shows itself).
 */
export function GateFor({ error, feature, onRetry }: { error: unknown; feature: Feature; onRetry?: () => void }) {
  const { t } = useT(common)
  const code = errorCode(error)
  if (code === 'plan_feature') {
    return <GateCard icon={LockClosedIcon}
      title={t('upgrade_title', { feature: t(`feature_${feature}`), plan: t(PLAN[feature]) })}
      desc={t(`upgrade_desc_${feature}`)}
      action={<Button href="/dashboard/billing" icon={SparklesIcon} size="lg">{t('upgrade_cta')}</Button>} />
  }
  if (code === 'not_migrated') return <GateCard icon={WrenchScrewdriverIcon} title={t('not_ready_title')} desc={t('not_ready_desc')} />
  return <Card><LoadError onRetry={onRetry} /></Card>
}
