// Shared building blocks of the CRM automation pages: data hooks, access,
// error text, plan lock, weekly hours editor, people pickers, delays.
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from 'react-query'
import axios from 'axios'
import { LockClosedIcon, SparklesIcon, CheckIcon } from '@heroicons/react/24/outline'
import { Avatar, Badge, Button, Card, Input, Select, Switch, cn } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import { useAuthStore } from '@/lib/store'
import { userCan } from '@/lib/team-permissions'
import { friendlyError, errorBody } from '@/components/campaigns/shared'
import type { AutomationPlan } from '@/lib/crm-automation/plan-fields'
import type { BusinessHours } from '@/lib/crm-automation/logic'
import dict from '@/locales/dashboard/crm-automation/common'

export type AutoKey = keyof typeof dict.en
export const useAutoT = () => useT(dict)

/* ── Data ─────────────────────────────────────────────────── */

export interface MetaPerson { id: string; name: string; email: string; avatar_url: string | null; role: string }
export interface MetaStage { id: string; pipeline_id: string; name: string; position: number; color: string }
export interface MetaPipeline { id: string; name: string; currency: string; stages: MetaStage[] }
export interface AutomationMeta {
  plan: AutomationPlan; me: string; owner_id: string; can_edit: boolean
  people: MetaPerson[]; pipelines: MetaPipeline[]
  sequences: { id: string; name: string; is_active: boolean }[]
  instances: { id: string; name: string; phone: string | null; status: string; provider: 'wa_web' | 'cloud_api' }[]
  usage: { rules: number; sequences: number }
}

const noRetryOn4xx = (count: number, err: unknown) => {
  const s = (err as { response?: { status?: number } })?.response?.status
  return !(s && s >= 400 && s < 500) && count < 2
}
export const autoRetry = noRetryOn4xx

export function useAutomationMeta() {
  return useQuery<AutomationMeta>(['crm-automation', 'meta'], () => axios.get('/api/crm/automation/meta').then(r => r.data), { staleTime: 30_000, retry: noRetryOn4xx })
}

/** Edit rights on the CRM automation section (owners / admins always). */
export function useAutoCanEdit(meta?: AutomationMeta) {
  const u = useAuthStore(s => s.user)
  return meta ? meta.can_edit : userCan(u as never, 'crm_automation', 'edit')
}

/* ── Errors ───────────────────────────────────────────────── */

export function autoErrorText(e: unknown, t: (k: AutoKey, v?: Record<string, string | number>) => string): string {
  const d = errorBody(e) as (ReturnType<typeof errorBody> & { limit?: number; code?: string }) | undefined
  switch (d?.code) {
    case 'automation_not_migrated': return t('err_not_migrated')
    case 'plan_feature': return t('err_plan')
    case 'plan_limit': return t('err_plan_limit', { limit: d.limit ?? 0 })
    case 'member_forbidden': return t('err_forbidden')
    case 'invalid_fields': return t('err_invalid')
    case 'not_found': return t('err_not_found')
  }
  return friendlyError(e, t('err_generic'))
}
export const errFields = (e: unknown): { field: string; code: string }[] =>
  ((errorBody(e) as unknown as { fields?: { field: string; code: string }[] } | undefined)?.fields) || []

/* ── Plan lock ────────────────────────────────────────────── */

export function PlanLocked({ plan, title, desc }: { plan: 'starter' | 'pro' | 'business'; title?: string; desc?: string }) {
  const { t } = useAutoT()
  return (
    <Card className="flex flex-col items-center gap-3 px-6 py-12 text-center">
      <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-violet-bg text-violet"><SparklesIcon className="h-6 w-6" aria-hidden="true" /></span>
      <Badge tone="violet" icon={LockClosedIcon}>{t(`plan_${plan}` as AutoKey)}</Badge>
      <h2 className="text-lg font-semibold text-ink">{title || t('locked_title', { plan: t(`plan_${plan}` as AutoKey) })}</h2>
      <p className="max-w-md text-sm text-muted">{desc || t('locked_desc')}</p>
      <Button href="/dashboard/billing" variant="primary">{t('upgrade')}</Button>
    </Card>
  )
}

/* ── Time ─────────────────────────────────────────────────── */

export function fmtDelay(minutes: number, t: (k: AutoKey, v?: Record<string, string | number>) => string): string {
  const m = Math.max(0, Math.round(minutes))
  if (!m) return t('immediately')
  const d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mi = m % 60
  return [d ? t('days_n', { n: d }) : '', h ? t('hours_n', { n: h }) : '', mi ? t('minutes_n', { n: mi }) : ''].filter(Boolean).join(' ')
}

const DELAY_UNIT = { m: 1, h: 60, d: 1440 }
type DelayUnit = keyof typeof DELAY_UNIT
const delayUnit = (minutes: number): DelayUnit => (minutes && minutes % 1440 === 0 ? 'd' : minutes && minutes % 60 === 0 ? 'h' : 'm')

