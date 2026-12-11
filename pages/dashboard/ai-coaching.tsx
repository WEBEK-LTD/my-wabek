import { useState } from 'react'
import { useQuery } from 'react-query'
import axios from 'axios'
import { AcademicCapIcon, ChatBubbleLeftRightIcon, ClockIcon, LockClosedIcon, SparklesIcon } from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { Avatar, Badge, Button, Card, CardHeader, EmptyState, Field, PageHeader, Select, Skeleton, StatCard, cn } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { AiPlanLock, ScoreDial } from '@/components/ai-crm/shared'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/ai-crm/coaching'
import common from '@/locales/dashboard/ai-crm/common'
import admin from '@/locales/dashboard/ai-crm/admin-plan'

type Key = keyof typeof messages.en
interface AgentRow { agent_id: string; name: string | null; replies: number; overall: number | null; speed: number | null; tone: number | null; accuracy: number | null; upsell_missed: number; median_response_seconds: number | null }
interface ScoreRow {
  id: string; agent_id: string; contact_id: string | null; inbound_excerpt: string | null; reply_excerpt: string | null; response_seconds: number | null
  speed_score: number | null; tone_score: number | null; accuracy_score: number | null; upsell_missed: boolean; overall: number | null; coaching: string | null; flags: string[]; created_at: string
}
interface Resp { manager: boolean; days: number; access: boolean; enabled: boolean; agents: AgentRow[]; recent: ScoreRow[]; people: { id: string; name: string }[] }

