// CRM → AI phone bot → one call: recording, summary, what was agreed, transcript, linked records.
import { useRouter } from 'next/router'
import Link from 'next/link'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ArrowTopRightOnSquareIcon, CalendarDaysIcon, ChatBubbleBottomCenterTextIcon, CheckCircleIcon, ClipboardDocumentCheckIcon, CurrencyDollarIcon,
  MicrophoneIcon, PhoneIcon, ShoppingBagIcon, SparklesIcon, UserIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import { Badge, Button, Card, CardHeader, EmptyState, PageHeader, Skeleton, cn } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { errorCode, useUsd, useVvErrorText } from '@/components/voice-video/shared'
import { outcomeTone } from '@/components/voice-video/voice/outcome'
import { handoffCode } from '@/lib/voice-video/voice/rules'
import { fmtDuration } from '@/lib/voice-video/texts'
import { formatMoney } from '@/lib/commerce/money'
import { sendErrorText } from '@/lib/send-error-text'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/voice-video/voice'
import common from '@/locales/dashboard/voice-video/common'

type M = typeof messages.en
interface Entry { role: 'bot' | 'caller' | 'system'; text: string; at: string }
interface Detail {
  call: {
    id: string; status: string; outcome: string | null; from_number: string | null; to_number: string | null; language: string | null; started_at: string
    duration_seconds: number | null; transcript: Entry[]; summary: string | null; agreed_list: string[]; handoff_reason: string | null; voicemail: boolean
    recording: { url: string; seconds: number | null } | null; recording_pending: boolean; followup_status: string; followup_error: string | null; cost_estimate: number; processed_at: string | null; caller_phone: string | null
  }
  contact: { id: string; name: string | null; phone: string } | null
  number: { id: string; label: string | null; phone_number: string } | null
  appointment: { id: string; starts_at: string; status: string } | null
  order: { id: string; number: number; total: number; currency: string; status: string } | null
  deal: { id: string; title: string; status: string } | null
  task: { id: string; title: string; status: string } | null
}

