import React, { useState } from 'react'
import Link from 'next/link'
import { useQuery } from 'react-query'
import axios from 'axios'
import {
  ArrowRightIcon, BellAlertIcon, CalendarDaysIcon, ChatBubbleLeftEllipsisIcon, ClipboardDocumentCheckIcon, ClockIcon, ExclamationTriangleIcon, FireIcon,
  SparklesIcon, SunIcon, UserGroupIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import { Avatar, Button, Card, CardHeader, EmptyState, PageHeader, Skeleton, StatCard, Table, TBody, TD, TH, THead, TR, cn } from '@/components/ui'
import { ErrorCard, useFmt } from '@/components/reports/shared'
import { SubscriptionForm, type Sub } from '@/components/reports/SubscriptionForm'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/reports/myday'
import common from '@/locales/dashboard/reports/common'
import texts from '@/locales/dashboard/reports/messages'
import type { PersonDay, Suggestion } from '@/lib/reports/core/brief'

interface Resp {
  day: string; timezone: string; me: PersonDay | null; manager: boolean
  team: { totals: Omit<PersonDay, 'member_id' | 'name'> & { unanswered_unassigned: number }; people: (PersonDay & { role: string })[]; suggestions: Suggestion[] } | null
  settings: { unanswered_after_min: number; hot_lead_score: number }
}
interface Subs { brief: Sub; plan: { brief: boolean }; profile: { phone: string | null } }

export default function MyDayPage() {
  const { t, fmtDate } = useT(messages)
  const { t: tc } = useT(common)
  const { t: tx } = useT(texts)
  const f = useFmt()
  const { me } = usePermissions()
  const q = useQuery<Resp>('report-brief', () => axios.get('/api/reports/brief').then(r => r.data), {
    staleTime: 60000, retry: (n, e) => n < 1 && ![401, 403, 503].includes(Number((e as { response?: { status?: number } })?.response?.status)),
  })
  const subs = useQuery<Subs>('report-subscriptions', () => axios.get('/api/reports/subscriptions').then(r => r.data), { enabled: !!q.data })
  const d = q.data
  const m = d?.me
  const name = ((me as { name?: string } | null)?.name || '').split(' ')[0]
  const h = new Date().getHours()
  const greeting = t(h < 12 ? 'greeting_morning' : h < 18 ? 'greeting_afternoon' : 'greeting_evening', { name })
  const nothing = m && !m.tasks_today && !m.tasks_overdue && !m.appointments_today && !m.unanswered && !m.hot_leads
  const brief = subs.data?.brief
  const [editSub, setEditSub] = useState(false)

  return (
    <DashboardLayout title={t('page_title')}>
      <div className="flex flex-col gap-6">
        <PageHeader eyebrow={d ? t('today', { date: fmtDate(`${d.day}T12:00:00`) }) : tc('eyebrow')} title={name ? greeting : t('title')} description={t('description')} />
        {q.isError ? <ErrorCard error={q.error} onRetry={() => q.refetch()} lockedTitle={t('locked_title')} lockedDescription={t('locked_desc')} /> : (
          <>
            {d?.manager && d.team && (
              <Card variant="deep" className="overflow-hidden">
                <div className="flex items-start gap-3">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-brand-gradient text-[#04282C]"><SparklesIcon className="h-5 w-5" aria-hidden="true" /></span>
                  <div>
                    <h2 className="text-lg font-semibold text-deep-ink">{t('team_title')}</h2>
                    <p className="text-sm text-deep-ink/80">{t('team_desc')}</p>
                  </div>
                </div>
                <ol className="mt-5 grid gap-3 md:grid-cols-3">
                  {d.team.suggestions.map((s, i) => (
                    <li key={s.code + i}>
                      <Link href={s.link} className="flex h-full items-start gap-3 rounded-card border border-white/10 bg-white/5 p-4 text-deep-ink transition hover:bg-white/10 hover:text-deep-ink">
                        <span className="tabular flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white/15 text-sm font-bold">{i + 1}</span>
                        <span className="min-w-0 flex-1 text-sm font-medium leading-snug">{tx(`s_${s.code}` as 's_all_clear', s.params)}</span>
                        <ArrowRightIcon className="mt-0.5 h-4 w-4 shrink-0 opacity-70 rtl:-scale-x-100" aria-hidden="true" />
                      </Link>
                    </li>
                  ))}
                </ol>
              </Card>
            )}

            <section aria-labelledby="mine-h" className="flex flex-col gap-3">
              <h2 id="mine-h" className="eyebrow">{t('mine')}</h2>
              <div className="grid grid-cols-2 gap-3 sm:gap-3.5 lg:grid-cols-3">
                <StatCard loading={!m} label={t('k_tasks')} icon={ClipboardDocumentCheckIcon} value={f.num(m?.tasks_today ?? 0)} href="/dashboard/crm/tasks" />
                <StatCard loading={!m} label={t('k_overdue')} icon={ExclamationTriangleIcon} value={f.num(m?.tasks_overdue ?? 0)} href="/dashboard/crm/tasks" />
                <StatCard loading={!m} label={t('k_appointments')} icon={CalendarDaysIcon} value={f.num(m?.appointments_today ?? 0)} href="/dashboard/appointments" />
                <StatCard loading={!m} label={t('k_hot')} icon={FireIcon} value={f.num(m?.hot_leads ?? 0)} sub={d ? t('k_hot_sub', { n: f.num(d.settings.hot_lead_score) }) : undefined} href="/dashboard/crm/contacts" />
                <StatCard loading={!m} label={t('k_waiting')} icon={ChatBubbleLeftEllipsisIcon} value={f.num(m?.unanswered ?? 0)} sub={d ? t('k_waiting_sub', { n: f.num(d.settings.unanswered_after_min) }) : undefined} subTone={m?.unanswered ? 'warning' : 'muted'} href="/dashboard/chat" />
                <StatCard loading={!m} label={t('k_deals_overdue')} icon={ClockIcon} value={f.num(m?.deals_overdue ?? 0)} sub={m?.deals_stalled ? `${t('k_stalled')}: ${f.num(m.deals_stalled)}` : undefined} href="/dashboard/crm/deals" />
              </div>
              {nothing && <EmptyState variant="card" size="sm" icon={SunIcon} title={t('nothing_title')} description={t('nothing_desc')} />}
            </section>

            {d?.manager && d.team && (
              <Card padding="none">
                <CardHeader title={t('team_table')} icon={UserGroupIcon}
                  subtitle={d.team.totals.unanswered_unassigned ? t('unassigned_waiting', { n: f.num(d.team.totals.unanswered_unassigned) }) : undefined} />
                <Table minWidth={640} caption={t('team_table')}>
                  <THead><TR><TH>{t('col_member')}</TH><TH align="end">{t('col_tasks')}</TH><TH align="end">{t('col_overdue')}</TH><TH align="end">{t('col_appts')}</TH><TH align="end">{t('col_hot')}</TH><TH align="end">{t('col_waiting')}</TH><TH align="end">{t('col_goal')}</TH></TR></THead>
                  <TBody>
                    {d.team.people.map(p => (
                      <TR key={p.member_id}>
                        <TD><span className="flex items-center gap-2.5"><Avatar name={p.name} size="xs" /><span className="font-medium text-ink">{p.name}</span><span className="text-xs text-muted">{tc(`role_${p.role}` as 'role_owner')}</span></span></TD>
                        <TD align="end" className="tabular">{f.num(p.tasks_today)}</TD>
                        <TD align="end" className={cn('tabular', p.tasks_overdue ? 'font-semibold text-danger' : '')}>{f.num(p.tasks_overdue)}</TD>
                        <TD align="end" className="tabular">{f.num(p.appointments_today)}</TD>
                        <TD align="end" className="tabular">{f.num(p.hot_leads)}</TD>
                        <TD align="end" className={cn('tabular', p.unanswered ? 'font-semibold text-warning' : '')}>{f.num(p.unanswered)}</TD>
                        <TD align="end" className="tabular">{p.goal_pct === null || p.goal_pct === undefined ? '—' : `${f.pct(Math.round(p.goal_pct))} / ${f.pct(Math.round(p.goal_expected_pct || 0))}`}</TD>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              </Card>
            )}

            {!q.isLoading && (
              <Card variant="muted" className="flex flex-col gap-3 sm:flex-row sm:items-center">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-chip text-brand-ink"><BellAlertIcon className="h-5 w-5" aria-hidden="true" /></span>
                <div className="min-w-0 flex-1">
                  <h2 className="text-[15px] font-semibold text-ink">{t('subscribe_title')}</h2>
                  <p className="text-sm text-muted">
                    {brief?.enabled ? t('subscribe_on', { hour: String(brief.hour).padStart(2, '0'), channels: brief.channels.map(c => t(`ch_${c}` as 'ch_push')).join(t('list_sep')) }) : t('subscribe_desc')}
                  </p>
                </div>
                {subs.data?.plan.brief && <Button variant="secondary" size="sm" aria-expanded={editSub} onClick={() => setEditSub(v => !v)}>{t('subscribe_cta')}</Button>}
              </Card>
            )}
            {!q.isLoading && editSub && subs.data && (
              <Card id="brief">
                <SubscriptionForm kind="brief" sub={subs.data.brief} profile={subs.data.profile} onSaved={() => { void subs.refetch(); setEditSub(false) }} />
              </Card>
            )}
            {q.isLoading && <Skeleton className="h-40 rounded-panel" />}
          </>
        )}
      </div>
    </DashboardLayout>
  )
}
