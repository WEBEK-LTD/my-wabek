// Building blocks shared by the CRM growth pages.
import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { ExclamationTriangleIcon, InformationCircleIcon } from '@heroicons/react/24/outline'
import { StarIcon as StarSolid } from '@heroicons/react/20/solid'
import UpgradeWall from '@/components/UpgradeWall'
import { LoadError } from '@/components/analytics/LoadError'
import { apiError } from '@/components/analytics/format'
import { Button, Input, Tabs, Textarea, cn, type InputProps } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import { currencyDecimals } from '@/lib/commerce/money'
import common from '@/locales/dashboard/growth/common'
import type { GrowthSettings } from '@/lib/growth/settings'
import type { GrowthPlan } from '@/lib/growth/plan'
import type { LangText } from '@/lib/growth/messages'

export const LANGS = ['ar', 'en', 'fr', 'tr'] as const
export type Lang = (typeof LANGS)[number]

export interface GrowthSettingsResponse {
  settings: GrowthSettings
  plan: GrowthPlan
  defaults: Record<string, LangText>
  instances: Array<{ id: string; name: string | null; phone: string | null; connected: boolean; is_default: boolean; provider: 'wa_web' | 'cloud_api' }>
  company: string
}

export function useGrowthSettings() {
  return useQuery<GrowthSettingsResponse>('growth-settings', () => axios.get('/api/growth/settings').then(r => r.data), { staleTime: 30_000 })
}

