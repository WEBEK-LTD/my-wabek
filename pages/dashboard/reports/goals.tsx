import React, { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { BanknotesIcon, CheckBadgeIcon, FlagIcon, PencilSquareIcon, PlusIcon, TrashIcon, TrophyIcon, UserGroupIcon, XMarkIcon } from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import {
  Avatar, Badge, Button, Card, CardHeader, Checkbox, ConfirmDialog, EmptyState, Field, Input, Modal, PageHeader, ProgressBar, Select, Skeleton, Switch,
  Table, TBody, TD, TH, THead, TR, Tabs, cn,
} from '@/components/ui'
import { ErrorCard, SectionNote, errorCode, useFmt } from '@/components/reports/shared'
import { HBars } from '@/components/reports/charts'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/reports/goals'
import common from '@/locales/dashboard/reports/common'
import type { Progress } from '@/lib/reports/core/goals'
import type { CommissionPlan } from '@/lib/reports/core/commission'
import type { MemberStatement, PayoutRow } from '@/lib/reports/goals-server'

type Metric = 'revenue' | 'deals_won' | 'new_leads' | 'messages_sent' | 'conversations'
const METRICS: Metric[] = ['revenue', 'deals_won', 'new_leads', 'messages_sent', 'conversations']
interface Goal { id: string; name: string | null; scope: 'member' | 'team'; member_id: string | null; member_name: string | null; metric: Metric; period: string; period_start: string; period_end: string; target: number; currency: string | null; set_target: number; set_currency: string | null; no_rate: boolean; progress: Progress }
interface GoalsResp { today: string; currency: string; members: { id: string; name: string }[]; goals: Goal[] }
interface StatementResp {
  range: { from: string; to: string }; currency: string; member_id: string; statement: Omit<MemberStatement, 'payouts'>
  payouts: PayoutRow[]; members: { id: string; name: string; active?: boolean }[]; can_pay: boolean
}
type Tab = 'goals' | 'leaderboard' | 'commissions'

const PACE_TONE: Record<Progress['pace'], 'success' | 'brand' | 'warning' | 'danger' | 'neutral'> = { done: 'success', ahead: 'success', on_track: 'brand', behind: 'warning', missed: 'danger', upcoming: 'neutral' }

function useMetricValue() {
  const f = useFmt()
  return (m: Metric, v: number | null | undefined, cur: string) => (m === 'revenue' ? f.money(v, cur, true) : f.num(v ?? 0))
}

/* ── Goal form ── */
// One value while the list loads: a new one on every render would empty the open form.
const NO_MEMBERS: GoalsResp['members'] = []

function GoalModal({ open, onClose, goal, members, currency }: { open: boolean; onClose: () => void; goal: Goal | null; members: { id: string; name: string }[]; currency: string }) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const qc = useQueryClient()
  const [f, setF] = useState({ scope: 'member', member_id: '', metric: 'revenue' as Metric, period: 'month', period_start: '', period_end: '', target: '', name: '' })
  useEffect(() => {
    if (open) setF(goal ? { scope: goal.scope, member_id: goal.member_id || '', metric: goal.metric, period: goal.period, period_start: goal.period_start, period_end: goal.period_end, target: String(goal.set_target), name: goal.name || '' }
      : { scope: 'member', member_id: members[0]?.id || '', metric: 'revenue', period: 'month', period_start: '', period_end: '', target: '', name: '' })
  }, [open, goal, members])
  // A saved revenue target stays in the currency it was set in.
  const inCurrency = (goal?.metric === 'revenue' && goal.set_currency) || currency
  const save = useMutation(() => {
    const body = { ...f, target: Number(f.target), member_id: f.scope === 'member' ? f.member_id : null, ...(f.period === 'custom' ? {} : { period_start: goal && goal.period === f.period ? goal.period_start : undefined, period_end: undefined }) }
    return goal ? axios.put(`/api/reports/goals/${goal.id}`, body) : axios.post('/api/reports/goals', body)
  }, {
    onSuccess: () => { qc.invalidateQueries('report-goals'); toast.success(t('goal_saved')); onClose() },
    onError: () => void toast.error(t('err_invalid')),
  })
  return (
    <Modal open={open} onClose={onClose} icon={FlagIcon} title={goal ? t('edit_goal') : t('new_goal')}
      footer={<><Button variant="secondary" onClick={onClose}>{tc('cancel')}</Button><Button type="submit" form="goal-form" loading={save.isLoading} disabled={!(Number(f.target) > 0)}>{tc('save')}</Button></>}>
      <form id="goal-form" className="flex flex-col gap-4" onSubmit={e => { e.preventDefault(); save.mutate() }}>
        <Field label={t('f_scope')}>
          <Tabs variant="segmented" size="sm" fullWidth value={f.scope} onChange={v => setF(s => ({ ...s, scope: v }))} aria-label={t('f_scope')}
            tabs={[{ id: 'member', label: t('f_scope_member') }, { id: 'team', label: t('f_scope_team') }]} />
        </Field>
        {f.scope === 'member' && <Field label={t('f_member')}><Select value={f.member_id} onChange={e => setF(s => ({ ...s, member_id: e.target.value }))} options={members.map(m => ({ value: m.id, label: m.name }))} /></Field>}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('f_metric')}><Select value={f.metric} onChange={e => setF(s => ({ ...s, metric: e.target.value as Metric }))} options={METRICS.map(m => ({ value: m, label: t(`metric_${m}`) }))} /></Field>
          <Field label={t('f_period')}><Select value={f.period} onChange={e => setF(s => ({ ...s, period: e.target.value }))} options={['week', 'month', 'quarter', 'year', 'custom'].map(p => ({ value: p, label: t(`period_${p}` as 'period_week') }))} /></Field>
        </div>
        {f.period === 'custom' && (
          <div className="grid grid-cols-2 gap-4">
            <Field label={t('f_start')}><Input type="date" dir="ltr" value={f.period_start} onChange={e => setF(s => ({ ...s, period_start: e.target.value }))} /></Field>
            <Field label={t('f_end')}><Input type="date" dir="ltr" value={f.period_end} min={f.period_start || undefined} onChange={e => setF(s => ({ ...s, period_end: e.target.value }))} /></Field>
          </div>
        )}
        <Field label={t('f_target')} required><Input type="number" dir="ltr" min={1} step="any" value={f.target} endAdornment={f.metric === 'revenue' ? inCurrency : undefined} onChange={e => setF(s => ({ ...s, target: e.target.value }))} /></Field>
        <Field label={t('f_name')}><Input value={f.name} maxLength={80} onChange={e => setF(s => ({ ...s, name: e.target.value }))} /></Field>
      </form>
    </Modal>
  )
}

