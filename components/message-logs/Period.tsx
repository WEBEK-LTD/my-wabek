// The period of Dashboard → Logs (all tabs): presets or two days of this
// browser's time zone, the zone the table prints its times in. The API cuts a
// period to 92 days (lib/message-logs/query.ts); the From field says so.
import { useState } from 'react'
import { Field, Input, Select } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import { deviceTimeZone } from '@/lib/timezones'
import { addDays, localDay } from '@/lib/reports/core/dates'
import { MAX_RANGE_DAYS } from '@/lib/message-logs/query'
import messages from '@/locales/dashboard/message-logs/page'

type Range = '1' | '7' | '30' | '90' | 'custom'
const RANGES: Range[] = ['1', '7', '30', '90', 'custom']

export function useLogPeriod() {
  const [tz] = useState(() => deviceTimeZone() || 'UTC')
  const today = localDay(Date.now(), tz)
  const [range, setRange] = useState<Range>('7')
  const [custom, setCustom] = useState({ from: today, to: today })
  const to = range === 'custom' ? custom.to : today
  const chosen = range === 'custom' ? (custom.from > to ? to : custom.from) : addDays(today, 1 - Number(range))
  const earliest = addDays(to, 1 - MAX_RANGE_DAYS)
  const from = chosen < earliest ? earliest : chosen
  return {
    tz, today, range, from, to, custom, earliest, cut: chosen < earliest,
    // A custom period starts from the one on screen.
    pick: (r: Range) => { if (r === 'custom') setCustom({ from, to }); setRange(r) },
    setCustom,
  }
}

export function PeriodFields({ period: p, label }: { period: ReturnType<typeof useLogPeriod>; label: string }) {
  const { t, fmtDate } = useT(messages)
  return (
    <>
      <Field label={label}>
        <Select value={p.range} onChange={e => p.pick(e.target.value as Range)} options={RANGES.map(r => ({ value: r, label: t(`range_${r}`) }))} />
      </Field>
      {p.range === 'custom' ? (
        <>
          <Field label={t('f_from')} hint={t('f_from_hint', { n: MAX_RANGE_DAYS })} error={p.cut ? t('f_from_cut', { n: MAX_RANGE_DAYS, date: fmtDate(`${p.from}T12:00:00`) }) : undefined}>
            <Input type="date" dir="ltr" value={p.custom.from} min={p.earliest} max={p.custom.to} onChange={e => e.target.value && p.setCustom(c => ({ ...c, from: e.target.value }))} />
          </Field>
          <Field label={t('f_to')}>
            <Input type="date" dir="ltr" value={p.custom.to} min={p.custom.from} max={p.today} onChange={e => e.target.value && p.setCustom(c => ({ ...c, to: e.target.value > p.today ? p.today : e.target.value }))} />
          </Field>
        </>
      ) : null}
    </>
  )
}