/** Save a partial settings patch ({ cart: {...} }) and refresh the cache. */
export function useSaveGrowthSettings() {
  const qc = useQueryClient()
  const { t } = useT(common)
  return useMutation((patch: Record<string, unknown>) => axios.put('/api/growth/settings', patch).then(r => r.data as { settings: GrowthSettings }), {
    onSuccess: data => {
      qc.setQueryData<GrowthSettingsResponse | undefined>('growth-settings', old => (old ? { ...old, settings: data.settings } : old))
      toast.success(t('saved'))
    },
    onError: (e: unknown) => void toast.error(growthError(e, t('save_failed'))),
  })
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const isGroup = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** What is typed, with the newly saved values for everything nobody has changed. */
function followSaved<T>(typed: T, before: T, saved: T): T {
  if (same(typed, before)) return saved
  if (!isGroup(typed) || !isGroup(before) || !isGroup(saved)) return typed
  return Object.fromEntries(Object.keys({ ...saved, ...typed }).map(k => [k, followSaved(typed[k], before[k], saved[k])])) as T
}

/**
 * Form over some sections of the CRM settings. A save made elsewhere on the page ("Turn on")
 * keeps what is typed here, and a value the server refuses stays with the reason at its field:
 * `error('brand.logo_url')`.
 */
export function useSettingsForm<K extends keyof GrowthSettings>(settings: GrowthSettings, sections: readonly K[]) {
  const qc = useQueryClient()
  const { t } = useT(common)
  const pick = (s: GrowthSettings) => Object.fromEntries(sections.map(k => [k, s[k]])) as Pick<GrowthSettings, K>
  const saved = pick(settings)
  const [form, setForm] = useState(saved)
  const [problem, setProblem] = useState<{ field: string; text: string } | null>(null)
  const last = useRef(saved)
  useEffect(() => {
    const before = last.current
    last.current = saved
    if (!same(before, saved)) setForm(f => followSaved(f, before, saved))
  }) // `saved` is made on every render; only a different content counts
  const m = useMutation((patch: Partial<GrowthSettings>) => axios.put('/api/growth/settings', patch).then(r => r.data as { settings: GrowthSettings }), {
    onSuccess: data => {
      last.current = pick(data.settings)
      setForm(last.current)
      setProblem(null)
      qc.setQueryData<GrowthSettingsResponse | undefined>('growth-settings', old => (old ? { ...old, settings: data.settings } : old))
      toast.success(t('saved'))
    },
    onError: (e: unknown) => {
      const field = errBody(e)?.field, text = growthError(e, t('save_failed'))
      if (field) setProblem({ field, text })
      toast.error(text)
    },
  })
  return {
    form,
    set: <S extends K>(section: S, patch: Partial<GrowthSettings[S]>) => {
      setForm(f => ({ ...f, [section]: { ...f[section], ...patch } }))
      if (problem && Object.keys(patch).some(k => problem.field === `${String(section)}.${k}`)) setProblem(null)
    },
    dirty: !same(form, saved),
    save: (patch: Partial<GrowthSettings> = form) => m.mutate(patch),
    saving: m.isLoading,
    error: (field: string) => (problem?.field === field ? problem.text : undefined),
  }
}

type ErrBody = { code?: string; error?: string; field?: string } | undefined
const errBody = (e: unknown): ErrBody => (e as { response?: { data?: ErrBody } })?.response?.data

export function isPlanError(e: unknown): boolean {
  const d = errBody(e)
  return (e as { response?: { status?: number } })?.response?.status === 403 && d?.code === 'plan_feature'
}

const CODE_KEYS: Record<string, keyof typeof common.en> = {
  outside_window: 'err_outside_window', no_instance: 'err_no_instance', opted_out: 'err_opted_out', blocked: 'err_blocked',
  plan_limit: 'err_plan_limit', invalid_phone: 'err_invalid_phone', no_phone: 'err_no_phone', no_items: 'err_no_items',
  link_https: 'err_link_https', link_invalid: 'err_link_invalid', color_invalid: 'err_color_invalid', template_name_invalid: 'err_template_name_invalid',
  too_many_words: 'err_too_many_words', cart_steps_order: 'err_cart_steps_order', cart_step_after_stop: 'err_cart_step_after_stop', cart_closed: 'err_cart_closed',
  order_used: 'err_order_used', not_recorded: 'err_not_recorded', coupon_not_found: 'err_coupon_not_found', coupon_inactive: 'err_coupon_inactive',
  coupon_not_started: 'err_coupon_not_started', coupon_expired: 'err_coupon_expired', coupon_used_up: 'err_coupon_used_up',
  coupon_customer_limit: 'err_coupon_customer_limit', coupon_min_order: 'err_coupon_min_order', coupon_not_yours: 'err_coupon_not_yours',
  coupon_code_invalid: 'err_coupon_code_invalid', code_taken: 'err_code_taken', invalid_value: 'err_invalid_value', invalid_dates: 'err_invalid_dates',
  invalid_name: 'err_invalid_name', invalid_points: 'err_invalid_points', invalid_amount: 'err_invalid_amount', insufficient: 'err_insufficient', too_many_rewards: 'err_too_many_rewards',
  send_failed: 'err_send_failed', not_migrated: 'err_not_migrated', plan_feature: 'err_plan_feature',
}

/** Error text for a growth API error, translated when the code is known. */
export function growthError(e: unknown, fallback?: string): string {
  const code = errBody(e)?.code
  const lang = typeof document !== 'undefined' ? document.documentElement.lang : 'en'
  if (code && CODE_KEYS[code] && code !== 'plan_limit') {
    const dict = (common as Record<string, Partial<Record<string, string>>>)[lang] || common.en
    return dict[CODE_KEYS[code]] || common.en[CODE_KEYS[code]]
  }
  return apiError(e, fallback)
}

/** The form field an error belongs to: named by the server, else by its code. */
export function errorField(e: unknown, byCode: Record<string, string> = {}): string | undefined {
  const d = errBody(e)
  return d?.field || (d?.code ? byCode[d.code] : undefined)
}

/** Error code (from a send result) → translated text. */
export function sendCodeText(code: string | null | undefined, t: (k: keyof typeof common.en) => string): string {
  return code && CODE_KEYS[code] ? t(CODE_KEYS[code]) : t('err_send_failed')
}

/** Upgrade wall for a plan error, the load error otherwise. */
export function GrowthLoadState({ error, feature, onRetry }: { error: unknown; feature: string; onRetry: () => void }) {
  if (isPlanError(error)) return <UpgradeWall feature={feature} requiredPlan="Pro" />
  return <LoadError onRetry={onRetry} description={growthError(error)} />
}

export function useMoney() {
  const { locale } = useT(common)
  return (n: number | string | null | undefined, currency?: string | null) => {
    const v = Number(n) || 0
    if (!currency) return new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(v)
    const d = currencyDecimals(currency)
    try { return new Intl.NumberFormat(locale, { style: 'currency', currency, minimumFractionDigits: d, maximumFractionDigits: d }).format(v) } catch { return `${v.toFixed(d)} ${currency}` }
  }
}

/** Money per currency, never added up: the first amount in full size, the others after it. */
export function Amounts({ items }: { items: Array<{ currency?: string | null; value: number }> }) {
  const money = useMoney()
  const [first, ...rest] = items.some(i => i.value) ? items.filter(i => i.value) : items
  return (
    <>
      <bdi>{money(first?.value, first?.currency)}</bdi>
      {rest.map(i => <bdi key={i.currency} className="ms-2 whitespace-nowrap text-base font-semibold text-body">{`+ ${money(i.value, i.currency)}`}</bdi>)}
    </>
  )
}

/**
 * Number field for a value that always has one (days, delays): it can be emptied and typed over,
 * `onChange` gets numbers from `min` to `max` only, and leaving the field shows the number in use.
 */
export function NumberInput({ value, onChange, min, max, ...rest }: Omit<InputProps, 'type' | 'value' | 'onChange' | 'onBlur' | 'min' | 'max'> & {
  value: number; onChange: (n: number) => void; min: number; max: number
}) {
  const [text, setText] = useState<string | null>(null)
  return (
    <Input {...rest} type="number" dir="ltr" min={min} max={max} value={text ?? value} onBlur={() => setText(null)}
      onChange={e => {
        setText(e.target.value)
        if (e.target.value) onChange(Math.min(max, Math.max(min, Number(e.target.value))))
      }} />
  )
}

/** `value` once it has not changed for `ms` (search boxes that ask the server). */
export function useDebounced<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value)
  useEffect(() => { const x = setTimeout(() => setV(value), ms); return () => clearTimeout(x) }, [value, ms])
  return v
}

