// CRM growth flags and limits in the admin plan editor (migration 186).
import { DocumentTextIcon, GiftIcon, ShoppingCartIcon, SparklesIcon, StarIcon, UserPlusIcon } from '@heroicons/react/24/outline'
import { Field, Input, Switch } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/growth/admin-plan'
import { GROWTH_FEATURES, GROWTH_LIMITS, type GrowthFeature, type GrowthLimit } from '@/lib/growth/plan-fields'

const ICONS: Record<GrowthFeature, React.ElementType> = {
  allow_quotes: DocumentTextIcon, allow_loyalty: GiftIcon, allow_referrals: UserPlusIcon,
  allow_review_requests: StarIcon, allow_auto_campaigns: SparklesIcon, allow_cart_recovery: ShoppingCartIcon,
}

export function AdminPlanGrowthFields({ value, onChange }: { value: Record<string, unknown>; onChange: (key: GrowthFeature | GrowthLimit, v: boolean | number) => void }) {
  const { t } = useT(messages)
  return (
    <section className="space-y-3">
      <h3 className="eyebrow">{t('section')}</h3>
      <div className="grid gap-2 sm:grid-cols-2">
        {GROWTH_FEATURES.map(k => {
          const Icon = ICONS[k]
          return (
            <div key={k} className="flex items-center gap-3 rounded-xl border border-line-soft bg-surface-2 px-3.5 py-3">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-chip text-brand-ink"><Icon className="h-4 w-4" aria-hidden="true" /></span>
              <Switch className="flex-1" size="sm" checked={value[k] === true} onChange={v => onChange(k, v)} label={t(k)} description={t(`${k}_desc`)} />
            </div>
          )
        })}
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {GROWTH_LIMITS.map(k => {
          const v = Number(value[k] ?? 0)
          const cap = k === 'max_cart_reminders'
          return (
            <Field key={k} label={t(k)}>
              <Input type="number" dir="ltr" min={cap ? 0 : -1} max={cap ? 3 : undefined} value={v}
                onChange={e => onChange(k, Math.max(cap ? 0 : -1, Math.min(cap ? 3 : 1e9, parseInt(e.target.value) || 0)))}
                endAdornment={!cap ? (
                  <button type="button" onClick={() => onChange(k, v === -1 ? 0 : -1)} aria-pressed={v === -1} aria-label={t('unlimited')}
                    className={v === -1 ? 'rounded-md bg-chip px-1.5 text-xs font-semibold text-chip-ink' : 'rounded-md px-1.5 text-xs text-muted hover:text-ink'}>∞</button>
                ) : undefined} />
            </Field>
          )
        })}
      </div>
    </section>
  )
}
