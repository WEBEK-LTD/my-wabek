import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/router'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ArrowTopRightOnSquareIcon, ChatBubbleLeftEllipsisIcon, ChatBubbleLeftRightIcon, CheckCircleIcon, ClockIcon,
  ExclamationTriangleIcon, LockClosedIcon, PaperAirplaneIcon, PencilSquareIcon, SparklesIcon, StarIcon, TicketIcon, TrashIcon, UserIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import { Avatar, Badge, Button, Card, CardHeader, ConfirmDialog, EmptyState, PageHeader, Select, Skeleton, Switch, Tabs, Textarea, cn } from '@/components/ui'
import { apiError } from '@/components/analytics/format'
import { CrmErrorState, errorCode } from '@/components/crm-support/StateViews'
import { formerMember } from '@/components/crm/shared'
import {
  ALL_STATUSES, PriorityBadge, SlaChip, StatusBadge, personName, useTicketText,
  type Category, type Person, type Ticket,
} from '@/components/crm-support/tickets/shared'
import { TICKET_PRIORITIES, slaState, type TicketPriority, type TicketStatus } from '@/lib/crm-support/sla'
import { useT } from '@/lib/i18n-local'
import common from '@/locales/dashboard/crm-support/common'
import commonA from '@/locales/dashboard/common-a'
import { sendErrorText } from '@/lib/send-error-text'
import { canUseWhatsApp, contactLabel, phoneText } from '@/lib/channels/phone-display'

interface TicketEvent { id: string; type: string; body: string | null; data: Record<string, unknown> | null; actor_id: string | null; created_at: string }
interface Survey { id: string; kind: 'csat' | 'nps'; status: string; score: number | null; comment: string | null; sent_at: string; answered_at: string | null }
interface DetailResponse { ticket: Ticket; events: TicketEvent[]; people: Person[]; categories: Category[]; surveys: Survey[]; me: string }

