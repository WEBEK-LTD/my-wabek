// Number health & send quality flags and limits in the admin plan editor (migration 130).
import { BeakerIcon, BanknotesIcon, ClockIcon, FireIcon, MoonIcon, SignalIcon, SparklesIcon } from '@heroicons/react/24/outline'
import { Field, Input, Switch } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/number-health/admin-plan'
import { NH_PLAN_FEATURES, NH_PLAN_LIMITS, type NhPlanFeature, type NhPlanLimit } from '@/lib/number-health/plan-fields'

const ICONS: Record<NhPlanFeature, React.ElementType> = {
  allow_number_health: SignalIcon, allow_warmup: FireIcon, allow_send_rules: MoonIcon, allow_template_assistant: SparklesIcon,
  allow_messaging_cost: BanknotesIcon, allow_best_send_time: ClockIcon, allow_ab_tests: BeakerIcon,
}

export function AdminPlanNumberHealthFields({ value, onChange }: { value: Record<string, unknown>; onChange: (key: NhPlanFeature | NhPlanLimit, v: boolean | number) => void }) {
  const { t } = useT(messages)
  return (
    <section className="space-y-3">
      <h3 className="eyebrow">{t('section')}</h3>
      <div className="grid gap-2 sm:grid-cols-2">
        {NH_PLAN_FEATURES.map(k => {
          const Icon = ICONS[k]
          return (
            <div key={k} className="flex items-center gap-3 rounded-xl border border-line-soft bg-surface-2 px-3.5 py-3">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-chip text-brand-ink"><Icon className="h-4 w-4" aria-hidden="true" /></span>
              <Switch className="flex-1" size="sm" checked={value[k] === true} onChange={v => onChange(k, v)} label={t(k)} description={t(`${k}_desc`)} />
            </div>
          )
        })}
      </div>
      <div className="grid grid-cols-2 gap-3">
        {NH_PLAN_LIMITS.map(k => {
          const v = Number(value[k] ?? 0)
          return (
            <Field key={k} label={t(k)}>
              <Input type="number" dir="ltr" min={-1} value={v}
                onChange={e => onChange(k, Math.max(-1, Math.min(1e9, parseInt(e.target.value) || 0)))}
                endAdornment={
                  <button type="button" onClick={() => onChange(k, v === -1 ? 0 : -1)} aria-pressed={v === -1} aria-label={t('unlimited')}
                    className={v === -1 ? 'rounded-md bg-chip px-1.5 text-xs font-semibold text-chip-ink' : 'rounded-md px-1.5 text-xs text-muted hover:text-ink'}>∞</button>
                } />
            </Field>
          )
        })}
      </div>
    </section>
  )
}
