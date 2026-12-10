import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { CalendarDaysIcon, CheckCircleIcon, ClipboardDocumentIcon, ClockIcon, MoonIcon, SparklesIcon } from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import { Badge, Button, Card, CardHeader, Field, Input, PageHeader, Select, Skeleton, Switch, cn } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { PlanLock, type NhAccess } from '@/components/number-health/shared'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/number-health/rules'
import common from '@/locales/dashboard/number-health/common'
import { sendWindow, upcomingOccasions, hijri, isRamadan, sanitizeRules, type SendRules } from '@/lib/number-health/send-window'

interface SettingsResp { access: NhAccess; settings: { rules: SendRules; rules_enabled: boolean } }

// Sample recipients for the live preview (one number per country).
const PREVIEW = [
  { iso: 'SA', phone: '966500000000' }, { iso: 'AE', phone: '971500000000' }, { iso: 'EG', phone: '201000000000' },
  { iso: 'MA', phone: '212600000000' }, { iso: 'TR', phone: '905300000000' }, { iso: 'FR', phone: '33600000000' },
  { iso: 'GB', phone: '447700000000' }, { iso: 'US', phone: '12025550000' },
]
const TIMEZONES = ['UTC', 'Asia/Riyadh', 'Asia/Dubai', 'Asia/Qatar', 'Asia/Kuwait', 'Asia/Bahrain', 'Asia/Muscat', 'Africa/Cairo', 'Africa/Casablanca', 'Africa/Algiers', 'Africa/Tunis', 'Asia/Amman', 'Asia/Beirut', 'Asia/Baghdad', 'Europe/Istanbul', 'Europe/Paris', 'Europe/London', 'Europe/Berlin', 'America/New_York', 'America/Los_Angeles', 'Asia/Karachi', 'Asia/Kolkata', 'Asia/Jakarta', 'Asia/Kuala_Lumpur']

/** Locale tag with the Umm al-Qura calendar (keeps an existing -u- extension such as Latin digits). */
const hijriLocale = (l: string) => (l.includes('-u-') ? `${l}-ca-islamic-umalqura` : `${l}-u-ca-islamic-umalqura`)

function useRegionName(locale: string) {
  return useMemo(() => {
    try { const d = new Intl.DisplayNames([locale], { type: 'region' }); return (c: string) => d.of(c) || c } catch { return (c: string) => c }
  }, [locale])
}

