// "WABEK saved you" (#128) — dashboard widget. Real numbers from the account's
// own data (GET /api/platform-growth/savings); each metric shows its formula on
// hover / focus. Hidden when the plan lacks the feature, the team member has no
// access, or no metric has data.
import { symbolOrder } from '@/lib/symbol-order'
import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  CalendarDaysIcon, ClockIcon, Cog6ToothIcon, InformationCircleIcon, ReceiptPercentIcon, ShieldCheckIcon, ShoppingCartIcon, SparklesIcon,
} from '@heroicons/react/24/outline'
import { Button, Card, Field, Input, Modal, Select, Skeleton, Switch, Tooltip, cn } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { usePermissions } from '@/components/layout/usePermissions'
import { errStatus, pgError } from '@/components/platform-growth/shared'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/platform-growth/savings'
import common from '@/locales/dashboard/platform-growth/common'
import { SAVINGS_METRICS, type Money, type SavingsMetric, type SavingsValue } from '@/lib/platform-growth/savings/core'

interface Resp {
  month: string; months: string[]; partial: boolean
  metrics: SavingsValue[]; hidden: SavingsMetric[]
  settings: { avg_handle_minutes: number; hidden_metrics: SavingsMetric[] }
}

const ICON: Record<SavingsMetric, React.ElementType> = {
  auto_replies: ClockIcon, cod: ShieldCheckIcon, carts: ShoppingCartIcon, receipts: ReceiptPercentIcon, no_shows: CalendarDaysIcon,
}
const TONE: Record<SavingsMetric, string> = {
  auto_replies: 'bg-chip text-brand-ink',
  cod: 'bg-success-bg text-success',
  carts: 'bg-violet-bg text-violet',
  receipts: 'bg-surface-3 text-brand-ink',
  no_shows: 'bg-warning-bg text-warning',
}