/* ── Commission plan form ── */
function PlanModal({ open, onClose, plan, members, products }: { open: boolean; onClose: () => void; plan: CommissionPlan | null; members: { id: string; name: string }[]; products: { id: string; name: string }[] }) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const qc = useQueryClient()
  type P = { name: string; kind: CommissionPlan['kind']; rate: string; mode: 'marginal' | 'flat'; tiers: { from: string; rate: string }[]; products: { name: string; product_id: string | null; type: 'rate' | 'fixed'; value: string }[]; member_ids: string[]; is_active: boolean }
  const init = (): P => ({
    name: plan?.name || '', kind: plan?.kind || 'percent', rate: String(plan?.rules.rate ?? ''), mode: plan?.rules.mode || 'marginal',
    tiers: plan?.rules.tiers ? plan.rules.tiers.map(x => ({ from: String(x.from), rate: String(x.rate) })) : [{ from: '0', rate: '' }],
    products: plan?.rules.products?.length ? plan.rules.products.map(p => ({ name: p.name, product_id: p.product_id, type: p.fixed !== undefined && p.fixed !== null ? 'fixed' : 'rate', value: String(p.fixed ?? p.rate ?? '') })) : [{ name: '', product_id: null, type: 'rate', value: '' }],
    member_ids: plan?.member_ids || [], is_active: plan?.is_active ?? true,
  })
  const [f, setF] = useState<P>(init)
  useEffect(() => { if (open) setF(init()) }, [open, plan]) // eslint-disable-line react-hooks/exhaustive-deps
  // An empty box is not 0%: it is asked for.
  const [tried, setTried] = useState(false)
  useEffect(() => setTried(false), [open, f.kind])
  const missing = (v: string) => (tried && !v.trim() ? t('err_required') : undefined)
  const incomplete = f.kind === 'percent' ? !f.rate.trim() : f.kind === 'tiered' ? f.tiers.some(x => !x.from.trim() || !x.rate.trim()) : f.products.some(p => !p.name.trim() || !p.value.trim())
  const save = useMutation(() => {
    const rules = f.kind === 'percent' ? { rate: Number(f.rate) }
      : f.kind === 'tiered' ? { mode: f.mode, tiers: f.tiers.map(x => ({ from: Number(x.from), rate: Number(x.rate) })) }
        : { rate: f.rate === '' ? 0 : Number(f.rate), products: f.products.map(p => ({ name: p.name, product_id: p.product_id, ...(p.type === 'fixed' ? { fixed: Number(p.value) } : { rate: Number(p.value) }) })) }
    const body = { name: f.name, kind: f.kind, rules, member_ids: f.member_ids, is_active: f.is_active }
    return plan ? axios.put(`/api/reports/commissions/plans/${plan.id}`, body) : axios.post('/api/reports/commissions/plans', body)
  }, {
    onSuccess: () => { qc.invalidateQueries('report-commission-plans'); qc.invalidateQueries('report-statement'); toast.success(t('plan_saved')); onClose() },
    onError: () => void toast.error(t('err_plan')),
  })
  return (
    <Modal open={open} onClose={onClose} size="lg" icon={BanknotesIcon} title={plan ? t('edit_plan') : t('new_plan')}
      footer={<><Button variant="secondary" onClick={onClose}>{tc('cancel')}</Button><Button type="submit" form="plan-form" loading={save.isLoading} disabled={!f.name.trim()}>{tc('save')}</Button></>}>
      <form id="plan-form" noValidate className="flex flex-col gap-4" onSubmit={e => { e.preventDefault(); if (incomplete) setTried(true); else save.mutate() }}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('p_name')} required><Input value={f.name} maxLength={80} onChange={e => setF(s => ({ ...s, name: e.target.value }))} /></Field>
          <Field label={t('p_kind')}><Select value={f.kind} onChange={e => setF(s => ({ ...s, kind: e.target.value as P['kind'] }))} options={(['percent', 'tiered', 'product'] as const).map(k => ({ value: k, label: t(`kind_${k}`) }))} /></Field>
        </div>
        {f.kind === 'percent' && <Field label={t('p_rate')} required error={missing(f.rate)}><Input type="number" dir="ltr" min={0} max={100} step="any" value={f.rate} onChange={e => setF(s => ({ ...s, rate: e.target.value }))} /></Field>}
        {f.kind === 'tiered' && (
          <>
            <Field label={t('p_mode')}><Select value={f.mode} onChange={e => setF(s => ({ ...s, mode: e.target.value as P['mode'] }))} options={[{ value: 'marginal', label: t('p_mode_marginal') }, { value: 'flat', label: t('p_mode_flat') }]} /></Field>
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-sm font-medium text-ink">{t('p_tiers')}</legend>
              {f.tiers.map((x, i) => (
                <div key={i} className="grid grid-cols-[1fr_120px_auto] items-start gap-2">
                  <Field label={t('p_from')} srOnlyLabel={i > 0} error={missing(x.from)}><Input type="number" dir="ltr" min={0} value={x.from} onChange={e => setF(s => ({ ...s, tiers: s.tiers.map((y, j) => (j === i ? { ...y, from: e.target.value } : y)) }))} /></Field>
                  <Field label={t('p_rate')} srOnlyLabel={i > 0} error={missing(x.rate)}><Input type="number" dir="ltr" min={0} max={100} step="any" value={x.rate} onChange={e => setF(s => ({ ...s, tiers: s.tiers.map((y, j) => (j === i ? { ...y, rate: e.target.value } : y)) }))} /></Field>
                  <Button type="button" variant="ghost" size="sm" icon={XMarkIcon} className={i === 0 ? 'mt-[26px]' : undefined} aria-label={t('p_remove')} disabled={f.tiers.length < 2} onClick={() => setF(s => ({ ...s, tiers: s.tiers.filter((_, j) => j !== i) }))} />
                </div>
              ))}
              <Button type="button" size="sm" variant="secondary" icon={PlusIcon} className="self-start" onClick={() => setF(s => ({ ...s, tiers: [...s.tiers, { from: '', rate: '' }] }))}>{t('p_add_tier')}</Button>
            </fieldset>
          </>
        )}
        {f.kind === 'product' && (
          <>
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-sm font-medium text-ink">{t('p_products')}</legend>
              <p className="-mt-1 text-xs text-muted">{t('p_products_hint')}</p>
              {f.products.map((p, i) => (
                <div key={i} className="grid grid-cols-1 items-start gap-2 sm:grid-cols-[1fr_150px_110px_auto]">
                  <Field label={t('p_product')} srOnlyLabel={i > 0} error={missing(p.name) && t('err_product')}>
                    {products.length ? (
                      <Select value={p.product_id || ''} placeholder={t('p_product')} onChange={e => { const pr = products.find(x => x.id === e.target.value); setF(s => ({ ...s, products: s.products.map((y, j) => (j === i ? { ...y, product_id: pr?.id || null, name: pr?.name || '' } : y)) })) }}
                        options={products.map(x => ({ value: x.id, label: x.name }))} />
                    ) : <Input value={p.name} maxLength={200} onChange={e => setF(s => ({ ...s, products: s.products.map((y, j) => (j === i ? { ...y, name: e.target.value } : y)) }))} />}
                  </Field>
                  <Field label={t('p_kind')} srOnlyLabel={i > 0}><Select value={p.type} onChange={e => setF(s => ({ ...s, products: s.products.map((y, j) => (j === i ? { ...y, type: e.target.value as 'rate' | 'fixed' } : y)) }))} options={[{ value: 'rate', label: t('p_product_rate') }, { value: 'fixed', label: t('p_product_fixed') }]} /></Field>
                  <Field label={p.type === 'fixed' ? t('p_product_fixed') : t('p_product_rate')} srOnlyLabel={i > 0} error={missing(p.value)}><Input type="number" dir="ltr" min={0} step="any" value={p.value} onChange={e => setF(s => ({ ...s, products: s.products.map((y, j) => (j === i ? { ...y, value: e.target.value } : y)) }))} /></Field>
                  <Button type="button" variant="ghost" size="sm" icon={XMarkIcon} className={i === 0 ? 'sm:mt-[26px]' : undefined} aria-label={t('p_remove')} disabled={f.products.length < 2} onClick={() => setF(s => ({ ...s, products: s.products.filter((_, j) => j !== i) }))} />
                </div>
              ))}
              <Button type="button" size="sm" variant="secondary" icon={PlusIcon} className="self-start" onClick={() => setF(s => ({ ...s, products: [...s.products, { name: '', product_id: null, type: 'rate', value: '' }] }))}>{t('p_add_product')}</Button>
            </fieldset>
            <Field label={t('p_default_rate')} hint={t('p_default_rate_hint')}><Input type="number" dir="ltr" min={0} max={100} step="any" value={f.rate} onChange={e => setF(s => ({ ...s, rate: e.target.value }))} /></Field>
          </>
        )}
        <fieldset>
          <legend className="mb-1 text-sm font-medium text-ink">{t('p_members')}</legend>
          <p className="mb-2 text-xs text-muted">{t('p_members_hint')}</p>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            {[...members, ...(plan?.member_ids || []).filter(id => !members.some(m => m.id === id)).map(id => ({ id, name: t('inactive_member') }))].map(m => <Checkbox key={m.id} label={m.name} checked={f.member_ids.includes(m.id)} onChange={e => setF(s => ({ ...s, member_ids: e.target.checked ? [...s.member_ids, m.id] : s.member_ids.filter(x => x !== m.id) }))} />)}
          </div>
        </fieldset>
        <Switch checked={f.is_active} onChange={v => setF(s => ({ ...s, is_active: v }))} label={t('p_active')} />
      </form>
    </Modal>
  )
}

