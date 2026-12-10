// Shared states for CRM panels: plan-locked, not-migrated, load error.
import { LockClosedIcon, WrenchScrewdriverIcon } from '@heroicons/react/24/outline'
import { Button, EmptyState } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { useT } from '@/lib/i18n-local'
import common from '@/locales/dashboard/crm-support/common'

/** The API error code of a failed request (plan_feature, not_migrated, member_forbidden…). */
export function errorCode(err: unknown): string | null {
  const e = err as { response?: { data?: { code?: string } } } | null
  return e?.response?.data?.code || null
}

/** Picks the right state for a failed CRM query. */
export function CrmErrorState({ error, onRetry, size = 'md' }: { error: unknown; onRetry?: () => void; size?: 'sm' | 'md' }) {
  const { t } = useT(common)
  const code = errorCode(error)
  if (code === 'plan_feature') {
    return <EmptyState size={size} icon={LockClosedIcon} title={t('locked_title')} description={t('locked_desc')}
      action={<Button size="sm" href="/dashboard/billing">{t('locked_action')}</Button>} />
  }
  if (code === 'not_migrated') {
    return <EmptyState size={size} icon={WrenchScrewdriverIcon} title={t('not_ready_title')} description={t('not_ready_desc')} />
  }
  if (code === 'member_forbidden') {
    return <EmptyState size={size} icon={LockClosedIcon} title={t('no_access')} />
  }
  return <LoadError size={size} onRetry={onRetry} />
}