export default function SavingsWidget() {
  const { t, fmtNumber, locale } = useT(messages)
  const { can } = usePermissions()
  const [month, setMonth] = useState<string | null>(null)
  const [autoTried, setAutoTried] = useState(false)
  const [explicit, setExplicit] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)

  const q = useQuery<Resp>(['pg-savings', month], () => axios.get('/api/platform-growth/savings', { params: month ? { month } : {} }).then(r => r.data), {
    retry: false, staleTime: 60000, keepPreviousData: true,
  })

  // The current month just started and is still empty: show last month instead (once).
  useEffect(() => {
    if (!autoTried && q.data && !month && q.data.metrics.length === 0 && q.data.months[1]) {
      setAutoTried(true)
      setMonth(q.data.months[1])
    }
  }, [q.data, month, autoTried])

  const monthLabel = (key: string) => {
    const [y, m] = key.split('-').map(Number)
    try { return new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, 1))) } catch { return key }
  }
  const money = (list: Money[] | { currency: string; amount: number }) => {
    const arr = Array.isArray(list) ? list : [list]
    return arr.map(x => {
      if (!x.currency) return new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(x.amount)
      try { return symbolOrder(new Intl.NumberFormat(locale, { style: 'currency', currency: x.currency, maximumFractionDigits: 0 }).format(x.amount)) } catch { return `${fmtNumber(x.amount)} ${x.currency}` }
    }).join(' · ')
  }

  const status = errStatus(q.error)
  // No plan feature / no team access / not migrated: nothing to show.
  if (q.error && (status === 403 || status === 503 || status === 401)) return null
  if (q.isLoading && !q.data) return null
  if (q.error && !q.data) {
    return (
      <Card padding="md">
        <LoadError size="sm" description={pgError(q.error, undefined, t('error'))} onRetry={() => q.refetch()} />
      </Card>
    )
  }
  const data = q.data
  if (!data) return null
  // Whole widget hidden when neither this month nor last month has data (unless the person picked a month).
  if (data.metrics.length === 0 && !explicit && (autoTried || !data.months[1])) return null

  const view = (m: SavingsValue) => metricView(m, t, fmtNumber, money)

  return (
    <Card padding="none" as="section" aria-labelledby="savings-title" className="overflow-hidden">
      <div className="relative flex flex-wrap items-start justify-between gap-3 border-b border-line-soft px-5 py-4 sm:px-6">
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-[radial-gradient(120%_140%_at_0%_0%,rgba(18,181,190,0.12),transparent_60%)] rtl:bg-[radial-gradient(120%_140%_at_100%_0%,rgba(18,181,190,0.12),transparent_60%)]" />
        <div className="relative flex min-w-0 items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-gradient text-[#04282C] shadow-glow"><SparklesIcon className="h-5 w-5" aria-hidden="true" /></span>
          <div className="min-w-0">
            <h2 id="savings-title" className="text-[17px] font-semibold leading-snug text-ink">{t('title')}</h2>
            <p className="mt-0.5 text-[13px] text-muted">{t(data.partial ? 'subtitle_partial' : 'subtitle', { month: monthLabel(data.month) })}</p>
          </div>
        </div>
        <div className="relative flex w-full items-center gap-2 sm:w-auto">
          <Select size="sm" aria-label={t('month_label')} className="min-w-0 flex-1 sm:w-44 sm:flex-none" value={data.month}
            onChange={e => { setExplicit(true); setMonth(e.target.value) }}
            options={data.months.map(k => ({ value: k, label: monthLabel(k) }))} />
          {can('apps', 'edit') && (
            <Button size="icon-sm" variant="ghost" icon={Cog6ToothIcon} aria-label={t('settings')} onClick={() => setSettingsOpen(true)} />
          )}
        </div>
      </div>

      {q.isFetching && q.isPreviousData ? (
        <div className="grid grid-cols-2 gap-2.5 p-4 sm:gap-3 sm:p-6 sm:[grid-template-columns:repeat(auto-fit,minmax(180px,1fr))]">
          {[0, 1, 2].map(i => <Skeleton key={i} className="h-[118px] w-full rounded-card" />)}
        </div>
      ) : data.metrics.length === 0 ? (
        <p className="px-5 py-8 text-center text-sm text-muted sm:px-6">{t('no_data_month', { month: monthLabel(data.month) })}</p>
      ) : (
        <ul className="grid grid-cols-2 gap-2.5 p-4 sm:gap-3 sm:p-6 sm:[grid-template-columns:repeat(auto-fit,minmax(180px,1fr))]">
          {data.metrics.map(m => {
            const v = view(m)
            const Icon = ICON[m.key]
            return (
              <li key={m.key} className="flex min-w-0 flex-col gap-1.5 rounded-card border border-line-soft bg-surface-2 p-3.5 sm:gap-2 sm:p-4">
                <div className="flex items-start justify-between gap-2">
                  <span className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px]', TONE[m.key])}><Icon className="h-[18px] w-[18px]" aria-hidden="true" /></span>
                  <Tooltip side="bottom" content={v.formula} className="max-w-[280px] whitespace-normal text-start">
                    <button type="button" className="rounded-full p-1 text-muted transition hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-teal" aria-label={`${t('formula')}: ${v.label}`}>
                      <InformationCircleIcon className="h-[18px] w-[18px]" aria-hidden="true" />
                    </button>
                  </Tooltip>
                </div>
                <p className="text-[13px] font-medium leading-snug text-body">{v.label}</p>
                <p className="tabular break-words text-xl font-bold leading-tight tracking-tight text-ink sm:text-2xl sm:leading-none" dir="auto">{v.value}</p>
                <p className="text-xs leading-relaxed text-muted">{v.detail}</p>
              </li>
            )
          })}
        </ul>
      )}
      <SavingsSettings open={settingsOpen} onClose={() => setSettingsOpen(false)} value={data.settings} />
    </Card>
  )
}

type TFn = (k: keyof typeof messages.en, v?: Record<string, string | number>) => string

