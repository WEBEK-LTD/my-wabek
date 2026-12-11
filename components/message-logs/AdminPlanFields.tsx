// Message logs (migration 377) flag in the admin plan editor.
import { DocumentMagnifyingGlassIcon } from '@heroicons/react/24/outline'
import { Switch } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/message-logs/admin-plan'
import { LOGS_PLAN_FEATURES, type LogsPlanFeature } from '@/lib/message-logs/plan-fields'

export function AdminPlanMessageLogsFields({ value, onChange }: { value: Record<string, unknown>; onChange: (key: LogsPlanFeature, v: boolean) => void }) {
  const { t } = useT(messages)
  return (
    <section className="space-y-3">
      <h3 className="eyebrow">{t('section')}</h3>
      <div className="grid gap-2 sm:grid-cols-2">
        {LOGS_PLAN_FEATURES.map(k => (
          <div key={k} className="flex items-center gap-3 rounded-xl border border-line-soft bg-surface-2 px-3.5 py-3">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-chip text-brand-ink"><DocumentMagnifyingGlassIcon className="h-4 w-4" aria-hidden="true" /></span>
            <Switch className="flex-1" size="sm" checked={value[k] === true} onChange={v => onChange(k, v)} label={t(k)} description={t(`${k}_desc`)} />
          </div>
        ))}
      </div>
    </section>
  )
}
