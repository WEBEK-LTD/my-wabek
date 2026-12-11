// "Sample" marker on rows created by the setup guide's sample data (is_sample).
import { BeakerIcon } from '@heroicons/react/20/solid'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/onboarding/sample-badge'

export function SampleBadge({ className = '' }: { className?: string }) {
  const { t } = useT(messages)
  return (
    <span title={t('sample_hint')}
      className={`inline-flex shrink-0 items-center gap-1 rounded-full border border-dashed border-amber-400/70 bg-amber-50 px-1.5 py-0.5 text-[10.5px] font-semibold uppercase tracking-wide text-amber-700 dark:border-amber-400/40 dark:bg-amber-400/10 dark:text-amber-300 ${className}`}>
      <BeakerIcon className="h-3 w-3" aria-hidden="true" />
      {t('sample')}
    </span>
  )
}