/** Number + unit editor for a delay stored in minutes. */
export function DelayInput({ minutes, onChange, disabled, label, allowZero = true }: { minutes: number; onChange: (m: number) => void; disabled?: boolean; label: string; allowZero?: boolean }) {
  const { t } = useAutoT()
  // Number and unit stay as they were typed ("0.33 days" is 475 minutes): only another value from outside changes the unit.
  const [unit, setUnit] = useState<DelayUnit>(() => delayUnit(minutes))
  const sent = useRef(minutes)
  useEffect(() => {
    if (minutes !== sent.current && minutes % DELAY_UNIT[unit]) setUnit(delayUnit(minutes))
    sent.current = minutes
  }, [minutes]) // eslint-disable-line react-hooks/exhaustive-deps
  const amount = Math.round((minutes / DELAY_UNIT[unit]) * 100) / 100
  const change = (n: number, u: DelayUnit) => {
    setUnit(u)
    sent.current = Math.max(0, Math.min(525600, Math.round(n * DELAY_UNIT[u]))) || (allowZero ? 0 : DELAY_UNIT[u])
    onChange(sent.current)
  }
  return (
    <div className="flex items-center gap-2">
      <div className="w-24"><Input size="sm" type="number" dir="ltr" min={allowZero ? 0 : 1} max={525600 / DELAY_UNIT[unit]} step="any" value={amount} disabled={disabled} aria-label={label}
        onChange={e => change(Number(e.target.value) || 0, unit)} /></div>
      <div className="w-32"><Select size="sm" value={unit} disabled={disabled} aria-label={label}
        onChange={e => change(amount, e.target.value as DelayUnit)}
        options={[{ value: 'm', label: t('unit_minutes') }, { value: 'h', label: t('unit_hours') }, { value: 'd', label: t('unit_days') }]} /></div>
    </div>
  )
}

/* ── Weekly hours (business hours, shifts, send windows) ──── */

export function timeZones(): string[] {
  try {
    const list = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone')
    if (list?.length) return ['UTC', ...list.filter(z => z !== 'UTC')]
  } catch { /* old browsers */ }
  return ['UTC', 'Europe/Istanbul', 'Asia/Riyadh', 'Asia/Dubai', 'Africa/Cairo', 'Europe/Paris', 'Europe/London', 'America/New_York']
}

export function defaultHours(): BusinessHours {
  let tz = 'UTC'
  try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' } catch { /* keep UTC */ }
  return { timezone: tz, days: [0, 1, 2, 3, 4, 5, 6].map(d => ({ open: d >= 1 && d <= 5, start: '09:00', end: '17:00' })) }
}

