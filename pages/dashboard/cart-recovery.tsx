import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ArrowTopRightOnSquareIcon, BanknotesIcon, BellAlertIcon, Cog6ToothIcon, EllipsisHorizontalIcon, LinkIcon, PauseIcon, PlusIcon,
  ShoppingCartIcon, StopCircleIcon, TrashIcon, ArrowTrendingUpIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import { AreaChart, Badge, Button, Card, Checkbox, DataTable, Dropdown, EmptyState, Field, PageHeader, Select, Skeleton, StatCard, Switch, Tabs, cn } from '@/components/ui'
import { Amounts, GrowthLoadState, LangTextEditor, NumberInput, SectionHeader, ViewOnlyNote, growthError, useGrowthSettings, useMoney, usePage, useSaveGrowthSettings, useSettingsForm } from '@/components/growth/shared'
import { Pagination } from '@/components/commerce/shared'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/growth/cart-recovery'
import common from '@/locales/dashboard/growth/common'
import type { CartSettings, GrowthSettings } from '@/lib/growth/settings'
import { cartStepsProblem } from '@/lib/growth/core/schedule'
import { sendErrorText } from '@/lib/send-error-text'

type CStatus = 'open' | 'recovered' | 'converted' | 'expired' | 'opted_out' | 'failed'
interface Cart { id: string; source: 'woocommerce' | 'wix' | 'api'; phone: string | null; name: string | null; currency: string | null; total: number; items: Array<{ name: string; qty: number }>; cart_url: string | null; status: CStatus; reminders_sent: number; next_reminder_at: string | null; abandoned_at: string; recovered_amount: number | null; last_error: string | null }
interface Amount { currency: string | null; value: number }
interface Data {
  stats: { abandoned: number; abandoned_by_currency: Amount[]; reminded: number; reminders_sent: number; recovered: number; revenue_by_currency: Amount[]; recovery_rate: number; open: number; currency: string | null; by_source: Array<{ source: 'woocommerce' | 'wix' | 'api'; carts: number; recovered: number; revenue_by_currency: Amount[] }> }
  daily: Array<{ date: string; revenue: number }>
  carts: Cart[]
  total: number
}
const PAGE = 50
const TONE: Record<CStatus, 'info' | 'success' | 'neutral' | 'warning' | 'danger' | 'violet'> = { open: 'info', recovered: 'success', converted: 'violet', expired: 'neutral', opted_out: 'warning', failed: 'danger' }