/** Page number of a list; another `filter` starts at page 1 again. */
export function usePage(filter: string): [page: number, setPage: (page: number) => void] {
  const [at, setAt] = useState({ filter, page: 1 })
  return [at.filter === filter ? at.page : 1, page => setAt({ filter, page })]
}

/** Per-language message editor: one tab per language, the default text as placeholder. */
export function LangTextEditor({ value, onChange, defaults, placeholders, rows = 5, disabled, label, hint }: {
  value: Partial<LangText>
  onChange: (v: Partial<LangText>) => void
  defaults: Partial<LangText> | undefined
  placeholders: string[]
  rows?: number
  disabled?: boolean
  label?: string
  /** Replaces the default hint (e.g. '' for free text without a default). */
  hint?: string
}) {
  const { t, lang } = useT(common)
  const [tab, setTab] = useState<Lang>((LANGS as readonly string[]).includes(lang) ? lang as Lang : 'ar')
  const current = value[tab] || ''
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-medium text-ink">{label || t('msg_label')}</span>
        <Tabs size="sm" variant="segmented" value={tab} onChange={id => setTab(id as Lang)}
          tabs={LANGS.map(l => ({ id: l, label: <span className="inline-flex items-center gap-1">{t(`lang_${l}` as 'lang_en')}{value[l] ? <span className="h-1.5 w-1.5 rounded-full bg-brand-teal" aria-label={t('msg_custom')} /> : null}</span> }))} />
      </div>
      <Textarea rows={rows} dir={tab === 'ar' ? 'rtl' : 'ltr'} lang={tab} value={current} disabled={disabled}
        placeholder={defaults?.[tab] || ''} aria-label={`${label || t('msg_label')} — ${t(`lang_${tab}` as 'lang_en')}`}
        onChange={e => onChange({ ...value, [tab]: e.target.value })} />
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="text-xs leading-relaxed text-muted">{hint ?? t('msg_hint', { list: placeholders.map(p => `{{${p}}}`).join(' ') })}</p>
        {current && !disabled && (
          <button type="button" className="text-xs font-medium text-link hover:text-link-hover" onClick={() => onChange({ ...value, [tab]: '' })}>{t('msg_reset')}</button>
        )}
      </div>
    </div>
  )
}

