import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ChartBarIcon, ChatBubbleBottomCenterTextIcon, Cog6ToothIcon, FaceSmileIcon, HeartIcon, InboxArrowDownIcon, StarIcon, UserGroupIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import { AreaChart, Avatar, Badge, Button, Card, CardHeader, EmptyState, Field, Input, PageHeader, Select, Skeleton, StatCard, Switch, Tabs, cn } from '@/components/ui'
import { apiError } from '@/components/analytics/format'
import { CrmErrorState } from '@/components/crm-support/StateViews'
import { useT } from '@/lib/i18n-local'
import { contactLabel } from '@/lib/channels/phone-display'
import messages from '@/locales/dashboard/crm-support/csat'
import common from '@/locales/dashboard/crm-support/common'

interface Stats { responses: number; average: number | null; csat: number | null; nps: number | null }
interface Person { id: string; name: string }
interface Settings { survey_enabled: boolean; survey_kind: 'csat' | 'nps'; survey_trigger: 'ticket' | 'conversation' | 'both'; survey_question: string | null; survey_thanks: string | null }
type Kind = 'csat' | 'nps'
interface Figures {
  overall: Stats & { sent: number; answered: number; response_rate: number | null }
  agents: (Stats & { agent_id: string | null; sent: number })[]
  trend: (Stats & { day: string })[]
  distribution: Record<string, number>
}
interface CsatResponse {
  days: number
  step: 'day' | 'week' | 'month'
  kinds: Record<Kind, Figures>
  latest: { id: string; kind: 'csat' | 'nps'; score: number; comment: string | null; answered_at: string; agent_id: string | null; contact: { id: string; name: string | null; phone: string } | null; ticket: { id: string; number: number } | null }[]
  people: Person[]
  settings: Settings
}

/** Days without answers keep the previous day's score (a gap is not a zero). */
function carryForward(values: (number | null)[]): number[] {
  const first = values.find(v => v !== null) ?? 0
  let last = first
  return values.map(v => (v === null ? last : (last = v)))
}

const scoreTone = (kind: 'csat' | 'nps', s: number) => (kind === 'csat' ? (s >= 4 ? 'success' : s <= 2 ? 'danger' : 'warning') : s >= 9 ? 'success' : s <= 6 ? 'danger' : 'warning') as 'success' | 'danger' | 'warning'

