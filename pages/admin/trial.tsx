// /admin/trial — 14-day full-plan trial, then Free (#129).
import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ArrowTrendingUpIcon, CheckBadgeIcon, ClockIcon, Cog6ToothIcon, ListBulletIcon, ScaleIcon, SparklesIcon, UserMinusIcon,
} from '@heroicons/react/24/outline'
import AdminLayout from '@/components/layout/AdminLayout'
import { Avatar, Badge, Button, Card, CardHeader, DataTable, EmptyState, Field, Input, PageHeader, Select, Skeleton, StatCard, Switch } from '@/components/ui'
import { useAdminT } from '@/components/admin/i18n'
import { ErrorState, Notice } from '@/components/admin/shared'
import { pgError } from '@/components/platform-growth/shared'
import messages from '@/locales/admin/platform-growth-trial'

interface TrialRow {
  id: string; user_id: string; plan_id: string | null; source: 'signup' | 'admin'; status: 'active' | 'converted' | 'expired' | 'cancelled'
  started_at: string; ends_at: string; converted_at: string | null; ended_at: string | null; reseller_id: string | null
  user?: { name: string | null; email: string | null } | null
}
interface Resp {
  settings: { enabled: boolean; days: number; plan_id: string | null }
  plans: { id: string; name: string; price_monthly: number }[]
  effective_plan: { id: string; name: string } | null
  counts: { active: number; converted: number; expired: number; cancelled: number }
  conversion_rate: number | null
  recent: TrialRow[]
}

const TONE = { active: 'info', converted: 'success', expired: 'warning', cancelled: 'neutral' } as const