export default function CallPage() {
  const { t, lang, fmtDateTime, fmtTime } = useT(messages)
  const { t: tc } = useT(common)
  const usd = useUsd()
  const router = useRouter()
  const qc = useQueryClient()
  const err = useVvErrorText()
  const id = typeof router.query.id === 'string' ? router.query.id : ''
  const canEdit = usePermissions().can('voice_video', 'edit')
  const q = useQuery<Detail>(['voice-call', id], () => axios.get(`/api/voice/calls/${id}`).then(r => r.data), {
    enabled: !!id, retry: false,
    refetchInterval: d => (d && d.call.status !== 'failed' && (d.call.status === 'in_progress' || d.call.recording_pending || !d.call.processed_at) ? 8000 : false),
  })
  const retry = useMutation(() => axios.post(`/api/voice/calls/${id}`, { action: 'retry_followup' }), {
    onSuccess: () => { toast.success(t('fu_retried')); qc.invalidateQueries(['voice-call', id]) },
    onError: (e: unknown) => { toast.error(err(e)) },
  })
  const d = q.data
  const c = d?.call
  const caller = d?.contact?.name || c?.from_number
  const back = { href: '/dashboard/voice-bot', label: t('back') }

  return (
    <DashboardLayout title={t('page_title')}>
      <div className="flex flex-col gap-6">
        {q.isLoading || !id ? (
          <><PageHeader eyebrow={tc('eyebrow')} title={t('transcript')} back={back} /><Card><Skeleton lines={8} /></Card></>
        ) : q.isError || !c ? (
          <><PageHeader eyebrow={tc('eyebrow')} title={t('not_found')} back={back} />
            {errorCode(q.error) === 'plan_feature' || errorCode(q.error) === 'member_forbidden' || (q.error as { response?: { status?: number } })?.response?.status === 404
              ? <EmptyState variant="card" icon={PhoneIcon} title={t('not_found')} />
              : <Card><LoadError onRetry={() => q.refetch()} /></Card>}</>
        ) : (
          <>
            <PageHeader eyebrow={tc('eyebrow')} back={back}
              title={<span dir="auto">{caller ? t('call_from', { caller }) : t('call_hidden')}</span>}
              description={`${fmtDateTime(c.started_at)}${c.duration_seconds !== null ? ` · ${fmtDuration(c.duration_seconds)}` : ''}`}
              actions={d.contact ? <Button variant="secondary" icon={UserIcon} href={`/dashboard/crm/contacts/${d.contact.id}`}>{t('open_contact')}</Button> : undefined}>
              <div className="flex flex-wrap gap-2">
                {c.status === 'in_progress' ? <Badge tone="brand" dot pulse>{t('in_progress')}</Badge> : c.outcome && <Badge tone={outcomeTone(c.outcome)}>{t(`out_${c.outcome}` as keyof M)}</Badge>}
                {c.voicemail && <Badge tone="warning" icon={MicrophoneIcon}>{t('voicemail_badge')}</Badge>}
              </div>
            </PageHeader>

            <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
              <div className="flex min-w-0 flex-col gap-4">
                <Card>
                  <CardHeader title={t('summary')} icon={SparklesIcon} />
                  <div className="mt-3">
                    {c.summary ? <p className="whitespace-pre-line text-sm leading-relaxed text-body" dir="auto">{c.summary}</p>
                      : <p className="text-sm text-muted">{c.status === 'in_progress' ? t('in_progress') : c.processed_at || c.status === 'failed' ? t('summary_none') : t('summary_pending')}</p>}
                    {c.agreed_list.length > 0 && (
                      <div className="mt-4 rounded-xl border border-success/25 bg-success-bg/60 p-4">
                        <p className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-success"><CheckCircleIcon className="h-4 w-4" aria-hidden="true" />{t('agreed')}</p>
                        <ul className="flex flex-col gap-1 text-sm text-ink">{c.agreed_list.map((a, i) => <li key={i} dir="auto">{a}</li>)}</ul>
                      </div>
                    )}
                  </div>
                </Card>

                <Card padding="none">
                  <div className="px-5 pt-5 sm:px-6"><CardHeader title={t('transcript')} icon={ChatBubbleBottomCenterTextIcon} /></div>
                  <ol className="mt-4 flex flex-col gap-3 border-t border-line-soft px-4 py-5 sm:px-6">
                    {c.transcript.map((e, i) => e.role === 'system' ? (
                      <li key={i} className="self-center rounded-full bg-surface-3 px-3 py-1 text-xs text-muted">{(`sys_${e.text}` as keyof M) in messages.en ? t(`sys_${e.text}` as keyof M) : /^forward_/.test(e.text) ? t('hr_no_answer') : e.text}</li>
                    ) : (
                      <li key={i} className={cn('flex max-w-[85%] flex-col gap-1', e.role === 'bot' ? 'self-start' : 'self-end items-end')}>
                        <span className="px-1 text-[11px] font-medium text-muted">{e.role === 'bot' ? t('who_bot') : t('who_caller')} · {fmtTime(e.at)}</span>
                        <p dir="auto" className={cn('whitespace-pre-line rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed',
                          e.role === 'bot' ? 'rounded-ss-md bg-surface-3 text-ink' : 'rounded-se-md bg-chip text-ink')}>{e.text}</p>
                      </li>
                    ))}
                  </ol>
                </Card>
              </div>

              <div className="flex flex-col gap-4">
                <Card>
                  <CardHeader title={t('recording')} icon={MicrophoneIcon} />
                  <div className="mt-3">
                    {c.recording ? <audio controls preload="none" src={c.recording.url} className="w-full" aria-label={t('recording')} />
                      : <p className="text-sm text-muted">{c.recording_pending ? t('recording_pending') : t('recording_none')}</p>}
                  </div>
                </Card>

                <Card>
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
                    <dt className="text-muted">{t('d_number')}</dt><dd className="text-end text-ink" dir="ltr">{d.number?.phone_number || c.to_number || '—'}</dd>
                    {!c.from_number && <><dt className="text-muted">{t('d_caller_phone')}</dt><dd className="text-end text-ink">{c.caller_phone ? <span dir="ltr">{c.caller_phone}</span> : t('caller_phone_none')}</dd></>}
                    <dt className="text-muted">{t('d_started')}</dt><dd className="text-end text-ink">{fmtDateTime(c.started_at)}</dd>
                    <dt className="text-muted">{t('d_duration')}</dt><dd className="tabular text-end text-ink">{c.duration_seconds !== null ? fmtDuration(c.duration_seconds) : '—'}</dd>
                    <dt className="text-muted">{t('d_language')}</dt><dd className="text-end text-ink">{c.language ? t(`lang_${c.language.replace('-', '_')}` as keyof M) : '—'}</dd>
                    <dt className="flex items-center gap-1 text-muted"><CurrencyDollarIcon className="h-4 w-4" aria-hidden="true" />{t('d_cost')}</dt><dd className="tabular text-end text-ink">{usd(c.cost_estimate, true)}</dd>
                    {c.handoff_reason && <><dt className="text-muted">{t('d_handoff')}</dt><dd className="text-end text-ink" dir="auto">{(code => (code ? t(`hr_${code}` as keyof M) : c.handoff_reason))(handoffCode(c.handoff_reason))}</dd></>}
                  </dl>
                </Card>

                {(d.appointment || d.order || d.deal || d.task) && (
                  <Card>
                    <CardHeader title={t('linked')} />
                    <ul className="mt-3 flex flex-col gap-2 text-sm">
                      {d.appointment && <LinkRow icon={CalendarDaysIcon} label={t('l_appointment')} sub={fmtDateTime(d.appointment.starts_at)} href="/dashboard/appointments" />}
                      {d.order && <LinkRow icon={ShoppingBagIcon} label={t('l_order', { n: d.order.number })} sub={formatMoney(Number(d.order.total), d.order.currency, lang)} href={`/dashboard/commerce/orders/${d.order.id}`} />}
                      {d.deal && <LinkRow icon={SparklesIcon} label={t('l_deal')} sub={d.deal.title} href={`/dashboard/crm/deals?deal=${d.deal.id}`} />}
                      {d.task && <LinkRow icon={ClipboardDocumentCheckIcon} label={t('l_task')} sub={d.task.title} href={`/dashboard/crm/tasks?task=${d.task.id}`} />}
                    </ul>
                  </Card>
                )}

                <Card>
                  <CardHeader title={t('followup')} icon={ChatBubbleBottomCenterTextIcon} />
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                    <Badge tone={c.followup_status === 'sent' ? 'success' : c.followup_status === 'failed' ? 'danger' : c.followup_status === 'pending' ? 'warning' : 'neutral'} dot>
                      {t(`fu_${c.followup_status}` as keyof M)}
                    </Badge>
                    {c.followup_status === 'failed' && canEdit && <Button size="sm" variant="secondary" loading={retry.isLoading} onClick={() => retry.mutate()}>{t('fu_retry')}</Button>}
                  </div>
                  {c.followup_status === 'failed' && c.followup_error && <p className="mt-2 text-xs text-danger">{sendErrorText(c.followup_error, lang)}</p>}
                </Card>
              </div>
            </div>
          </>
        )}
      </div>
    </DashboardLayout>
  )
}

function LinkRow({ icon: Icon, label, sub, href }: { icon: React.ElementType; label: string; sub: string; href: string }) {
  return (
    <li>
      <Link href={href} className="flex items-center gap-3 rounded-xl border border-line-soft px-3 py-2.5 transition-colors hover:border-line-strong hover:bg-surface-2">
        <Icon className="h-4 w-4 shrink-0 text-brand-ink" aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <span className="block font-medium text-ink">{label}</span>
          <span className="block truncate text-xs text-muted" dir="auto">{sub}</span>
        </span>
        <ArrowTopRightOnSquareIcon className="h-4 w-4 shrink-0 text-muted rtl:-scale-x-100" aria-hidden="true" />
      </Link>
    </li>
  )
}
