// Weekly business hours: 24/7 ({}), or one opening range per day (a closed day is an empty list).
import { Input, Switch, cn } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/voice-video/voice'

const DAYS = ['sat', 'sun', 'mon', 'tue', 'wed', 'thu', 'fri'] as const
type Day = (typeof DAYS)[number]
export type Hours = Partial<Record<Day, { start: string; end: string }[]>>

export const DEFAULT_HOURS: Hours = {
  sun: [{ start: '09:00', end: '18:00' }], mon: [{ start: '09:00', end: '18:00' }], tue: [{ start: '09:00', end: '18:00' }],
  wed: [{ start: '09:00', end: '18:00' }], thu: [{ start: '09:00', end: '18:00' }],
}

export function HoursEditor({ value, onChange }: { value: Hours; onChange: (h: Hours) => void }) {
  const { t } = useT(messages)
  const always = !Object.keys(value || {}).length
  const set = (d: Day, r: { start: string; end: string } | null) => {
    onChange({ ...value, [d]: r ? [r] : [] })
  }
  return (
    <div className="flex flex-col gap-3">
      <Switch checked={always} onChange={v => onChange(v ? {} : DEFAULT_HOURS)} label={t('hours_always')} />
      {!always && (
        <ul className="flex flex-col divide-y divide-line-soft rounded-xl border border-line-soft">
          {DAYS.map(d => {
            const r = value[d]?.[0]
            return (
              <li key={d} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
                <Switch size="sm" checked={!!r} onChange={on => set(d, on ? { start: '09:00', end: '18:00' } : null)} label={t(`day_${d}`)} className="w-28" />
                {r ? (
                  <div className="flex items-center gap-2" dir="ltr">
                    <Input type="time" size="sm" aria-label={`${t(`day_${d}`)} ${t('hours_from')}`} value={r.start} onChange={e => set(d, { ...r, start: e.target.value })} wrapperClassName="w-28" />
                    <span className="text-muted">–</span>
                    <Input type="time" size="sm" aria-label={`${t(`day_${d}`)} ${t('hours_to')}`} value={r.end} onChange={e => set(d, { ...r, end: e.target.value })} wrapperClassName="w-28" />
                    {r.start && r.end && r.end < r.start && <span className="text-xs text-muted" dir="auto">{t('hours_next_day')}</span>}
                  </div>
                ) : <span className={cn('text-sm text-muted')}>{t('day_closed')}</span>}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