export default function AdminTrialPage() {
  const { t, fmtNumber, fmtDate } = useAdminT(messages)
  const qc = useQueryClient()
  const q = useQuery<Resp>('admin-trial', () => axios.get('/api/admin/trial').then(r => r.data), { retry: false })
  const [form, setForm] = useState<Resp['settings'] | null>(null)
  useEffect(() => { if (q.data) setForm(q.data.settings) }, [q.data])
  const codes = { invalid_days: t('err_invalid_days'), invalid_plan: t('err_invalid_plan'), no_paid_plan: t('err_no_paid_plan') }
  const save = useMutation((body: Resp['settings']) => axios.put('/api/admin/trial', body).then(r => r.data as Resp), {
    onSuccess: d => { qc.setQueryData('admin-trial', d); toast.success(t('saved')) },
    onError: (e: unknown) => void toast.error(pgError(e, codes, t('save_failed'))),
  })

  const d = q.data
  const dirty = !!form && !!d && JSON.stringify(form) !== JSON.stringify(d.settings)
  const daysOk = !!form && Number.isInteger(form.days) && form.days >= 1 && form.days <= 60
  const topName = d?.plans.slice().sort((a, b) => b.price_monthly - a.price_monthly)[0]?.name || ''
  const planName = (id: string | null) => d?.plans.find(p => p.id === id)?.name || '—'

  return (
    <AdminLayout title={t('page_title')}>
      <PageHeader className="mb-6" eyebrow={t('eyebrow')} title={t('title')} description={t('description')} />
      {q.isError ? <ErrorState description={pgError(q.error, undefined, t('load_failed'))} onRetry={() => q.refetch()} /> : (
        <div className="flex flex-col gap-6">
          <div className="grid grid-cols-2 gap-3 sm:gap-3.5 xl:grid-cols-4">
            <StatCard loading={q.isLoading} icon={ClockIcon} label={t('stat_active')} value={fmtNumber(d?.counts.active || 0)} />
            <StatCard loading={q.isLoading} icon={CheckBadgeIcon} label={t('stat_converted')} value={fmtNumber(d?.counts.converted || 0)} />
            <StatCard loading={q.isLoading} icon={UserMinusIcon} label={t('stat_expired')} value={fmtNumber(d?.counts.expired || 0)} />
            <StatCard loading={q.isLoading} icon={ArrowTrendingUpIcon} label={t('stat_rate')} value={d?.conversion_rate === null || d?.conversion_rate === undefined ? t('rate_none') : `${fmtNumber(d.conversion_rate)}%`} />
          </div>

          <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
            <Card padding="none">
              <CardHeader icon={Cog6ToothIcon} title={t('settings')} subtitle={t('settings_sub')} divider
                action={<Button size="sm" loading={save.isLoading} disabled={!dirty || !daysOk || !form} onClick={() => form && save.mutate(form)}>{t('save')}</Button>} />
              {!form ? <div className="p-6"><Skeleton lines={4} /></div> : (
                <div className="flex flex-col gap-5 p-5 sm:p-6">
                  <div className="rounded-card border border-line-soft bg-surface-2 px-4 py-3.5">
                    <Switch checked={form.enabled} onChange={v => setForm({ ...form, enabled: v })} label={t('enabled')} description={t('enabled_desc')} />
                  </div>
                  {d && d.plans.length === 0 && <Notice tone="warning" icon={SparklesIcon}>{t('no_paid_plan')}</Notice>}
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label={t('days')} hint={t('days_hint')} error={daysOk ? undefined : t('err_invalid_days')}>
                      <Input type="number" dir="ltr" min={1} max={60} value={Number.isFinite(form.days) ? form.days : ''} invalid={!daysOk}
                        onChange={e => setForm({ ...form, days: parseInt(e.target.value, 10) })} />
                    </Field>
                    <Field label={t('plan')} hint={t('plan_hint')}>
                      <Select value={form.plan_id || ''} onChange={e => setForm({ ...form, plan_id: e.target.value || null })}
                        options={[{ value: '', label: t('plan_top', { name: topName || '—' }) }, ...(d?.plans || []).map(p => ({ value: p.id, label: p.name }))]} />
                    </Field>
                  </div>
                </div>
              )}
            </Card>

            <Card variant="muted">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-ink"><ScaleIcon className="h-5 w-5 text-brand-ink" aria-hidden="true" />{t('rules')}</h2>
              <ul className="mt-3 flex flex-col gap-2.5 text-[13px] leading-relaxed text-body">
                {(['rule_once', 'rule_card', 'rule_reseller', 'rule_emails'] as const).map(k => (
                  <li key={k} className="flex gap-2"><span aria-hidden="true" className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-brand-teal" /><span>{t(k)}</span></li>
                ))}
              </ul>
            </Card>
          </div>

          <Card padding="none">
            <CardHeader icon={ListBulletIcon} title={t('recent')} divider />
            <DataTable<TrialRow> rows={d?.recent} loading={q.isLoading} rowKey={r => r.id} minWidth={720} caption={t('recent')}
              empty={<EmptyState icon={SparklesIcon} title={t('empty_title')} description={t('empty_desc')} />}
              columns={[
                { key: 'acct', header: t('col_account'), cell: r => (
                  <div className="flex min-w-0 items-center gap-2.5">
                    <Avatar name={r.user?.name || r.user?.email || '?'} size="sm" />
                    <div className="min-w-0"><p className="truncate font-medium text-ink" dir="auto">{r.user?.name || '—'}</p><p className="truncate text-xs text-muted"><bdi dir="ltr">{r.user?.email || ''}</bdi></p></div>
                  </div>
                ) },
                { key: 'plan', header: t('col_plan'), hideBelow: 'md', cell: r => <span className="text-body">{planName(r.plan_id)}</span> },
                { key: 'status', header: t('col_status'), cell: r => <Badge tone={TONE[r.status]} dot>{t(`st_${r.status}`)}</Badge> },
                { key: 'start', header: t('col_started'), hideBelow: 'lg', cell: r => <span className="tabular text-muted">{fmtDate(r.started_at)}</span> },
                { key: 'end', header: t('col_ends'), cell: r => <span className="tabular text-muted">{fmtDate(r.converted_at || r.ended_at || r.ends_at)}</span> },
                { key: 'src', header: t('col_source'), hideBelow: 'md', cell: r => <span className="text-muted">{t(`src_${r.source}`)}{r.reseller_id ? ` · ${t('via_reseller')}` : ''}</span> },
              ]} />
          </Card>
        </div>
      )}
    </AdminLayout>
  )
}