export default function SendRulesPage() {
  const { t, locale, fmtDate, fmtNumber } = useT(messages)
  const { t: tc } = useT(common)
  const canEdit = usePermissions().can('send_quality', 'edit')
  const region = useRegionName(locale)
  const listFmt = (xs: string[]) => { try { return new Intl.ListFormat(locale, { style: 'narrow', type: 'unit' }).format(xs) } catch { return xs.join(', ') } }
  const { data, isLoading, isError, refetch } = useQuery<SettingsResp>('nh-settings', () => axios.get('/api/number-health/settings').then(r => r.data))
  const [rules, setRules] = useState<SendRules | null>(null)
  const [enabled, setEnabled] = useState(false)
  const [now, setNow] = useState(() => new Date())
  useEffect(() => { if (data?.settings) { setRules(sanitizeRules(data.settings.rules)); setEnabled(!!data.settings.rules_enabled) } }, [data])
  useEffect(() => { const i = setInterval(() => setNow(new Date()), 60_000); return () => clearInterval(i) }, [])

  const save = useMutation(() => axios.put('/api/number-health/settings', { rules, rules_enabled: enabled }), {
    onSuccess: () => { toast.success(t('saved')); refetch() },
    onError: () => { toast.error(tc('save_failed')) },
  })

  const occasions = useMemo(() => upcomingOccasions(new Date(), 365), [])
  const ramadanStart = occasions.find(o => o.id === 'ramadan_start')
  const inRamadan = isRamadan(now, 'Asia/Riyadh')
  const hijriText = useMemo(() => {
    try { return new Intl.DateTimeFormat(hijriLocale(locale), { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Riyadh' }).format(now) } catch { const h = hijri(now); return `${h.d}/${h.m}/${h.y}` }
  }, [locale, now])
  const daysUntil = (d: string) => Math.round((Date.parse(`${d}T00:00:00Z`) - Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())) / 86400_000)
  const hijriOf = (d: string) => { try { return new Intl.DateTimeFormat(hijriLocale(locale), { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${d}T12:00:00Z`)) } catch { return '' } }
  const timeIn = (d: Date, tz: string) => { try { return new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', weekday: 'short', timeZone: tz }).format(d) } catch { return '' } }

  const locked = data && !data.access.features.allow_send_rules
  const disabled = !canEdit
  const set = (p: Partial<SendRules>) => setRules(r => (r ? { ...r, ...p } : r))

  const copy = async (text: string) => { try { await navigator.clipboard.writeText(text); toast.success(t('copied')) } catch { /* clipboard blocked */ } }

  return (
    <DashboardLayout title={t('title')}>
      <div className="flex flex-col gap-6">
        <PageHeader eyebrow={tc('eyebrow')} title={t('title')} description={t('description')}
          actions={rules && !locked && canEdit ? <Button icon={CheckCircleIcon} loading={save.isLoading} onClick={() => save.mutate()}>{t('save')}</Button> : undefined} />

        {/* Today: Gregorian + Hijri, Ramadan status */}
        <Card variant="deep" padding="lg" className="relative overflow-hidden">
          <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-4">
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-white/10 text-deep-ink"><MoonIcon className="h-6 w-6" aria-hidden="true" /></span>
              <div>
                <p className="text-xs text-deep-muted">{t('today')} · {fmtDate(now)}</p>
                <p className="mt-0.5 text-xl font-bold text-deep-ink">{hijriText}</p>
                <p className="text-xs text-deep-muted">{t('hijri_today')}</p>
              </div>
            </div>
            <div className="rounded-2xl bg-white/10 px-4 py-3 text-sm text-deep-ink">
              {inRamadan ? t('ramadan_now') : ramadanStart ? t('ramadan_in', { n: fmtNumber(daysUntil(ramadanStart.date)) }) : null}
              {rules?.ramadan_mode === 'off' && <span className="block text-xs text-deep-muted">{t('ramadan_off_note')}</span>}
            </div>
          </div>
        </Card>

        {!canEdit && data && !locked && <p className="rounded-xl bg-surface-2 px-4 py-2.5 text-sm text-muted">{tc('view_only')}</p>}

        {isError ? <Card><LoadError onRetry={() => refetch()} /></Card>
          : isLoading || !data ? <div className="grid gap-4 lg:grid-cols-2"><Card><Skeleton lines={6} /></Card><Card><Skeleton lines={6} /></Card></div>
          : locked ? <PlanLock feature="allow_send_rules" />
          : rules && (
            <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
              <div className="flex flex-col gap-4">
                <Card>
                  <Switch checked={enabled} disabled={disabled} onChange={setEnabled} label={t('apply_default')} description={t('apply_default_desc')} />
                </Card>
                <Card>
                  <CardHeader title={t('quiet_title')} icon={ClockIcon}
                    action={<Switch checked={rules.quiet_enabled} disabled={disabled} onChange={v => set({ quiet_enabled: v })} aria-label={t('quiet_enabled')} />} />
                  <p className="mt-2 text-sm text-muted">{t('quiet_desc')}</p>
                  <div className={cn('mt-5 grid gap-4 sm:grid-cols-3', !rules.quiet_enabled && 'opacity-50')}>
                    <Field label={t('quiet_from')}><Input type="time" dir="ltr" disabled={disabled || !rules.quiet_enabled} value={rules.quiet_start} onChange={e => set({ quiet_start: e.target.value })} /></Field>
                    <Field label={t('quiet_to')}><Input type="time" dir="ltr" disabled={disabled || !rules.quiet_enabled} value={rules.quiet_end} onChange={e => set({ quiet_end: e.target.value })} /></Field>
                    <Field label={t('default_tz')}><Select disabled={disabled} value={rules.default_tz} onChange={e => set({ default_tz: e.target.value })} options={TIMEZONES.map(z => ({ value: z, label: z.replace(/_/g, ' ') }))} /></Field>
                  </div>
                  <div className={cn('mt-4', !rules.quiet_enabled && 'opacity-50')}>
                    <p className="text-sm font-medium text-ink">{t('weekend')}</p>
                    <p className="text-xs text-muted">{t('weekend_hint')}</p>
                    <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label={t('weekend')}>
                      {[0, 1, 2, 3, 4, 5, 6].map(d => {
                        const on = rules.quiet_weekend_days.includes(d)
                        return (
                          <button key={d} type="button" aria-pressed={on} disabled={disabled || !rules.quiet_enabled}
                            onClick={() => set({ quiet_weekend_days: on ? rules.quiet_weekend_days.filter(x => x !== d) : [...rules.quiet_weekend_days, d].sort() })}
                            className={cn('rounded-full border px-3 py-1.5 text-sm transition-colors disabled:cursor-not-allowed', on ? 'border-brand-teal bg-chip font-semibold text-chip-ink' : 'border-line bg-surface text-body hover:border-line-strong')}>
                            {tc(`day_short_${d}` as never)}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                </Card>
                <Card>
                  <CardHeader title={t('ramadan_title')} icon={MoonIcon} />
                  <p className="mt-2 text-sm text-muted">{t('ramadan_desc')}</p>
                  <div className="mt-5 grid gap-4 sm:grid-cols-2">
                    <Field label={t('ramadan_mode')}>
                      <Select disabled={disabled} value={rules.ramadan_mode} onChange={e => set({ ramadan_mode: e.target.value as SendRules['ramadan_mode'] })}
                        options={[{ value: 'auto', label: t('ramadan_mode_auto') }, { value: 'off', label: t('ramadan_mode_off') }, { value: 'on', label: t('ramadan_mode_on') }]} />
                    </Field>
                    <Field label={t('ramadan_scope')}>
                      <Select disabled={disabled || rules.ramadan_mode === 'off'} value={rules.ramadan_scope} onChange={e => set({ ramadan_scope: e.target.value as SendRules['ramadan_scope'] })}
                        options={[{ value: 'muslim_countries', label: t('scope_muslim') }, { value: 'all', label: t('scope_all') }]} />
                    </Field>
                    <Field label={t('ramadan_from')}><Input type="time" dir="ltr" disabled={disabled || rules.ramadan_mode === 'off'} value={rules.ramadan_start} onChange={e => set({ ramadan_start: e.target.value })} /></Field>
                    <Field label={t('ramadan_to')}><Input type="time" dir="ltr" disabled={disabled || rules.ramadan_mode === 'off'} value={rules.ramadan_end} onChange={e => set({ ramadan_end: e.target.value })} /></Field>
                  </div>
                </Card>
              </div>

              <Card padding="none" className="h-fit">
                <div className="p-5 pb-3"><h2 className="font-semibold text-ink">{t('preview_title')}</h2><p className="mt-0.5 text-sm text-muted">{t('preview_desc')}</p></div>
                <ul className="divide-y divide-line-soft">
                  {PREVIEW.map(p => {
                    const w = sendWindow(rules, p.phone, now)
                    return (
                      <li key={p.iso} className="flex items-center justify-between gap-3 px-5 py-3">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-ink">{region(p.iso)}</p>
                          <p className="text-xs text-muted tabular">{timeIn(now, w.tz)}</p>
                        </div>
                        {w.ok ? <Badge tone="success" dot>{t('preview_ok')}</Badge> : (
                          <div className="text-end">
                            <Badge tone="warning" dot>{t('preview_wait', { time: w.notBefore ? timeIn(w.notBefore, w.tz) : '—' })}</Badge>
                            <p className="mt-0.5 text-2xs text-muted">{t(`reason_${w.reason || 'quiet_hours'}` as never)}</p>
                          </div>
                        )}
                      </li>
                    )
                  })}
                </ul>
              </Card>
            </div>
          )}

        {/* Seasonal calendar (needs no data) */}
        <Card padding="none">
          <div className="p-5 pb-4"><CardHeader title={t('seasonal_title')} icon={CalendarDaysIcon} /><p className="mt-2 text-sm text-muted">{t('seasonal_desc')}</p></div>
          {occasions.length === 0 ? <p className="px-5 pb-5 text-sm text-muted">{t('seasonal_empty')}</p> : (
            <ul className="divide-y divide-line-soft border-t border-line-soft">
              {occasions.slice(0, 12).map(o => {
                const n = daysUntil(o.date)
                const msg = t(`m_${o.id}` as never)
                return (
                  <li key={`${o.id}-${o.date}`} className="flex flex-col gap-3 px-5 py-4 md:flex-row md:items-center">
                    <div className="flex w-full items-start gap-3 md:w-64 md:shrink-0">
                      <div className="flex w-14 shrink-0 flex-col items-center rounded-xl bg-surface-2 py-1.5 text-center">
                        <span className="text-lg font-bold leading-tight text-ink tabular">{new Date(`${o.date}T12:00:00Z`).getUTCDate()}</span>
                        <span className="text-2xs text-muted">{(() => { try { return new Intl.DateTimeFormat(locale, { month: 'short', timeZone: 'UTC' }).format(new Date(`${o.date}T12:00:00Z`)) } catch { return '' } })()}</span>
                      </div>
                      <div className="min-w-0">
                        <p className="font-semibold text-ink">{t(`o_${o.id}` as never)}</p>
                        <p className="text-xs text-muted">{o.hijri ? hijriOf(o.date) : (o.countries.length ? listFmt(o.countries.map(c => region(c))) : t('everywhere'))}</p>
                        <div className="mt-1 flex flex-wrap gap-1.5">
                          <Badge size="sm" tone={o.category === 'religious' ? 'violet' : o.category === 'national' ? 'brand' : 'warning'}>{t(`cat_${o.category}` as never)}</Badge>
                          <Badge size="sm" tone="neutral">{n <= 0 ? t('today_badge') : n === 1 ? t('tomorrow') : t('in_days', { n: fmtNumber(n) })}</Badge>
                        </div>
                      </div>
                    </div>
                    <p className="min-w-0 flex-1 rounded-xl bg-surface-2 px-3 py-2 text-sm text-body" dir="auto">
                      {msg.split('{{1}}').map((part, i) => <span key={i}>{i > 0 && <span className="rounded-md bg-chip px-1.5 py-0.5 text-xs font-semibold text-chip-ink">{t('name_ph')}</span>}{part}</span>)}
                    </p>
                    <div className="flex shrink-0 gap-2">
                      <Button size="sm" variant="ghost" icon={ClipboardDocumentIcon} onClick={() => copy(msg)}>{t('copy')}</Button>
                      <Button size="sm" variant="secondary" icon={SparklesIcon}
                        href={`/dashboard/template-assistant?body=${encodeURIComponent(msg)}&category=MARKETING&language=${encodeURIComponent(locale.slice(0, 2))}&name=${encodeURIComponent(o.id)}`}>{t('make_template')}</Button>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </Card>
      </div>
    </DashboardLayout>
  )
}