export default function CartRecoveryPage() {
  const { t, fmtNumber, fmtRelative, locale, lang } = useT(messages)
  const { t: tc } = useT(common)
  const money = useMoney()
  const canEdit = usePermissions().can('growth', 'edit')
  const qc = useQueryClient()
  const [days, setDays] = useState('30')
  const [page, setPage] = usePage(days)
  const settingsQ = useGrowthSettings()
  const save = useSaveGrowthSettings()
  const { data, isLoading, error, refetch } = useQuery<Data>(['growth-carts', days, page], () => axios.get('/api/growth/carts', { params: { days, page, limit: PAGE } }).then(r => r.data), { keepPreviousData: true })
  const cart = settingsQ.data?.settings.cart
  const maxSteps = settingsQ.data ? (settingsQ.data.plan.limits.max_cart_reminders < 0 ? 3 : Math.min(3, settingsQ.data.plan.limits.max_cart_reminders)) : 3
  const s = data?.stats
  const cur = s?.currency || settingsQ.data?.settings.quotes.currency
  const inCur = (items: Amount[] = []) => items.map(i => ({ ...i, currency: i.currency || cur }))

  // Fill the days with no recovery so the chart shows the whole period.
  const series = useMemo(() => {
    const n = Number(days)
    const byDate = new Map((data?.daily || []).map(d => [d.date, d.revenue]))
    const out: Array<{ label: string; value: number }> = []
    const fmt = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' })
    for (let i = n - 1; i >= 0; i--) {
      const d = new Date(Date.now() - i * 86_400_000)
      const key = d.toISOString().slice(0, 10)
      out.push({ label: fmt.format(d), value: byDate.get(key) || 0 })
    }
    return out
  }, [data?.daily, days, locale])

  const stop = useMutation((id: string) => axios.post(`/api/growth/carts/${id}`, { action: 'stop' }), {
    onSuccess: () => { qc.invalidateQueries('growth-carts'); toast.success(t('stopped')) }, onError: (e: unknown) => void toast.error(growthError(e)),
  })

  return (
    <DashboardLayout title={t('page_title')}>
      <div className="flex flex-col gap-6">
        <PageHeader eyebrow={tc('eyebrow')} title={t('title')} description={t('description')}
          actions={!error ? <div className="w-44"><Select size="sm" aria-label={t('period')} value={days} onChange={e => setDays(e.target.value)} options={[7, 30, 90].map(n => ({ value: String(n), label: t('days_n', { n }) }))} /></div> : undefined} />
        {error ? <GrowthLoadState error={error} feature="allow_cart_recovery" onRetry={() => refetch()} /> : (
          <>
            <ViewOnlyNote show={!canEdit} />
            {cart && !cart.enabled && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-warning/30 bg-warning-bg px-4 py-3 text-sm text-warning">
                <span className="flex items-center gap-2"><PauseIcon className="h-5 w-5 shrink-0" aria-hidden="true" />{t('off')}</span>
                {canEdit && <Button size="sm" variant="secondary" loading={save.isLoading} onClick={() => save.mutate({ cart: { enabled: true } })}>{t('turn_on')}</Button>}
              </div>
            )}
            <div className="grid gap-3.5 [grid-template-columns:repeat(auto-fit,minmax(200px,1fr))]">
              <StatCard loading={isLoading} icon={BanknotesIcon} label={t('stat_revenue')} value={<Amounts items={inCur(s?.revenue_by_currency)} />} sub={t('stat_revenue_sub', { n: fmtNumber(s?.recovered || 0) })} subTone="success" />
              <StatCard loading={isLoading} icon={ArrowTrendingUpIcon} label={t('stat_rate')} value={`${fmtNumber(s?.recovery_rate || 0)}%`} sub={t('stat_rate_sub')} progress={s?.recovery_rate || 0} progressMax={100} />
              <StatCard loading={isLoading} icon={ShoppingCartIcon} label={t('stat_abandoned')} value={fmtNumber(s?.abandoned || 0)} sub={t('stat_abandoned_sub', { amount: inCur(s?.abandoned_by_currency).map(i => money(i.value, i.currency)).join(' + ') })} />
              <StatCard loading={isLoading} icon={BellAlertIcon} label={t('stat_reminders')} value={fmtNumber(s?.reminders_sent || 0)} sub={t('stat_reminders_sub', { n: fmtNumber(s?.open || 0) })} />
            </div>

            <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_400px]">
              <div className="flex min-w-0 flex-col gap-6">
                <Card padding="none">
                  <SectionHeader title={t('chart')} icon={BanknotesIcon} tone="success" />
                  <div className="p-5 sm:p-6">
                    {isLoading ? <Skeleton className="h-52 w-full" /> : (
                      <AreaChart height={200} labels={series.map(x => x.label)} series={[{ name: t('stat_revenue'), data: series.map(x => x.value) }]} showLegend={false} formatValue={v => money(v, cur)} ariaLabel={t('chart')} />
                    )}
                    {s && s.revenue_by_currency.length > 1 && <p className="mt-2 text-xs text-muted">{t('chart_currency', { currency: s.currency || '' })}</p>}
                    {s && (
                      <div className="mt-5 grid gap-3 sm:grid-cols-3">
                        {s.by_source.map(b => (
                          <div key={b.source} className="rounded-xl bg-surface-2 p-3">
                            <p className="text-xs font-medium text-muted">{t(`src_${b.source}`)}</p>
                            <p className="tabular mt-0.5 break-words text-base font-bold text-ink"><Amounts items={inCur(b.revenue_by_currency)} /></p>
                            <p className="text-xs text-muted">{fmtNumber(b.recovered)} / {fmtNumber(b.carts)}</p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </Card>
                <Card padding="none">
                  <SectionHeader title={t('carts')} icon={ShoppingCartIcon} />
                  <DataTable<Cart> rows={data?.carts} loading={isLoading} rowKey={c => c.id} minWidth={540} caption={t('carts')}
                    empty={<EmptyState icon={ShoppingCartIcon} title={t('empty_title')} description={t('empty_desc')} />}
                    columns={[
                      { key: 'c', header: t('col_customer'), cell: c => <div className="min-w-0"><p className="truncate font-medium text-ink" dir="auto">{c.name || '—'}</p><p className="text-xs text-muted">{c.phone && <span dir="ltr">+{c.phone}</span>}{c.phone ? ' · ' : ''}{t(`src_${c.source}`)}</p></div> },
                      { key: 'cart', header: t('col_cart'), cell: c => <div><p className="tabular font-semibold text-ink">{money(c.total, c.currency || cur)}</p><p className="max-w-[200px] truncate text-xs text-muted">{c.items.length ? c.items.map(i => i.name).join(', ') : t('items_n', { n: 0 })}</p><p className="text-xs text-muted">{fmtRelative(c.abandoned_at)}</p></div> },
                      { key: 'st', header: t('col_status'), cell: c => (
                        <div><Badge tone={TONE[c.status]} dot>{t(`cs_${c.status}`)}</Badge>
                          {c.status === 'open' && c.next_reminder_at && (
                            <p className="mt-1 text-xs text-muted">{!cart || (cart.enabled && cart.sources[c.source] !== false) ? t('next_at', { when: fmtRelative(c.next_reminder_at) }) : t('waits_off')}</p>
                          )}
                          {c.last_error && (c.status === 'open' || c.status === 'failed' || c.status === 'opted_out') && (
                            <p className="mt-1 max-w-[260px] text-xs text-warning">{c.status === 'open' ? `${t('last_failed')} ` : ''}{sendErrorText(c.last_error, lang)}</p>
                          )}
                          {c.status === 'recovered' && c.recovered_amount != null && <p className="mt-1 text-xs font-medium text-success">{money(c.recovered_amount, c.currency || cur)}</p>}
                        </div>
                      ) },
                      { key: 'rem', header: t('col_reminders'), align: 'center', cell: c => (
                        <span className="inline-flex gap-1" aria-label={`${c.reminders_sent}/${maxSteps}`}>
                          {Array.from({ length: maxSteps }, (_, i) => <span key={i} className={cn('h-2 w-5 rounded-full', i < c.reminders_sent ? 'bg-brand-teal' : 'bg-track')} />)}
                        </span>
                      ) },
                      { key: 'a', header: <span className="sr-only">{tc('actions')}</span>, align: 'end', cell: c => (c.cart_url || (canEdit && c.status === 'open')) ? (
                        <Dropdown label={tc('more')} triggerClassName="h-9 w-9 justify-center text-muted hover:bg-surface-3 hover:text-ink" trigger={<EllipsisHorizontalIcon className="h-5 w-5" />}
                          items={[
                            ...(c.cart_url ? [{ label: t('open_cart'), icon: ArrowTopRightOnSquareIcon, onClick: () => window.open(c.cart_url!, '_blank', 'noopener') }] : []),
                            ...(canEdit && c.status === 'open' ? [{ label: t('stop'), icon: StopCircleIcon, danger: true, onClick: () => stop.mutate(c.id) }] : []),
                          ]} />
                      ) : null },
                    ]} />
                  <Pagination page={page} total={data?.total || 0} limit={PAGE} onChange={setPage} />
                </Card>
              </div>
              <div className="flex flex-col gap-6 xl:sticky xl:top-20">
                {cart && settingsQ.data && <SequenceSettings settings={settingsQ.data.settings} defaults={settingsQ.data.defaults} maxSteps={maxSteps} canEdit={canEdit} />}
                <Card padding="none">
                  <SectionHeader title={t('setup_title')} icon={LinkIcon} tone="violet" />
                  <ul className="flex flex-col gap-3 p-5 text-sm leading-relaxed text-body">
                    <li>{t('setup_wix')}</li>
                    <li>{t('setup_woo')}</li>
                  </ul>
                  <div className="border-t border-line-soft px-5 py-3"><Button size="sm" variant="ghost" href="/docs/api/crm" iconEnd={ArrowTopRightOnSquareIcon}>{t('api_docs')}</Button></div>
                </Card>
              </div>
            </div>
          </>
        )}
      </div>
    </DashboardLayout>
  )
}

const UNITS = { minutes: 1, hours: 60, days: 1440 } as const
type Unit = keyof typeof UNITS
const MIN_DELAY = 15, MAX_DELAY = 14 * 1440
const unitOf = (minutes: number): Unit => (minutes % 1440 === 0 ? 'days' : minutes % 60 === 0 ? 'hours' : 'minutes')

/** Delay of a reminder: number + unit. Another unit keeps the time if it fits (1 hour = 60 minutes), otherwise the number. */
function DelayFields({ value, onChange }: { value: number; onChange: (minutes: number) => void }) {
  const { t } = useT(messages)
  const [picked, setPicked] = useState(() => unitOf(value))
  const unit = value % UNITS[picked] ? unitOf(value) : picked
  const n = value / UNITS[unit]
  const change = (n: number, u: Unit) => onChange(Math.min(MAX_DELAY, Math.max(MIN_DELAY, Math.round(n) * UNITS[u])))
  return (
    <>
      <Field label={t('after')} className="flex-1"><NumberInput min={unit === 'minutes' ? MIN_DELAY : 1} max={MAX_DELAY / UNITS[unit]} value={n} onChange={n => change(n, unit)} /></Field>
      <Select aria-label={t('after')} value={unit} onChange={e => { const u = e.target.value as Unit; setPicked(u); if (value % UNITS[u]) change(n, u) }}
        options={(['minutes', 'hours', 'days'] as const).map(x => ({ value: x, label: t(`u_${x}`) }))} className="w-32" />
    </>
  )
}

function SequenceSettings({ settings, defaults, maxSteps, canEdit }: {
  settings: GrowthSettings; defaults: Record<string, Partial<Record<string, string>>>; maxSteps: number; canEdit: boolean
}) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const { form, set, dirty, save, saving } = useSettingsForm(settings, ['cart'])
  const f = form.cart, setF = (v: CartSettings) => set('cart', v)
  const [tab, setTab] = useState('0')
  const steps = f.steps.slice(0, Math.max(1, maxSteps))
  const setStep = (i: number, patch: Partial<CartSettings['steps'][number]>) => setF({ ...f, steps: f.steps.map((s, k) => (k === i ? { ...s, ...patch } : s)) })
  const idx = Math.min(Number(tab), steps.length - 1)
  const step = steps[idx]
  // The server refuses such a plan too.
  const problem = cartStepsProblem(steps, f.expire_days)
  const last = steps[steps.length - 1]?.delay_minutes || 60
  const addStep = () => {
    const room = f.expire_days * 1440 - 60 // before the cart is given up
    const next = last * 2 + 60
    setF({ ...f, steps: [...steps, { delay_minutes: Math.min(MAX_DELAY, room > last ? Math.min(next, room) : next), message: {} }] })
    setTab(String(steps.length))
  }
  return (
    <Card padding="none">
      <SectionHeader title={t('sequence')} subtitle={t('sequence_sub')} icon={Cog6ToothIcon} action={canEdit ? <Button size="sm" loading={saving} disabled={!dirty || !!problem} onClick={() => save({ cart: { ...f, steps } })}>{tc('save')}</Button> : undefined} />
      <fieldset disabled={!canEdit} className="flex flex-col gap-4 p-5">
        <Switch checked={f.enabled} onChange={v => setF({ ...f, enabled: v })} label={t('s_enabled')} />
        <div className="flex flex-wrap items-center gap-2">
          <Tabs size="sm" variant="segmented" value={String(idx)} onChange={setTab} tabs={steps.map((_, i) => ({ id: String(i), label: t('step', { n: i + 1 }) }))} />
          {canEdit && steps.length < maxSteps && last < MAX_DELAY && (
            <Button size="sm" variant="ghost" icon={PlusIcon} onClick={addStep}>{t('add_step')}</Button>
          )}
        </div>
        {problem && <p role="alert" className="text-sm font-medium text-danger">{problem.code === 'cart_steps_order' ? t('step_early', { n: problem.step, prev: problem.step - 1 }) : t('step_after_stop', { n: problem.step, days: f.expire_days })}</p>}
        {step && (
          <div className="flex flex-col gap-4 rounded-card border border-line p-4">
            <div className="flex items-end gap-2">
              <DelayFields key={`${idx}/${steps.length}`} value={step.delay_minutes} onChange={delay_minutes => setStep(idx, { delay_minutes })} />
              {canEdit && steps.length > 1 && <Button size="icon" variant="ghost" icon={TrashIcon} aria-label={t('remove_step', { n: idx + 1 })} onClick={() => { setF({ ...f, steps: steps.filter((_, k) => k !== idx) }); setTab('0') }} />}
            </div>
            <p className="-mt-2 text-xs text-muted">{t('delay_hint')}</p>
            <LangTextEditor value={step.message} onChange={v => setStep(idx, { message: v })} defaults={defaults[`cart_${Math.min(idx, 2) + 1}`]} placeholders={['name', 'company', 'items', 'total', 'link']} rows={4} disabled={!canEdit} />
          </div>
        )}
        <p className="text-xs text-muted">{t('max_steps', { n: maxSteps })}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('s_expire')}><NumberInput min={1} max={60} value={f.expire_days} onChange={expire_days => setF({ ...f, expire_days })} /></Field>
          <div>
            <p className="mb-1.5 text-sm font-medium text-ink">{t('s_sources')}</p>
            <div className="flex flex-col gap-2">
              {(['woocommerce', 'wix', 'api'] as const).map(src => (
                <Checkbox key={src} checked={f.sources[src]} onChange={e => setF({ ...f, sources: { ...f.sources, [src]: e.target.checked } })} label={t(`src_${src}`)} />
              ))}
            </div>
          </div>
        </div>
      </fieldset>
    </Card>
  )
}