/** Read-only banner for view-level team members. */
export function ViewOnlyNote({ show }: { show: boolean }) {
  const { t } = useT(common)
  if (!show) return null
  return (
    <div className="flex items-start gap-2.5 rounded-card border border-line bg-surface-2 px-4 py-3 text-sm text-body">
      <InformationCircleIcon className="mt-0.5 h-5 w-5 shrink-0 text-brand-ink" aria-hidden="true" />
      <p>{t('view_only')}</p>
    </div>
  )
}

/** "Messages are sent from …" / connect a number. */
export function SendingFrom({ data, className }: { data: GrowthSettingsResponse | undefined; className?: string }) {
  const { t } = useT(common)
  if (!data) return null
  const chosen = data.instances.find(i => i.id === data.settings.messaging.instance_id && i.connected)
    || data.instances.find(i => i.is_default && i.connected) || data.instances.find(i => i.connected)
  if (!chosen) {
    return (
      <div className={cn('flex flex-wrap items-center justify-between gap-3 rounded-card border border-warning/30 bg-warning-bg px-4 py-3 text-sm text-warning', className)}>
        <span className="flex items-center gap-2"><ExclamationTriangleIcon className="h-5 w-5" aria-hidden="true" />{t('sending_note_none')}</span>
        <Button size="sm" variant="secondary" href="/dashboard/instances">{t('connect_number')}</Button>
      </div>
    )
  }
  return <p className={cn('text-xs text-muted', className)}>{t('sending_note', { number: chosen.phone ? `+${String(chosen.phone).replace(/\D/g, '')}` : (chosen.name || '') })}</p>
}

export function copyToClipboard(text: string, okMessage: string) {
  navigator.clipboard?.writeText(text).then(() => toast.success(okMessage), () => toast.error(text))
}

/** A section card heading with an icon tile. */
export function IconTile({ icon: Icon, tone = 'brand' }: { icon: React.ElementType; tone?: 'brand' | 'violet' | 'success' | 'warning' }) {
  const tones = { brand: 'bg-chip text-brand-ink', violet: 'bg-violet-bg text-violet', success: 'bg-success-bg text-success', warning: 'bg-warning-bg text-warning' }
  return <span className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-xl', tones[tone])}><Icon className="h-5 w-5" aria-hidden="true" /></span>
}

/** Card header whose description may wrap (CardHeader truncates to one line). */
export function SectionHeader({ title, subtitle, icon: Icon, action, tone = 'brand' }: { title: React.ReactNode; subtitle?: React.ReactNode; icon?: React.ElementType; action?: React.ReactNode; tone?: 'brand' | 'violet' | 'success' | 'warning' }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line-soft px-5 py-4 sm:px-6">
      <div className="flex min-w-0 flex-1 items-start gap-3">
        {Icon && <IconTile icon={Icon} tone={tone} />}
        <div className="min-w-0">
          <h2 className="text-[17px] font-semibold leading-snug text-ink">{title}</h2>
          {subtitle && <p className="mt-0.5 text-[13px] leading-relaxed text-muted">{subtitle}</p>}
        </div>
      </div>
      {action && <div className="flex w-full items-center gap-2 sm:w-auto sm:shrink-0">{action}</div>}
    </div>
  )
}

/** 1–5 star rating (read-only). */
export function Stars({ value, size = 'sm' }: { value: number; size?: 'sm' | 'md' }) {
  return (
    <span className="inline-flex" aria-label={`${value}/5`}>
      {[1, 2, 3, 4, 5].map(i => <StarSolid key={i} className={cn(size === 'sm' ? 'h-4 w-4' : 'h-5 w-5', i <= value ? 'text-[#F5B83D]' : 'text-line-strong')} aria-hidden="true" />)}
    </span>
  )
}