/* ── Page ── */
export default function GoalsPage() {
  const { t, fmtDate } = useT(messages)
  const { t: tc } = useT(common)
  const f = useFmt()
  const mv = useMetricValue()
  const qc = useQueryClient()
  const { can, me } = usePermissions()
  const canWrite = can('reports', 'edit')
  const [tab, setTab] = useState<Tab>('goals')
  const [which, setWhich] = useState<'current' | 'past'>('current')
  const [goalModal, setGoalModal] = useState<{ open: boolean; goal: Goal | null }>({ open: false, goal: null })
  const [delGoal, setDelGoal] = useState<Goal | null>(null)
  const goals = useQuery<GoalsResp>(['report-goals', which], () => axios.get('/api/reports/goals', { params: { scope: which } }).then(r => r.data), {
    keepPreviousData: true, retry: (n, e) => n < 1 && ![401, 403, 503].includes(Number((e as { response?: { status?: number } })?.response?.status)),
  })
  const removeGoal = useMutation((id: string) => axios.delete(`/api/reports/goals/${id}`), { onSuccess: () => { qc.invalidateQueries('report-goals'); setDelGoal(null); toast.success(t('goal_deleted')) } })

  // Leaderboard
  const [lbMetric, setLbMetric] = useState<Metric>('revenue')
  const [lbPreset, setLbPreset] = useState('mtd')
  const lb = useQuery<{ rows: { member_id: string; name: string; value: number; rank: number }[]; currency: string; me: string }>(['report-leaderboard', lbMetric, lbPreset],
    () => axios.get('/api/reports/leaderboard', { params: { metric: lbMetric, preset: lbPreset } }).then(r => r.data), { enabled: tab === 'leaderboard', keepPreviousData: true })

  // Commissions
  const [cmMember, setCmMember] = useState('')
  const [cmPeriod, setCmPeriod] = useState<'this_month' | 'last_month'>('this_month')
  const st = useQuery<StatementResp>(
    ['report-statement', cmMember, cmPeriod], () => axios.get('/api/reports/commissions/statement', { params: { ...(cmPeriod === 'last_month' ? { preset: 'last_month' } : {}), ...(cmMember ? { member_id: cmMember } : {}) } }).then(r => r.data),
    { enabled: tab === 'commissions', keepPreviousData: true })
  const plans = useQuery<{ plans: CommissionPlan[]; members: { id: string; name: string }[]; products: { id: string; name: string }[] }>('report-commission-plans',
    () => axios.get('/api/reports/commissions/plans').then(r => r.data), { enabled: tab === 'commissions' && canWrite })
  const [planModal, setPlanModal] = useState<{ open: boolean; plan: CommissionPlan | null }>({ open: false, plan: null })
  const [delPlan, setDelPlan] = useState<CommissionPlan | null>(null)
  const removePlan = useMutation((id: string) => axios.delete(`/api/reports/commissions/plans/${id}`), { onSuccess: () => { qc.invalidateQueries('report-commission-plans'); qc.invalidateQueries('report-statement'); setDelPlan(null); toast.success(t('plan_deleted')) } })
  const pay = useMutation(() => axios.post('/api/reports/commissions/payouts', { member_id: st.data!.member_id, from: st.data!.range.from, to: st.data!.range.to, amount: st.data!.statement.open.commission }), {
    onSuccess: () => { toast.success(t('paid_ok')) },
    onError: (e: unknown) => void toast.error(errorCode(e) === 'already_paid' ? t('already_paid') : errorCode(e) === 'statement_changed' ? t('statement_changed') : tc('action_failed')),
    onSettled: () => qc.invalidateQueries('report-statement'),
  })
  const unpay = useMutation((id: string) => axios.delete('/api/reports/commissions/payouts', { params: { id } }), {
    onError: () => void toast.error(tc('action_failed')),
    onSettled: () => qc.invalidateQueries('report-statement'),
  })

  const cur = goals.data?.currency || st.data?.currency || 'USD'
  const members = goals.data?.members || NO_MEMBERS
  const cmMembers: StatementResp['members'] = st.data?.members || members
  // Until the chosen statement is here, the one on the screen belongs to somebody else or to another month.
  const stOld = st.isPreviousData
  const nameOfMember = (id: string) => (plans.data?.members || members).find(m => m.id === id)?.name || t('inactive_member')
  const planSummary = (p: CommissionPlan) => p.kind === 'percent' ? t('summary_rate', { rate: f.num(p.rules.rate ?? 0) }) : p.kind === 'tiered' ? t('summary_tiers', { n: f.num((p.rules.tiers || []).length) }) : t('summary_products', { n: f.num((p.rules.products || []).length), rate: f.num(p.rules.rate ?? 0) })
  const myId = (me as { id?: string } | null)?.id

  return (
    <DashboardLayout title={t('page_title')}>
      <div className="flex flex-col gap-6">
        <PageHeader eyebrow={tc('eyebrow')} title={t('title')} description={t('description')}
          actions={canWrite && tab === 'goals' && goals.data ? <Button icon={PlusIcon} onClick={() => setGoalModal({ open: true, goal: null })}>{t('new_goal')}</Button>
            : canWrite && tab === 'commissions' ? <Button icon={PlusIcon} variant="secondary" onClick={() => setPlanModal({ open: true, plan: null })}>{t('new_plan')}</Button> : undefined} />

        {goals.isError && !goals.data ? <ErrorCard error={goals.error} onRetry={() => goals.refetch()} /> : (
          <>
            <Tabs value={tab} onChange={v => setTab(v as Tab)} aria-label={t('tabs_aria')} idPrefix="goals"
              tabs={[{ id: 'goals', label: t('tab_goals') }, { id: 'leaderboard', label: t('tab_leaderboard') }, { id: 'commissions', label: t('tab_commissions') }]} />

            {tab === 'goals' && (
              <div role="tabpanel" id="goals-panel-goals" aria-labelledby="goals-tab-goals" className="flex flex-col gap-4">
                <Tabs variant="segmented" size="sm" value={which} onChange={v => setWhich(v as 'current' | 'past')} className="self-start" aria-label={t('tab_goals')}
                  tabs={[{ id: 'current', label: t('show_current') }, { id: 'past', label: t('show_past') }]} />
                {goals.isLoading ? <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{[0, 1, 2].map(i => <Skeleton key={i} className="h-44 rounded-panel" />)}</div>
                  : !goals.data!.goals.length ? (
                    which === 'past' ? <p className="py-8 text-center text-sm text-muted">{t('goals_past_empty')}</p>
                      : <EmptyState variant="card" icon={FlagIcon} title={t('goals_empty_title')} description={t('goals_empty_desc')} action={canWrite ? <Button icon={PlusIcon} onClick={() => setGoalModal({ open: true, goal: null })}>{t('new_goal')}</Button> : undefined} />
                  ) : (
                    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                      {goals.data!.goals.map(g => {
                        const p = g.progress
                        const who = g.scope === 'team' ? t('team') : g.member_name || '—'
                        return (
                          <Card key={g.id} className="flex flex-col gap-3">
                            <div className="flex items-start justify-between gap-3">
                              <div className="flex min-w-0 items-center gap-3">
                                {g.scope === 'team' ? <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-chip text-brand-ink"><UserGroupIcon className="h-5 w-5" aria-hidden="true" /></span> : <Avatar name={who} size="sm" />}
                                <div className="min-w-0">
                                  <p className="truncate text-sm font-semibold text-ink" dir="auto">{g.name || t(`metric_${g.metric}`)}</p>
                                  <p className="text-xs text-muted">{who} · {fmtDate(`${g.period_start}T12:00:00`)} – {fmtDate(`${g.period_end}T12:00:00`)}</p>
                                </div>
                              </div>
                              <Badge tone={PACE_TONE[p.pace]} dot>{t(`pace_${p.pace}`)}</Badge>
                            </div>
                            <div className="flex items-baseline gap-2">
                              <span className="tabular text-2xl font-bold text-ink">{mv(g.metric, p.actual, g.currency || cur)}</span>
                              <span className="text-sm text-muted">{t('of_target', { target: mv(g.metric, p.target, g.currency || cur) })}</span>
                              <span className="tabular ms-auto text-sm font-semibold text-ink">{f.pct(Math.round(p.pct))}</span>
                            </div>
                            <div className="relative">
                              <ProgressBar value={Math.min(100, p.pct)} max={100} size="sm" tone={p.pace === 'behind' || p.pace === 'missed' ? 'warning' : p.pace === 'done' ? 'success' : 'gradient'} aria-label={`${f.pct(p.pct)}`} />
                              {p.pace !== 'upcoming' && p.expected_pct < 100 && <span className="absolute -top-1 h-4 w-0.5 rounded bg-ink/50" style={{ insetInlineStart: `${p.expected_pct}%` }} title={t('expected', { pct: f.pct(p.expected_pct) })} aria-hidden="true" />}
                            </div>
                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                              <span>{t('expected', { pct: f.pct(p.expected_pct) })} · {t('projected', { v: mv(g.metric, p.projected, g.currency || cur) })}</span>
                              {p.days_left > 0 && <span>{t('days_left', { n: f.num(p.days_left) })}</span>}
                            </div>
                            {g.no_rate && <p className="text-xs text-warning">{t('goal_no_rate', { currency: g.currency || '', report: cur })}</p>}
                            {!g.no_rate && g.metric === 'revenue' && !!g.set_currency && g.set_currency !== cur && <p className="text-xs text-muted">{t('goal_set_as', { target: f.money(g.set_target, g.set_currency) })}</p>}
                            {canWrite && (
                              <div className="-mb-1 flex justify-end gap-1 border-t border-line-soft pt-2">
                                <Button size="sm" variant="ghost" icon={PencilSquareIcon} onClick={() => setGoalModal({ open: true, goal: g })}>{tc('edit')}</Button>
                                <Button size="sm" variant="ghost" icon={TrashIcon} aria-label={t('delete_goal')} onClick={() => setDelGoal(g)} />
                              </div>
                            )}
                          </Card>
                        )
                      })}
                    </div>
                  )}
              </div>
            )}

            {tab === 'leaderboard' && (
              <Card role="tabpanel" id="goals-panel-leaderboard" aria-labelledby="goals-tab-leaderboard">
                <div className="mb-5 grid grid-cols-2 gap-3 sm:flex sm:items-end">
                  <Field label={t('lb_metric')} className="sm:w-56"><Select size="sm" value={lbMetric} onChange={e => setLbMetric(e.target.value as Metric)} options={METRICS.map(m => ({ value: m, label: t(`metric_${m}`) }))} /></Field>
                  <Field label={t('lb_range')} className="sm:w-48"><Select size="sm" value={lbPreset} onChange={e => setLbPreset(e.target.value)} options={['7d', '30d', 'mtd', 'last_month', 'qtd', 'ytd'].map(p => ({ value: p, label: tc(`preset_${p}` as 'preset_7d') }))} /></Field>
                </div>
                {lb.isLoading ? <Skeleton className="h-48" /> : lb.isError ? <ErrorCard error={lb.error} onRetry={() => lb.refetch()} /> : !lb.data?.rows.length ? <p className="py-8 text-center text-sm text-muted">{t('lb_empty')}</p> : (
                  <>
                    <ol className="mb-6 grid grid-cols-3 gap-3">
                      {lb.data.rows.slice(0, 3).map((r, i) => (
                        <li key={r.member_id} className={cn('flex flex-col items-center gap-2 rounded-card border border-line p-3 text-center', i === 0 ? 'bg-chip' : 'bg-surface-2')}>
                          <span className="relative">
                            <Avatar name={r.name} size="md" />
                            <span className="tabular absolute -bottom-1 -end-1 flex h-5 w-5 items-center justify-center rounded-full bg-ink text-2xs font-bold text-surface">{r.rank}</span>
                          </span>
                          <span className="w-full truncate text-sm font-semibold text-ink">{r.name}{r.member_id === myId && <span className="ms-1 text-xs font-normal text-muted">({t('lb_you')})</span>}</span>
                          <span className="tabular text-sm font-bold text-ink">{mv(lbMetric, r.value, lb.data!.currency)}</span>
                          {i === 0 && <TrophyIcon className="h-4 w-4 text-warning" aria-hidden="true" />}
                        </li>
                      ))}
                    </ol>
                    <HBars ranked items={lb.data.rows.map(r => ({ key: r.member_id, label: r.member_id === myId ? `${r.name} (${t('lb_you')})` : r.name, value: r.value, display: mv(lbMetric, r.value, lb.data!.currency) }))} />
                  </>
                )}
              </Card>
            )}

            {tab === 'commissions' && (
              <div role="tabpanel" id="goals-panel-commissions" aria-labelledby="goals-tab-commissions" className="flex flex-col gap-5">
                <Card padding="none">
                  <div className="grid grid-cols-2 gap-3 px-5 pt-5 sm:flex sm:items-end">
                    {cmMembers.length > 1 && (
                      <Field label={t('cm_member')} className="sm:w-56"><Select size="sm" value={cmMember || st.data?.member_id || ''} onChange={e => setCmMember(e.target.value)} options={cmMembers.map(m => ({ value: m.id, label: m.active === false ? t('member_inactive', { name: m.name }) : m.name }))} /></Field>
                    )}
                    <Field label={t('cm_period')} className="sm:w-48"><Select size="sm" value={cmPeriod} onChange={e => setCmPeriod(e.target.value as 'this_month' | 'last_month')} options={[{ value: 'this_month', label: t('cm_this_month') }, { value: 'last_month', label: t('cm_last_month') }]} /></Field>
                    {st.data && (
                      <div className="col-span-2 flex flex-wrap items-center gap-2 sm:ms-auto sm:justify-end">
                        {st.data.payouts.map(p => (
                          <span key={p.id} className="inline-flex items-center gap-1">
                            <Badge tone="success" icon={CheckBadgeIcon}>{t('paid_amount', { date: fmtDate(p.paid_at), amount: f.money(p.amount, p.currency) })}</Badge>
                            {st.data!.can_pay && <Button size="sm" variant="ghost" disabled={unpay.isLoading || stOld} onClick={() => unpay.mutate(p.id)}>{t('undo_paid')}</Button>}
                          </span>
                        ))}
                        {st.data.can_pay && st.data.statement.open.commission > 0 && (
                          <Button size="sm" icon={CheckBadgeIcon} loading={pay.isLoading} disabled={st.isFetching} onClick={() => pay.mutate()}>{t('mark_paid')}</Button>
                        )}
                      </div>
                    )}
                  </div>
                  {st.isError && !st.data ? <div className="p-5"><ErrorCard error={st.error} onRetry={() => st.refetch()} /></div> : !st.data ? <div className="p-5"><Skeleton className="h-40" /></div> : (
                    <div aria-busy={stOld} className={cn('transition-opacity', stOld && 'opacity-40')}>
                      <dl className="grid grid-cols-2 gap-3 px-5 py-5 sm:grid-cols-4">
                        <div><dt className="text-xs text-muted">{t('cm_total_value')}</dt><dd className="tabular mt-1 text-xl font-bold text-ink">{f.money(st.data.statement.total_value, st.data.currency, true)}</dd></div>
                        <div><dt className="text-xs text-muted">{t('cm_total')}</dt><dd className="tabular mt-1 text-xl font-bold text-ink">{f.money(st.data.statement.total_commission, st.data.currency)}</dd></div>
                        <div><dt className="text-xs text-muted">{t('cm_open')}</dt><dd className="tabular mt-1 text-xl font-bold text-ink">{f.money(st.data.statement.open.commission, st.data.currency)}</dd></div>
                        <div><dt className="text-xs text-muted">{t('cm_rate')}</dt><dd className="tabular mt-1 text-xl font-bold text-ink">{f.pct(st.data.statement.effective_rate)}</dd></div>
                      </dl>
                      <p className="px-5 pb-3 text-xs text-muted">
                        {st.data.statement.plan_name ? t('cm_plan', { name: st.data.statement.plan_name }) : t('cm_no_plan')}
                        {st.data.statement.kind === 'tiered' && st.data.payouts.length > 0 && st.data.statement.open.count > 0 && <> {t('cm_open_tiers')}</>}
                      </p>
                      {st.data.statement.unconverted > 0 && <div className="px-5 pb-3"><SectionNote>{t('unconverted', { n: f.num(st.data.statement.unconverted) })}</SectionNote></div>}
                      {st.data.statement.paid_elsewhere > 0 && <div className="px-5 pb-3"><SectionNote>{t('cm_paid_elsewhere', { n: f.num(st.data.statement.paid_elsewhere) })}</SectionNote></div>}
                      {!st.data.statement.lines.length ? <p className="px-5 pb-6 text-sm text-muted">{t('cm_lines_empty')}</p> : (
                        <Table minWidth={560} dense caption={t('tab_commissions')}>
                          <THead><TR><TH>{t('col_deal')}</TH><TH>{t('col_closed')}</TH><TH align="end">{t('col_value')}</TH><TH>{t('col_rule')}</TH><TH align="end">{t('col_commission')}</TH></TR></THead>
                          <TBody>
                            {st.data.statement.lines.map(l => (
                              <TR key={l.id}>
                                <TD className="max-w-[240px]">
                                  <span className="block truncate font-medium text-ink" dir="auto">{l.title}</span>
                                  {l.paid_at && <span className="text-xs text-success">{t('paid', { date: fmtDate(l.paid_at) })}</span>}
                                </TD>
                                <TD className="whitespace-nowrap">{fmtDate(l.closed_at)}</TD>
                                <TD align="end" className="tabular">{f.money(l.value, st.data!.currency)}</TD>
                                <TD className="text-xs text-muted" dir="ltr">{l.detail}</TD>
                                <TD align="end" className="tabular font-semibold text-ink">{f.money(l.commission, st.data!.currency)}</TD>
                              </TR>
                            ))}
                          </TBody>
                        </Table>
                      )}
                    </div>
                  )}
                </Card>

                {canWrite && (
                  <Card padding="none">
                    <CardHeader title={t('plans_title')} subtitle={t('plans_desc')} icon={BanknotesIcon} />
                    {plans.isLoading ? <div className="p-5"><Skeleton className="h-24" /></div> : !plans.data?.plans.length ? (
                      <div className="px-5 pb-6"><EmptyState size="sm" icon={BanknotesIcon} title={t('plans_empty')} action={<Button size="sm" icon={PlusIcon} onClick={() => setPlanModal({ open: true, plan: null })}>{t('new_plan')}</Button>} /></div>
                    ) : (
                      <ul className="divide-y divide-line-soft">
                        {plans.data.plans.map(p => (
                          <li key={p.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                            <div className="min-w-0 flex-1">
                              <p className="flex items-center gap-2 text-sm font-semibold text-ink">{p.name}{!p.is_active && <Badge size="sm">{t('inactive')}</Badge>}</p>
                              <p className="text-xs text-muted">{t(`kind_${p.kind}`)} · {planSummary(p)} · {p.member_ids.length ? p.member_ids.map(nameOfMember).join(', ') : t('everyone')}</p>
                            </div>
                            <Button size="sm" variant="ghost" icon={PencilSquareIcon} onClick={() => setPlanModal({ open: true, plan: p })}>{tc('edit')}</Button>
                            <Button size="sm" variant="ghost" icon={TrashIcon} aria-label={t('delete_plan')} onClick={() => setDelPlan(p)} />
                          </li>
                        ))}
                      </ul>
                    )}
                  </Card>
                )}
              </div>
            )}
          </>
        )}
      </div>
      <GoalModal open={goalModal.open} goal={goalModal.goal} members={members} currency={cur} onClose={() => setGoalModal({ open: false, goal: null })} />
      <PlanModal open={planModal.open} plan={planModal.plan} members={plans.data?.members || members} products={plans.data?.products || []} onClose={() => setPlanModal({ open: false, plan: null })} />
      <ConfirmDialog open={!!delGoal} onClose={() => setDelGoal(null)} onConfirm={() => { if (delGoal) removeGoal.mutate(delGoal.id) }} loading={removeGoal.isLoading} destructive title={t('delete_goal')} description={t('delete_goal_desc')} confirmLabel={tc('delete')} />
      <ConfirmDialog open={!!delPlan} onClose={() => setDelPlan(null)} onConfirm={() => { if (delPlan) removePlan.mutate(delPlan.id) }} loading={removePlan.isLoading} destructive title={t('delete_plan')} description={t('delete_plan_desc')} confirmLabel={tc('delete')} />
    </DashboardLayout>
  )
}