function metricView(m: SavingsValue, t: TFn, n: (x: number) => string, money: (x: Money[] | { currency: string; amount: number }) => string): { label: string; value: string; detail: string; formula: string } {
  switch (m.key) {
    case 'auto_replies':
      return {
        label: t('m_auto_replies'), value: t('v_hours', { n: n(m.hours) }), detail: t('d_auto_replies', { n: n(m.replies) }),
        formula: t('f_auto_replies', { replies: n(m.replies), chatbot: n(m.chatbot), ai: n(m.ai), minutes: n(m.avg_minutes), hours: n(m.hours) }),
      }
    case 'cod': {
      const hasMoney = m.money_saved > 0
      const moneyText = money({ currency: m.currency, amount: m.money_saved })
      return {
        label: t('m_cod'), value: n(m.avoided),
        detail: hasMoney ? t('d_cod_money', { money: moneyText }) : t('d_cod', { cancelled: n(m.cancelled), no_answer: n(m.no_answer) }),
        formula: t('f_cod', { cancelled: n(m.cancelled), no_answer: n(m.no_answer) }) + (hasMoney
          ? t('f_cod_money', { cost: money({ currency: m.currency, amount: m.cost_per_failed }), money: moneyText })
          : t('f_cod_no_cost')),
      }
    }
    case 'carts':
      return { label: t('m_carts'), value: money(m.revenue) || n(0), detail: t('d_carts', { n: n(m.recovered) }), formula: t('f_carts', { n: n(m.recovered) }) }
    case 'receipts':
      return { label: t('m_receipts'), value: m.amount.length ? money(m.amount) : n(m.matched), detail: t('d_receipts', { n: n(m.matched) }), formula: t('f_receipts', { n: n(m.matched) }) }
    case 'no_shows':
      return {
        label: t('m_no_shows'), value: n(m.kept), detail: t('d_no_shows', { kept: n(m.kept), reminded: n(m.reminded) }),
        formula: t('f_no_shows', { kept: n(m.kept), reminded: n(m.reminded), value: m.value.length ? money(m.value) : '—' }),
      }
  }
}

function SavingsSettings({ open, onClose, value }: { open: boolean; onClose: () => void; value: Resp['settings'] }) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const qc = useQueryClient()
  const [minutes, setMinutes] = useState(String(value.avg_handle_minutes))
  const [hidden, setHidden] = useState<SavingsMetric[]>(value.hidden_metrics)
  useEffect(() => { if (open) { setMinutes(String(value.avg_handle_minutes)); setHidden(value.hidden_metrics) } }, [open, value])
  const n = Number(minutes)
  const valid = Number.isFinite(n) && n >= 0.5 && n <= 120
  const save = useMutation(() => axios.put('/api/platform-growth/savings', { avg_handle_minutes: n, hidden_metrics: hidden }), {
    onSuccess: () => { toast.success(t('s_saved')); qc.invalidateQueries('pg-savings'); onClose() },
    onError: (e: unknown) => void toast.error(pgError(e, undefined, t('s_failed'))),
  })
  const labelKey = { auto_replies: 'm_auto_replies', cod: 'm_cod', carts: 'm_carts', receipts: 'm_receipts', no_shows: 'm_no_shows' } as const
  return (
    <Modal open={open} onClose={onClose} icon={Cog6ToothIcon} title={t('settings')} size="sm"
      footer={<><Button variant="secondary" onClick={onClose}>{tc('cancel')}</Button><Button loading={save.isLoading} disabled={!valid} onClick={() => save.mutate()}>{tc('save')}</Button></>}>
      <div className="flex flex-col gap-5">
        <Field label={t('s_minutes')} hint={t('s_minutes_hint')}>
          <Input type="number" dir="ltr" min={0.5} max={120} step={0.5} value={minutes} invalid={!valid} onChange={e => setMinutes(e.target.value)} />
        </Field>
        <fieldset className="flex flex-col gap-2.5">
          <legend className="mb-1 text-sm font-medium text-ink">{t('s_show')}</legend>
          {SAVINGS_METRICS.map(k => (
            <Switch key={k} size="sm" checked={!hidden.includes(k)} label={t(labelKey[k])}
              onChange={on => setHidden(h => on ? h.filter(x => x !== k) : [...h, k])} />
          ))}
        </fieldset>
      </div>
    </Modal>
  )
}