export function HoursEditor({ value, onChange, disabled, idPrefix = 'hours' }: { value: BusinessHours; onChange: (h: BusinessHours) => void; disabled?: boolean; idPrefix?: string }) {
  const { t, lang } = useAutoT()
  const tzs = useMemo(timeZones, [])
  // Week starts on Sunday in Arabic-speaking countries, Monday elsewhere.
  const order = lang === 'ar' ? [0, 1, 2, 3, 4, 5, 6] : [1, 2, 3, 4, 5, 6, 0]
  const setDay = (i: number, patch: Partial<BusinessHours['days'][number]>) => onChange({ ...value, days: value.days.map((d, j) => (j === i ? { ...d, ...patch } : d)) })
  const copyMonday = () => onChange({ ...value, days: value.days.map(d => (d.open ? { ...d, start: value.days[1].start, end: value.days[1].end } : d)) })
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex min-w-[220px] flex-1 flex-col gap-1 text-[13px] font-medium text-ink" htmlFor={`${idPrefix}-tz`}>
          {t('timezone')}
          <Select id={`${idPrefix}-tz`} size="sm" disabled={disabled} value={value.timezone} onChange={e => onChange({ ...value, timezone: e.target.value })}
            options={(tzs.includes(value.timezone) ? tzs : [value.timezone, ...tzs]).map(z => ({ value: z, label: z.replace(/_/g, ' ') }))} />
        </label>
        <Button size="sm" variant="ghost" disabled={disabled || !value.days[1]?.open} onClick={copyMonday}>{t('copy_to_all')}</Button>
      </div>
      <ul className="flex flex-col gap-1.5">
        {order.map(i => {
          const d = value.days[i]
          return (
            <li key={i} className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl bg-surface-2 px-3 py-2">
              <Switch size="sm" checked={d.open} disabled={disabled} onChange={v => setDay(i, { open: v })} label={<span className="inline-block min-w-[84px] text-sm font-medium text-ink">{t(`day_${i}` as AutoKey)}</span>} />
              {d.open ? (
                <span className="ms-auto flex items-center gap-2" dir="ltr">
                  <input type="time" disabled={disabled} aria-label={`${t(`day_${i}` as AutoKey)} ${t('from')}`} value={d.start} onChange={e => setDay(i, { start: e.target.value })}
                    className="h-8 rounded-[10px] border border-line bg-surface px-2 text-sm text-ink disabled:opacity-60" />
                  <span className="text-muted" aria-hidden="true">–</span>
                  <input type="time" disabled={disabled} aria-label={`${t(`day_${i}` as AutoKey)} ${t('to')}`} value={d.end} onChange={e => setDay(i, { end: e.target.value })}
                    className="h-8 rounded-[10px] border border-line bg-surface px-2 text-sm text-ink disabled:opacity-60" />
                </span>
              ) : <span className="ms-auto text-xs text-muted">{t('closed')}</span>}
              {d.open && d.end > '00:00' && d.end <= d.start && <span className="w-full text-end text-xs text-muted">{t('next_day')}</span>}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/** Compact week strip: which days are open and their hours. */
export function WeekStrip({ hours }: { hours: BusinessHours | null }) {
  const { t, lang } = useAutoT()
  const order = lang === 'ar' ? [0, 1, 2, 3, 4, 5, 6] : [1, 2, 3, 4, 5, 6, 0]
  if (!hours) return <span className="text-xs text-muted">{t('no_shift')}</span>
  return (
    <ul className="flex flex-wrap gap-1" aria-label={t('timezone') + ': ' + hours.timezone}>
      {order.map(i => {
        const d = hours.days[i]
        return (
          <li key={i} title={d.open ? `${t(`day_${i}` as AutoKey)} ${d.start}–${d.end}` : `${t(`day_${i}` as AutoKey)} · ${t('closed')}`}
            className={cn('rounded-md px-1.5 py-0.5 text-[11px] font-medium', d.open ? 'bg-chip text-chip-ink' : 'bg-surface-3 text-muted line-through')}>
            {t(`dshort_${i}` as AutoKey)}
          </li>
        )
      })}
    </ul>
  )
}

/* ── People ───────────────────────────────────────────────── */

/** Toggle chips for choosing several people (empty = everyone when `emptyMeansAll`). */
export function PeoplePicker({ people, value, onChange, disabled, me, emptyLabel }: {
  people: MetaPerson[]; value: string[]; onChange: (ids: string[]) => void; disabled?: boolean; me?: string; emptyLabel?: string
}) {
  const { t } = useAutoT()
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2" role="group">
        {people.map(p => {
          const on = value.includes(p.id)
          return (
            <button key={p.id} type="button" disabled={disabled} aria-pressed={on}
              onClick={() => onChange(on ? value.filter(x => x !== p.id) : [...value, p.id])}
              className={cn('inline-flex items-center gap-2 rounded-full border py-1 pe-3 ps-1 text-[13px] transition-colors disabled:opacity-60',
                on ? 'border-brand-teal bg-chip text-chip-ink' : 'border-line bg-surface text-body hover:border-line-strong')}>
              <Avatar name={p.name} src={p.avatar_url} size="xs" />
              <span className="max-w-[160px] truncate" dir="auto">{p.id === me ? t('you') : p.name}</span>
              {on && <CheckIcon className="h-3.5 w-3.5" aria-hidden="true" />}
            </button>
          )
        })}
      </div>
      {emptyLabel && !value.length && <p className="text-xs text-muted">{emptyLabel}</p>}
    </div>
  )
}

/** Select options for "who": deal owner / contact owner / account owner / a person. */
export function personTargetOptions(people: MetaPerson[], t: (k: AutoKey) => string, opts: { special?: boolean } = { special: true }) {
  return [
    ...(opts.special ? [{ value: 'deal_owner', label: t('deal_owner') }, { value: 'contact_owner', label: t('contact_owner') }, { value: 'account_owner', label: t('account_owner') }] : []),
    ...people.map(p => ({ value: p.id, label: p.name })),
  ]
}

export function PersonName({ id, people, me }: { id: string | null | undefined; people: MetaPerson[]; me?: string }) {
  const { t } = useAutoT()
  if (!id) return <span className="text-muted">{t('unassigned')}</span>
  const p = people.find(x => x.id === id)
  if (!p) return <span className="text-muted">—</span>
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      <Avatar name={p.name} src={p.avatar_url} size="xs" />
      <span className="truncate" dir="auto">{p.id === me ? t('you') : p.name}</span>
    </span>
  )
}

/** Card section header that wraps (long descriptions, actions under the title on phones). */
export function SectionHead({ icon: Icon, title, desc, action }: { icon: React.ElementType; title: React.ReactNode; desc?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-start gap-x-4 gap-y-3 px-5 pt-5 sm:px-6">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-chip text-chip-ink"><Icon className="h-5 w-5" aria-hidden="true" /></span>
      <div className="min-w-0 flex-1 basis-56">
        <h2 className="text-base font-semibold text-ink">{title}</h2>
        {desc && <p className="mt-0.5 text-[13px] leading-relaxed text-muted">{desc}</p>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  )
}

export const STATUS_TONE = { success: 'success', partial: 'warning', failed: 'danger', skipped: 'neutral' } as const