export default function CsatPage() {
  const { t, fmtNumber, fmtRelative, locale } = useT(messages)
  const shortDay = (d: string) => { try { return new Intl.DateTimeFormat(locale, { ...(data?.step === 'month' ? { month: 'short', year: '2-digit' } : { day: 'numeric', month: 'short' }), timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`)) } catch { return d } }
  const { t: tc } = useT(common)
  const canEdit = usePermissions().can('support', 'edit')
  const qc = useQueryClient()
  const [days, setDays] = useState(30)
  const { data, isLoading, isError, error, refetch, isFetching } = useQuery<CsatResponse>(['crm-csat', days], () => axios.get('/api/crm/csat', { params: { days } }).then(r => r.data), { keepPreviousData: true })
  const [form, setForm] = useState<Settings | null>(null)
  useEffect(() => { if (data && !form) setForm(data.settings) }, [data, form])

  const save = useMutation(() => axios.put('/api/crm/csat', form), {
    onSuccess: () => { qc.invalidateQueries('crm-csat'); toast.success(t('saved')) },
    onError: (e: unknown) => void toast.error(apiError(e, t('save_failed'))),
  })

  const people = data?.people || []
  const nameOf = (id: string | null) => (id ? people.find(p => p.id === id)?.name || tc('unassigned') : t('no_agent'))
  const pct = (v: number | null) => (v === null ? '—' : `${fmtNumber(v)}%`)
  // 1–5 and 0–10 answers are separate figures: the type the account uses now, or the other one when it has surveys too.
  const [chosen, setChosen] = useState<Kind | null>(null)
  const saved: Kind = data?.settings.survey_kind || 'csat'
  const other: Kind = saved === 'csat' ? 'nps' : 'csat'
  const both = !!data && data.kinds[other].overall.sent > 0
  const kind = both && chosen ? chosen : saved
  const f = data?.kinds[kind]
  const o = f?.overall
  const hasData = !!o && o.sent > 0

  const dist = (() => {
    if (!f) return []
    const scale = kind === 'csat' ? [5, 4, 3, 2, 1] : [10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0]
    const rows = scale.map(s => ({ s, n: f.distribution[`${kind}:${s}`] || 0 }))
    const max = Math.max(1, ...rows.map(r => r.n))
    return rows.map(r => ({ ...r, w: (r.n / max) * 100 }))
  })()

  const settingsCard = form && (
    <Card padding="none">
      <CardHeader className="px-5 pt-5 sm:px-6" icon={Cog6ToothIcon} title={t('settings_title')} subtitle={t('settings_desc')} />
      <div className="flex flex-col gap-4 px-5 py-4 sm:px-6">
        <Switch checked={form.survey_enabled} disabled={!canEdit} onChange={v => setForm({ ...form, survey_enabled: v })} label={t('enabled')} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('kind')}>
            <Select size="sm" disabled={!canEdit} value={form.survey_kind} onChange={e => setForm({ ...form, survey_kind: e.target.value as Settings['survey_kind'] })}
              options={[{ value: 'csat', label: t('kind_csat') }, { value: 'nps', label: t('kind_nps') }]} />
          </Field>
          <Field label={t('trigger')}>
            <Select size="sm" disabled={!canEdit} value={form.survey_trigger} onChange={e => setForm({ ...form, survey_trigger: e.target.value as Settings['survey_trigger'] })}
              options={[{ value: 'ticket', label: t('trigger_ticket') }, { value: 'conversation', label: t('trigger_conversation') }, { value: 'both', label: t('trigger_both') }]} />
          </Field>
        </div>
        <Field label={t('question')}>
          <Input size="sm" disabled={!canEdit} maxLength={500} value={form.survey_question || ''} placeholder={t('question_ph')} onChange={e => setForm({ ...form, survey_question: e.target.value })} />
        </Field>
        <Field label={t('thanks')}>
          <Input size="sm" disabled={!canEdit} maxLength={500} value={form.survey_thanks || ''} placeholder={t('thanks_ph')} onChange={e => setForm({ ...form, survey_thanks: e.target.value })} />
        </Field>
        <div className="rounded-card bg-surface-2 p-3.5 text-xs leading-relaxed text-muted">
          <p className="mb-1 font-semibold text-ink">{t('how_title')}</p>
          <ul className="list-disc space-y-0.5 ps-4">
            <li>{t('how_cloud')}</li>
            <li>{t('how_zero')}</li>
            <li>{t('how_web')}</li>
            <li>{t('how_limits')}</li>
          </ul>
        </div>
        {canEdit && (
          <div className="flex justify-end">
            <Button size="sm" loading={save.isLoading} disabled={JSON.stringify(form) === JSON.stringify(data?.settings)} onClick={() => save.mutate()}>{t('save')}</Button>
          </div>
        )}
      </div>
    </Card>
  )

  return (
    <DashboardLayout title={t('page_title')}>
      <div className="flex flex-col gap-6">
        <PageHeader eyebrow={tc('eyebrow')} title={t('title')} description={t('description')}
          actions={<Select size="sm" aria-label={t('range')} value={String(days)} onChange={e => setDays(Number(e.target.value))}
            options={[7, 30, 90, 365].map(d => ({ value: String(d), label: t(`d${d}` as 'd7') }))} />} />

        {isError ? <Card><CrmErrorState error={error} onRetry={() => refetch()} /></Card>
          : isLoading || !data || !f ? (
            <>
              <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">{[0, 1, 2, 3].map(i => <StatCard key={i} label="" value="" loading />)}</div>
              <Card><Skeleton lines={6} /></Card>
            </>
          ) : (
            <div className={cn('flex flex-col gap-6', isFetching && 'opacity-80 transition-opacity')}>
              {both && (
                <Tabs variant="segmented" size="sm" idPrefix="csat-kind" className="self-start" value={kind} onChange={v => setChosen(v as Kind)} aria-label={t('show_kind')}
                  tabs={[saved, other].map(k => ({ id: k, label: t(k === 'csat' ? 'kpi_csat' : 'kpi_nps'), count: fmtNumber(data.kinds[k].overall.answered) }))} />
              )}
              <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                {kind === 'nps'
                  ? <StatCard icon={HeartIcon} label={t('kpi_nps')} value={o!.nps === null ? '—' : fmtNumber(o!.nps)} sub={t('kpi_nps_hint')} />
                  : <StatCard icon={FaceSmileIcon} label={t('kpi_csat')} value={pct(o!.csat)} sub={t('kpi_csat_hint')} />}
                <StatCard icon={StarIcon} label={t('kpi_avg')} value={o!.average === null ? '—' : <span dir="ltr">{`${fmtNumber(o!.average)} / ${kind === 'nps' ? 10 : 5}`}</span>} />
                <StatCard icon={InboxArrowDownIcon} label={t('kpi_responses')} value={fmtNumber(o!.answered)} sub={t('of_sent', { n: fmtNumber(o!.sent) })} />
                <StatCard icon={ChartBarIcon} label={t('kpi_rate')} value={pct(o!.response_rate)} progress={o!.response_rate ?? 0} progressMax={100} />
              </div>

              {!hasData && (
                <EmptyState variant="card" icon={FaceSmileIcon} title={t('empty_title')} description={t('empty_desc')} />
              )}

              <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
                <div className="flex min-w-0 flex-col gap-5">
                  <Card padding="none">
                    <CardHeader className="px-5 pt-5 sm:px-6" icon={ChartBarIcon} title={t(data.step === 'month' ? 'trend_month' : data.step === 'week' ? 'trend_week' : 'trend')} />
                    <div className="px-3 pb-4 pt-2 sm:px-5">
                      {f.trend.some(d => d.responses > 0) ? (
                        <AreaChart height={220} labels={f.trend.map(d => shortDay(d.day))} formatValue={v => (kind === 'nps' ? fmtNumber(Math.round(v)) : `${fmtNumber(Math.round(v))}%`)}
                          series={[{ name: kind === 'nps' ? t('kpi_nps') : t('kpi_csat'), data: carryForward(f.trend.map(d => (kind === 'nps' ? d.nps : d.csat))) }]} />
                      ) : <p className="px-3 py-12 text-center text-sm text-muted">{t('trend_empty')}</p>}
                    </div>
                  </Card>

                  <Card padding="none">
                    <CardHeader className="px-5 pt-5 sm:px-6" icon={UserGroupIcon} title={t('agents')} />
                    {f.agents.length === 0 ? <p className="px-6 py-8 text-sm text-muted">{t('latest_empty')}</p> : (
                      <div className="mt-3 overflow-x-auto">
                        <table className="w-full min-w-[480px] text-sm">
                          <thead><tr className="border-y border-line-soft text-xs text-muted">
                            <th className="px-5 py-2.5 text-start font-medium sm:px-6">{t('agent')}</th>
                            <th className="px-3 py-2.5 text-end font-medium">{t('sent')}</th>
                            <th className="px-3 py-2.5 text-end font-medium">{t('answered')}</th>
                            <th className="px-3 py-2.5 text-end font-medium">{t('kpi_avg')}</th>
                            <th className="px-5 py-2.5 text-end font-medium sm:px-6">{kind === 'nps' ? t('kpi_nps') : t('kpi_csat')}</th>
                          </tr></thead>
                          <tbody className="divide-y divide-line-soft">
                            {f.agents.map(a => {
                              const v = kind === 'nps' ? a.nps : a.csat
                              return (
                                <tr key={a.agent_id || 'none'}>
                                  <td className="px-5 py-3 sm:px-6"><span className="flex items-center gap-2"><Avatar name={nameOf(a.agent_id)} size="xs" /><span className="truncate text-ink">{nameOf(a.agent_id)}</span></span></td>
                                  <td className="px-3 py-3 text-end tabular text-body">{fmtNumber(a.sent)}</td>
                                  <td className="px-3 py-3 text-end tabular text-body">{fmtNumber(a.responses)}</td>
                                  <td className="px-3 py-3 text-end tabular text-body">{a.average === null ? '—' : fmtNumber(a.average)}</td>
                                  <td className="px-5 py-3 text-end sm:px-6">
                                    {v === null ? <span className="text-muted">—</span> : <Badge tone={kind === 'nps' ? (v >= 30 ? 'success' : v < 0 ? 'danger' : 'warning') : (v >= 80 ? 'success' : v < 60 ? 'danger' : 'warning')}>{kind === 'nps' ? fmtNumber(v) : `${fmtNumber(v)}%`}</Badge>}
                                  </td>
                                </tr>
                              )
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </Card>
                </div>

                <div className="flex flex-col gap-5">
                  <Card padding="none">
                    <CardHeader className="px-5 pt-5 sm:px-6" icon={StarIcon} title={t('distribution')} />
                    <ul className="flex flex-col gap-1.5 px-5 py-4 sm:px-6">
                      {dist.map(r => (
                        <li key={r.s} className={cn('grid items-center gap-3 text-xs', kind === 'csat' ? 'grid-cols-[88px_minmax(0,1fr)_40px]' : 'grid-cols-[20px_minmax(0,1fr)_40px]')}>
                          <span className="text-muted tabular">{kind === 'csat' ? '⭐'.repeat(r.s) : r.s}</span>
                          <span className="h-2.5 overflow-hidden rounded-full bg-surface-3">
                            <span className={cn('block h-full rounded-full', scoreTone(kind, r.s) === 'success' ? 'bg-success' : scoreTone(kind, r.s) === 'danger' ? 'bg-danger' : 'bg-warning')} style={{ width: `${r.w}%` }} />
                          </span>
                          <span className="text-end tabular text-body">{fmtNumber(r.n)}</span>
                        </li>
                      ))}
                    </ul>
                  </Card>

                  <Card padding="none">
                    <CardHeader className="px-5 pt-5 sm:px-6" icon={ChatBubbleBottomCenterTextIcon} title={t('latest')} />
                    {data.latest.length === 0 ? <p className="px-6 py-8 text-sm text-muted">{t('latest_empty')}</p> : (
                      <ul className="mt-3 divide-y divide-line-soft border-t border-line-soft">
                        {data.latest.slice(0, 8).map(r => (
                          <li key={r.id} className="flex flex-col gap-1.5 px-5 py-3 sm:px-6">
                            <div className="flex items-center gap-2">
                              <Badge tone={scoreTone(r.kind, r.score)} icon={StarIcon}><span dir="ltr">{r.kind === 'csat' ? `${r.score}/5` : `${r.score}/10`}</span></Badge>
                              <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink">{contactLabel(r.contact, '—')}</span>
                              <span className="shrink-0 text-xs text-muted">{fmtRelative(r.answered_at)}</span>
                            </div>
                            {r.comment && <p className="text-sm text-body" dir="auto">“{r.comment}”</p>}
                            <p className="text-xs text-muted">
                              {r.ticket ? <Link className="text-link hover:underline" href={`/dashboard/tickets/${r.ticket.id}`}>{t('from_ticket', { n: r.ticket.number })}</Link> : t('from_conversation')}
                              {' · '}{nameOf(r.agent_id)}
                            </p>
                          </li>
                        ))}
                      </ul>
                    )}
                  </Card>
                  {settingsCard}
                </div>
              </div>
            </div>
          )}
      </div>
    </DashboardLayout>
  )
}