export default function AiCoachingPage() {
  const { t, fmtNumber, fmtDateTime } = useT(messages)
  const { t: tc } = useT(common)
  const { t: ta } = useT(admin)
  const [days, setDays] = useState('30')
  const [agent, setAgent] = useState('')
  const q = useQuery<Resp>(['ai-coaching', days, agent], () => axios.get('/api/ai-crm/coaching', { params: { days, agent_id: agent || undefined } }).then(r => r.data), { retry: false, keepPreviousData: true })
  const d = q.data
  const dur = (s: number | null) => s === null ? '—' : s < 60 ? t('sec', { n: fmtNumber(s) }) : s < 3600 ? t('min', { n: fmtNumber(Math.round(s / 60)) }) : t('hr', { n: fmtNumber(Math.round(s / 360) / 10) })
  const totals = d ? {
    replies: d.agents.reduce((n, a) => n + a.replies, 0),
    overall: avgW(d.agents, 'overall'), tone: avgW(d.agents, 'tone'), accuracy: avgW(d.agents, 'accuracy'), upsell: d.agents.reduce((n, a) => n + a.upsell_missed, 0),
  } : null
  const nameOf = (id: string) => d?.agents.find(a => a.agent_id === id)?.name || d?.people.find(p => p.id === id)?.name || t('unknown_agent')

  return (
    <DashboardLayout title={t('title')}>
      <div className="flex flex-col gap-6">
        <PageHeader eyebrow={tc('eyebrow')} title={d && !d.manager ? t('mine_title') : t('title')} description={d && !d.manager ? t('mine_desc') : t('description')}
          actions={<Badge tone="violet" icon={LockClosedIcon}>{t('internal')}</Badge>} />

        {q.isError ? <Card><LoadError title={t('load_failed')} onRetry={() => q.refetch()} /></Card>
          : q.isLoading || !d ? <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{[0, 1, 2, 3].map(i => <Card key={i}><Skeleton lines={3} /></Card>)}</div>
          : !d.access ? <AiPlanLock title={tc('lock_title', { feature: ta('allow_ai_coaching') })} />
          : (
            <>
              {!d.enabled && (
                <Card className="flex flex-col gap-3 sm:flex-row sm:items-center">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-chip text-brand-ink"><AcademicCapIcon className="h-5 w-5" aria-hidden="true" /></span>
                  <div className="min-w-0 flex-1"><p className="font-semibold text-ink">{t('off')}</p><p className="text-sm text-muted">{t('off_desc')}</p></div>
                  <Button variant="secondary" href="/dashboard/ai-agent" icon={SparklesIcon}>{t('open_settings')}</Button>
                </Card>
              )}

              <div className="flex flex-col gap-3 sm:flex-row">
                <Field label={t('period')} className="sm:w-56">
                  <Select size="sm" value={days} onChange={e => setDays(e.target.value)} options={[{ value: '7', label: t('d7') }, { value: '30', label: t('d30') }, { value: '90', label: t('d90') }]} />
                </Field>
                {d.manager && (
                  <Field label={t('agent')} className="sm:w-64">
                    <Select size="sm" value={agent} onChange={e => setAgent(e.target.value)} options={[{ value: '', label: t('all_agents') }, ...d.people.map(p => ({ value: p.id, label: p.name }))]} />
                  </Field>
                )}
              </div>

              {totals && totals.replies > 0 ? (
                <>
                  <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    <StatCard label={t('overall')} value={totals.overall ?? '—'} icon={AcademicCapIcon} progress={totals.overall ?? 0} progressMax={100} />
                    <StatCard label={t('tone')} value={totals.tone ?? '—'} icon={ChatBubbleLeftRightIcon} progress={totals.tone ?? 0} progressMax={100} />
                    <StatCard label={t('accuracy')} value={totals.accuracy ?? '—'} icon={SparklesIcon} progress={totals.accuracy ?? 0} progressMax={100} />
                    <StatCard label={t('replies')} value={fmtNumber(totals.replies)} icon={ClockIcon} sub={`${t('upsell')}: ${fmtNumber(totals.upsell)}`} subTone={totals.upsell ? 'warning' : 'muted'} />
                  </div>

                  {d.manager && (
                    <Card padding="none">
                      <CardHeader className="px-5 pt-5" title={t('team')} icon={AcademicCapIcon} />
                      <div className="mt-3 overflow-x-auto">
                        <table className="w-full min-w-[640px] text-sm">
                          <thead>
                            <tr className="border-y border-line-soft bg-surface-2 text-start text-xs text-muted">
                              <th scope="col" className="px-5 py-2 text-start font-medium">{t('agent')}</th>
                              <th scope="col" className="px-3 py-2 text-start font-medium">{t('overall')}</th>
                              <th scope="col" className="px-3 py-2 text-start font-medium">{t('speed')}</th>
                              <th scope="col" className="px-3 py-2 text-start font-medium">{t('tone')}</th>
                              <th scope="col" className="px-3 py-2 text-start font-medium">{t('accuracy')}</th>
                              <th scope="col" className="px-3 py-2 text-start font-medium">{t('upsell')}</th>
                              <th scope="col" className="px-3 py-2 text-start font-medium">{t('response')}</th>
                              <th scope="col" className="px-5 py-2 text-end font-medium">{t('replies')}</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-line-soft">
                            {d.agents.map(a => (
                              <tr key={a.agent_id}>
                                <td className="px-5 py-3"><button type="button" onClick={() => setAgent(a.agent_id)} className="flex items-center gap-2.5 text-start hover:underline"><Avatar name={a.name || '?'} size="sm" /><span className="font-medium text-ink" dir="auto">{a.name || t('unknown_agent')}</span></button></td>
                                <td className="px-3 py-3"><ScoreDial value={a.overall} size={38} label={t('overall')} /></td>
                                <td className="px-3 py-3 tabular text-body">{a.speed ?? '—'}</td>
                                <td className="px-3 py-3 tabular text-body">{a.tone ?? '—'}</td>
                                <td className="px-3 py-3 tabular text-body">{a.accuracy ?? '—'}</td>
                                <td className={cn('px-3 py-3 tabular', a.upsell_missed ? 'text-warning' : 'text-body')}>{fmtNumber(a.upsell_missed)}</td>
                                <td className="px-3 py-3 tabular text-body">{dur(a.median_response_seconds)}</td>
                                <td className="px-5 py-3 text-end tabular text-body">{fmtNumber(a.replies)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </Card>
                  )}

                  <Card padding="none">
                    <CardHeader className="px-5 pt-5" title={t('recent')} icon={ChatBubbleLeftRightIcon} />
                    <ul className="mt-3 divide-y divide-line-soft border-t border-line-soft">
                      {d.recent.map(r => (
                        <li key={r.id} className="grid gap-3 px-5 py-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_220px]">
                          <div className="min-w-0">
                            <p className="text-2xs font-semibold uppercase tracking-wide text-muted">{t('customer')}</p>
                            <p className="mt-1 rounded-[18px] rounded-ss-md border border-line bg-surface px-3 py-1.5 text-sm text-ink" dir="auto">{r.inbound_excerpt || '—'}</p>
                          </div>
                          <div className="min-w-0">
                            <p className="text-2xs font-semibold uppercase tracking-wide text-muted">{t('reply')} · {nameOf(r.agent_id)} · {dur(r.response_seconds)}</p>
                            <p className="mt-1 rounded-[18px] rounded-se-md bg-chip px-3 py-1.5 text-sm text-ink" dir="auto">{r.reply_excerpt || '—'}</p>
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-3">
                              <ScoreDial value={r.overall} size={42} label={t('overall')} />
                              <div className="text-xs text-muted tabular">
                                <p>{t('speed')} {r.speed_score ?? '—'} · {t('tone')} {r.tone_score ?? '—'}</p>
                                <p>{t('accuracy')} {r.accuracy_score ?? '—'}</p>
                              </div>
                            </div>
                            {r.flags?.length > 0 && <div className="mt-2 flex flex-wrap gap-1">{r.flags.map(f => <Badge key={f} size="sm" tone={f === 'great_reply' ? 'success' : f === 'missed_upsell' ? 'warning' : 'neutral'}>{`f_${f}` in messages.en ? t(`f_${f}` as Key) : f}</Badge>)}</div>}
                            {r.coaching && <p className="mt-2 text-sm text-body"><span className="font-semibold text-ink">{t('tip')}: </span>{r.coaching}</p>}
                            <p className="mt-1 text-2xs text-muted">{fmtDateTime(r.created_at)}</p>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </Card>
                </>
              ) : (
                <EmptyState variant="card" icon={AcademicCapIcon} title={t('empty')} description={t('empty_desc')} />
              )}
            </>
          )}
      </div>
    </DashboardLayout>
  )
}

function avgW(rows: AgentRow[], k: 'overall' | 'tone' | 'accuracy'): number | null {
  let sum = 0, n = 0
  for (const r of rows) if (r[k] !== null) { sum += (r[k] as number) * r.replies; n += r.replies }
  return n ? Math.round(sum / n) : null
}