export default function TicketDetailPage() {
  const router = useRouter()
  const id = typeof router.query.id === 'string' ? router.query.id : ''
  const { t, lang, fmtDateTime, fmtRelative, status: statusLabel, priority: prLabel } = useTicketText()
  const { t: tc } = useT(common)
  const { t: ta } = useT(commonA)
  const canEdit = usePermissions().can('support', 'edit')
  const qc = useQueryClient()
  const [mode, setMode] = useState<'reply' | 'note'>('reply')
  const [text, setText] = useState('')
  const [sendWa, setSendWa] = useState(true)
  const [confirmDelete, setConfirmDelete] = useState(false)

  const key = ['crm-ticket', id]
  const { data, isLoading, isError, error, refetch } = useQuery<DetailResponse>(key, () => axios.get(`/api/crm/tickets/${id}`).then(r => r.data), { enabled: !!id, retry: false })
  const ticket = data?.ticket
  const people = data?.people || []

  const update = useMutation((patch: Record<string, unknown>) => axios.patch(`/api/crm/tickets/${id}`, patch), {
    onSuccess: () => { qc.invalidateQueries(key); qc.invalidateQueries('crm-tickets'); toast.success(t('saved')) },
    onError: (e: unknown) => void toast.error(apiError(e, t('save_failed'))),
  })
  // Instagram, Messenger, Telegram and e-mail customers have no number: they are answered in the inbox.
  const hasWhatsApp = canUseWhatsApp(ticket?.contact?.phone)
  const toCustomer = mode === 'reply' && sendWa && hasWhatsApp
  const comment = useMutation(() => axios.post(`/api/crm/tickets/${id}/comments`, { body: text.trim(), internal: mode === 'note', send_to_customer: toCustomer }).then(r => r.data), {
    onSuccess: (r: { sent: boolean; send_error: string | null }) => {
      setText('')
      qc.invalidateQueries(key)
      if (mode === 'note') toast.success(t('note_saved'))
      else if (toCustomer) r.sent ? toast.success(t('reply_sent')) : toast.error(r.send_error ? `${t('reply_not_sent')}. ${sendErrorText(r.send_error, lang)}` : t('reply_not_sent'))
      else toast.success(t('reply_saved'))
    },
    onError: (e: unknown) => void toast.error(apiError(e, t('save_failed'))),
  })
  const del = useMutation(() => axios.delete(`/api/crm/tickets/${id}`), {
    onSuccess: () => { qc.invalidateQueries('crm-tickets'); toast.success(t('deleted')); router.push('/dashboard/tickets') },
    onError: (e: unknown) => void toast.error(apiError(e, t('save_failed'))),
  })

  const who = (actor: string | null) => (actor ? personName(actor, people) || t('someone') : t('system'))

  const eventText = (e: TicketEvent): string => {
    const d = e.data || {}
    switch (e.type) {
      case 'created': return t('ev_created', { who: who(e.actor_id) })
      case 'comment': return t('ev_comment', { who: who(e.actor_id) })
      case 'note': return t('ev_note', { who: who(e.actor_id) })
      case 'status': return t('ev_status', { who: who(e.actor_id), to: statusLabel(d.to as TicketStatus) })
      case 'priority': return t('ev_priority', { who: who(e.actor_id), to: prLabel(d.to as TicketPriority) })
      case 'assignee': return d.to ? t('ev_assignee', { who: who(e.actor_id), to: personName(d.to as string, people) || t('someone') }) : t('ev_unassigned', { who: who(e.actor_id) })
      case 'category': return t('ev_category', { who: who(e.actor_id) })
      case 'escalated': {
        if (!d.to) return t('ev_escalated_none')
        const to = personName(d.to as string, people) || t('someone')
        return d.kind === 'first_response' ? t('ev_escalated_first', { to }) : t('ev_escalated_res', { to })
      }
      case 'customer_notified': return d.ok ? t('ev_notified') : t('ev_notified_failed')
      case 'survey': return typeof d.score === 'number' ? t('ev_survey_answer', { score: String(d.score) }) : t('ev_survey_sent')
      default: return e.type
    }
  }

  if (isError) {
    const notFound = (error as { response?: { status?: number } })?.response?.status === 404 || (error as { response?: { status?: number } })?.response?.status === 400
    return (
      <DashboardLayout title={t('not_found')}>
        <Card>{notFound && !errorCode(error)
          ? <EmptyState icon={TicketIcon} title={t('not_found')} description={t('not_found_desc')} action={<Button variant="secondary" href="/dashboard/tickets">{t('back')}</Button>} />
          : <CrmErrorState error={error} onRetry={() => refetch()} />}
        </Card>
      </DashboardLayout>
    )
  }

  if (isLoading || !ticket) {
    return (
      <DashboardLayout title={t('page_title')}>
        <div className="flex flex-col gap-6">
          <Skeleton lines={2} />
          <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]"><Card><Skeleton lines={8} /></Card><Card><Skeleton lines={6} /></Card></div>
        </div>
      </DashboardLayout>
    )
  }

  const sla = slaState(ticket)
  const survey = data?.surveys?.[0]

  return (
    <DashboardLayout title={`#${ticket.number} · ${ticket.subject}`}>
      <div className="flex flex-col gap-6">
        <PageHeader
          back={{ href: '/dashboard/tickets', label: t('back') }}
          eyebrow={<span className="font-mono tabular">#{ticket.number}</span>}
          title={<span className="break-words" dir="auto">{ticket.subject}</span>}
          actions={<div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={ticket.status} size="md" />
            <PriorityBadge priority={ticket.priority} size="md" />
            {ticket.sla_breached && <Badge tone="danger" icon={ExclamationTriangleIcon}>{t('escalated')}</Badge>}
            {canEdit && ticket.status !== 'resolved' && ticket.status !== 'closed' && (
              <Button size="sm" icon={CheckCircleIcon} loading={update.isLoading} onClick={() => update.mutate({ status: 'resolved' })}>{t('mark_resolved')}</Button>
            )}
          </div>}
        />

        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
          {/* Timeline + composer */}
          <div className="flex min-w-0 flex-col gap-5">
            {ticket.description && (
              <Card>
                <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-body" dir="auto">{ticket.description}</p>
                {ticket.tags?.length > 0 && <div className="mt-3 flex flex-wrap gap-1.5">{ticket.tags.map(tag => <Badge key={tag} size="sm">{tag}</Badge>)}</div>}
              </Card>
            )}

            {canEdit && (
              <Card padding="none">
                <div className="px-4 pt-3 sm:px-5">
                  <Tabs idPrefix="ticket-compose" size="sm" value={mode} onChange={v => setMode(v as 'reply' | 'note')} aria-label={t('reply')}
                    tabs={[{ id: 'reply', label: t('reply'), icon: ChatBubbleLeftEllipsisIcon }, { id: 'note', label: t('note'), icon: LockClosedIcon }]} />
                </div>
                <form className="flex flex-col gap-3 p-4 sm:p-5" onSubmit={e => { e.preventDefault(); if (text.trim()) comment.mutate() }}>
                  <Textarea rows={3} maxLength={4000} value={text} onChange={e => setText(e.target.value)} placeholder={mode === 'note' ? t('note_ph') : t('reply_ph')}
                    className={cn(mode === 'note' && 'bg-warning-bg/40')} aria-label={mode === 'note' ? t('note') : t('reply')} />
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    {mode === 'reply' && hasWhatsApp ? <Switch size="sm" checked={sendWa} onChange={setSendWa} label={t('send_whatsapp')} />
                      : mode === 'reply' && ticket.contact ? (
                        <p className="min-w-0 flex-1 text-xs leading-relaxed text-muted">{t('no_whatsapp')}{' '}
                          <Link href={`/dashboard/chat?contact=${ticket.contact.id}`} className="font-medium text-link hover:underline">{t('answer_in_inbox')}</Link>
                        </p>
                      ) : <span />}
                    <Button type="submit" size="sm" icon={mode === 'note' ? PencilSquareIcon : PaperAirplaneIcon} loading={comment.isLoading} disabled={!text.trim()}>
                      {mode === 'note' ? t('post_note') : t('post')}
                    </Button>
                  </div>
                </form>
              </Card>
            )}

            <Card padding="none">
              <CardHeader className="px-5 pt-5 sm:px-6" title={t('timeline')} icon={ClockIcon} />
              <ol className="relative mt-4 flex flex-col gap-0 px-5 pb-5 sm:px-6">
                {[...(data?.events || [])].reverse().map((e, i, arr) => {
                  const isText = (e.type === 'comment' || e.type === 'note' || e.type === 'created') && !!e.body
                  const person = e.actor_id ? people.find(p => p.id === e.actor_id) : null
                  return (
                    <li key={e.id} className="relative flex gap-3 pb-5">
                      {i < arr.length - 1 && <span className="absolute start-[15px] top-8 h-[calc(100%-24px)] w-px bg-line-soft" aria-hidden="true" />}
                      <span className="relative z-[1] shrink-0">
                        {person ? <Avatar name={person.name} size="sm" /> : (
                          <span className={cn('flex h-8 w-8 items-center justify-center rounded-full',
                            e.type === 'escalated' ? 'bg-danger-bg text-danger' : e.type === 'survey' ? 'bg-warning-bg text-warning' : 'bg-chip text-brand-ink')}>
                            {e.type === 'escalated' ? <ExclamationTriangleIcon className="h-4 w-4" /> : e.type === 'survey' ? <StarIcon className="h-4 w-4" /> : <SparklesIcon className="h-4 w-4" />}
                          </span>
                        )}
                      </span>
                      <div className="min-w-0 flex-1 pt-1">
                        <p className="text-sm text-body">
                          <span className="text-ink">{eventText(e)}</span>
                          <span className="ms-2 text-xs text-muted" title={fmtDateTime(e.created_at)}>{fmtRelative(e.created_at)}</span>
                        </p>
                        {isText && (
                          <div className={cn('mt-2 whitespace-pre-wrap break-words rounded-card px-3.5 py-2.5 text-sm leading-relaxed',
                            e.type === 'note' ? 'border border-warning/30 bg-warning-bg/50 text-ink' : 'bg-surface-2 text-ink')} dir="auto">
                            {e.type === 'note' && <LockClosedIcon className="me-1.5 inline h-3.5 w-3.5 text-warning" aria-hidden="true" />}
                            {e.body}
                          </div>
                        )}
                        {e.type === 'comment' && e.data?.sent === true && <p className="mt-1 text-xs text-success">{t('sent_wa')}</p>}
                        {e.type === 'comment' && e.data?.sent === false && !!e.data.error && <p className="mt-1 text-xs text-danger">{t('not_sent_wa')}: {sendErrorText(e.data.error, lang)}</p>}
                        {e.type === 'customer_notified' && e.body && <p className="mt-1.5 rounded-card bg-surface-2 px-3 py-2 text-xs text-muted" dir="auto">{e.body}</p>}
                      </div>
                    </li>
                  )
                })}
              </ol>
            </Card>
          </div>

          {/* Side panel */}
          <div className="flex flex-col gap-5 lg:sticky lg:top-20">
            <Card padding="none">
              <CardHeader className="px-5 pt-5" title={t('details')} />
              <div className="flex flex-col gap-3.5 px-5 py-4">
                <SideRow label={t('col_status')}>
                  <Select size="sm" disabled={!canEdit} value={ticket.status} onChange={e => update.mutate({ status: e.target.value })}
                    options={ALL_STATUSES.map(s => ({ value: s, label: statusLabel(s) }))} aria-label={t('col_status')} />
                </SideRow>
                <SideRow label={t('f_priority')}>
                  <Select size="sm" disabled={!canEdit} value={ticket.priority} onChange={e => update.mutate({ priority: e.target.value })}
                    options={TICKET_PRIORITIES.map(p => ({ value: p, label: prLabel(p) }))} aria-label={t('f_priority')} />
                </SideRow>
                <SideRow label={t('f_assignee')}>
                  <Select size="sm" disabled={!canEdit} value={ticket.assignee_id || ''} onChange={e => update.mutate({ assignee_id: e.target.value || null })}
                    options={[{ value: '', label: tc('unassigned') }, ...people.map(p => ({ value: p.id, label: p.name })), ...formerMember(people, ticket.assignee_id, tc('former_member'))]} aria-label={t('f_assignee')} />
                </SideRow>
                <SideRow label={t('f_category')}>
                  <Select size="sm" disabled={!canEdit} value={ticket.category_id || ''} onChange={e => update.mutate({ category_id: e.target.value || null })}
                    options={[{ value: '', label: t('no_category') }, ...(data?.categories || []).map(c => ({ value: c.id, label: c.name }))]} aria-label={t('f_category')} />
                </SideRow>
                <div className="flex items-center justify-between gap-3 border-t border-line-soft pt-3 text-xs text-muted">
                  <span>{t('source')}</span>
                  <span className="text-body">{t(`src_${ticket.source}` as 'src_api')}</span>
                </div>
                <div className="flex items-center justify-between gap-3 text-xs text-muted">
                  <span>{tc('created')}</span>
                  <span className="text-body">{fmtDateTime(ticket.created_at)}</span>
                </div>
                {canEdit && hasWhatsApp && (
                  <div className="border-t border-line-soft pt-3">
                    <Switch size="sm" checked={ticket.notify_customer} onChange={v => update.mutate({ notify_customer: v })} label={t('f_notify')} />
                  </div>
                )}
              </div>
            </Card>

            <Card padding="none">
              <CardHeader className="px-5 pt-5" title={t('sla_title')} icon={ClockIcon} action={<SlaChip ticket={ticket} />} />
              <dl className="flex flex-col gap-2.5 px-5 py-4 text-sm">
                <SlaLine label={t('sla_first_response')} due={ticket.first_response_due_at} done={ticket.first_response_at} doneLabel={t('responded')} />
                <SlaLine label={t('sla_resolution')} due={ticket.resolution_due_at} done={ticket.resolved_at} doneLabel={t('resolved_at')} />
                {ticket.escalated_at && (
                  <div className="mt-1 flex items-center gap-2 rounded-card bg-danger-bg px-3 py-2 text-xs text-danger">
                    <ExclamationTriangleIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    {t('escalated_level', { n: ticket.escalation_level })} · {fmtRelative(ticket.escalated_at)}
                  </div>
                )}
                {sla.state === 'none' && <p className="text-xs text-muted">{t('sla_none')}</p>}
              </dl>
            </Card>

            <Card padding="none">
              <CardHeader className="px-5 pt-5" title={t('customer')} icon={UserIcon} />
              <div className="flex flex-col gap-3 px-5 py-4">
                {ticket.contact ? (
                  <>
                    <div className="flex items-center gap-3">
                      <Avatar name={contactLabel(ticket.contact)} size="md" />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-ink">{contactLabel(ticket.contact, '—')}</p>
                        <p className="truncate text-xs text-muted" dir="ltr">{phoneText(ticket.contact.phone)}</p>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" variant="secondary" icon={ArrowTopRightOnSquareIcon} href={`/dashboard/contacts/${ticket.contact.id}`}>{t('open_contact')}</Button>
                      <Button size="sm" variant="secondary" icon={ChatBubbleLeftRightIcon} href={`/dashboard/chat?contact=${ticket.contact.id}`}>{t('open_chat')}</Button>
                    </div>
                  </>
                ) : <p className="text-sm text-muted">{tc('no_contact')}</p>}
                {survey && (
                  <div className="flex items-center justify-between gap-2 border-t border-line-soft pt-3 text-xs">
                    <span className="text-muted">{t('satisfaction')}</span>
                    {typeof survey.score === 'number'
                      ? <Badge tone={survey.kind === 'csat' ? (survey.score >= 4 ? 'success' : survey.score <= 2 ? 'danger' : 'warning') : (survey.score >= 9 ? 'success' : survey.score <= 6 ? 'danger' : 'warning')} icon={StarIcon}>
                          {t('survey_score', { score: survey.kind === 'csat' ? `${survey.score}/5` : `${survey.score}/10` })}
                        </Badge>
                      : survey.status === 'failed' ? <Badge size="sm" tone="danger">{t('survey_failed')}</Badge>
                        : <Badge size="sm">{t('survey_sent')}</Badge>}
                  </div>
                )}
              </div>
            </Card>

            {canEdit && (
              <Button variant="ghost" size="sm" icon={TrashIcon} className="self-start hover:text-danger" onClick={() => setConfirmDelete(true)}>{t('delete')}</Button>
            )}
          </div>
        </div>
      </div>

      <ConfirmDialog destructive open={confirmDelete} onClose={() => setConfirmDelete(false)} onConfirm={() => del.mutate()} loading={del.isLoading}
        title={t('delete_title', { n: ticket.number })} description={t('delete_desc')} confirmLabel={ta('delete')} cancelLabel={ta('cancel')} />
    </DashboardLayout>
  )
}

function SideRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[100px_minmax(0,1fr)] items-center gap-3">
      <span className="text-xs font-medium text-muted">{label}</span>
      {children}
    </div>
  )
}

function SlaLine({ label, due, done, doneLabel }: { label: string; due: string | null; done: string | null; doneLabel: string }) {
  const { t, fmtDateTime, fmtRelative } = useTicketText()
  if (!due && !done) return null
  const late = !!due && (done ? Date.parse(done) > Date.parse(due) : Date.parse(due) < Date.now())
  return (
    <div className="flex items-start justify-between gap-3">
      <dt className="text-muted">{label}</dt>
      <dd className="text-end">
        {done ? (
          <span className={cn('inline-flex items-center gap-1 text-xs font-medium', late ? 'text-danger' : 'text-success')}>
            <CheckCircleIcon className="h-4 w-4" aria-hidden="true" />{doneLabel} · {fmtDateTime(done)}
          </span>
        ) : (
          <span className={cn('text-xs font-medium', late ? 'text-danger' : 'text-body')} title={due ? fmtDateTime(due) : undefined}>
            {late ? `${t('sla_breached')} · ${fmtRelative(due)}` : `${t('due')} ${fmtRelative(due)}`}
          </span>
        )}
      </dd>
    </div>
  )
}
