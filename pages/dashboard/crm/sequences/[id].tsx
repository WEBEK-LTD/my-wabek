import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/router'
import Link from 'next/link'
import { useInfiniteQuery, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  QueueListIcon, PlusIcon, TrashIcon, ArrowUpIcon, ArrowDownIcon, ClockIcon, ChatBubbleLeftIcon, DocumentTextIcon, PhotoIcon,
  CheckCircleIcon, UserPlusIcon, StopCircleIcon, LockClosedIcon, XMarkIcon, UsersIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { Avatar, Badge, Button, Card, ConfirmDialog, EmptyState, Field, Input, Modal, PageHeader, Select, Skeleton, Switch, Tabs, Textarea, cn } from '@/components/ui'
import type { Tone } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { Notice } from '@/components/settings/Shared'
import { ContactPicker } from '@/components/crm/ContactPicker'
import { useT } from '@/lib/i18n-local'
import dict from '@/locales/dashboard/crm-automation/sequences'
import { neverOpen, type BusinessHours, type StepKind } from '@/lib/crm-automation/logic'
import type { CrmContactRef } from '@/lib/crm/types'
import {
  autoErrorText, autoRetry, defaultHours, DelayInput, errFields, fmtDelay, HoursEditor, PlanLocked, personTargetOptions,
  useAutoCanEdit, useAutomationMeta, useAutoT, SectionHead, type AutomationMeta,
} from '@/components/crm-automation/shared'
import { contactLabel, phoneText } from '@/lib/channels/phone-display'

type K = keyof typeof dict.en
interface Step { id?: string; key?: string; delay_minutes: number; kind: StepKind; config: Record<string, unknown>; stats?: Record<string, number> }
interface Seq {
  id?: string; name: string; description: string | null; is_active: boolean; instance_id: string | null
  stop_on_reply: boolean; stop_on_booking: boolean; stop_on_payment: boolean; stop_on_deal_closed: boolean; send_window: BusinessHours | null
}
interface Enrollment {
  id: string; contact_id: string; deal_id: string | null; status: 'active' | 'completed' | 'stopped' | 'failed'; next_step: number; next_run_at: string | null
  stop_reason: string | null; enrolled_by: string; enrolled_at: string; finished_at: string | null; contact: { id: string; name: string | null; phone: string } | null
}
const KIND_ICON: Record<StepKind, React.ElementType> = { text: ChatBubbleLeftIcon, template: DocumentTextIcon, media: PhotoIcon, task: CheckCircleIcon }
const ST_TONE: Record<Enrollment['status'], Tone> = { active: 'info', completed: 'success', stopped: 'neutral', failed: 'danger' }
const NEW_SEQ: Seq = { name: '', description: null, is_active: true, instance_id: null, stop_on_reply: true, stop_on_booking: true, stop_on_payment: true, stop_on_deal_closed: true, send_window: null }
let stepKeys = 0
const newStep = (kind: StepKind, first = false): Step => ({
  key: `new${++stepKeys}`,
  delay_minutes: first ? 0 : 1440, kind,
  config: kind === 'task' ? { title: '', priority: 'normal', due_in_hours: 24, assignee: 'deal_owner' } : kind === 'media' ? { media_type: 'image', media_url: '', caption: '' } : kind === 'template' ? { template_name: '', template_lang: 'en', params: [] } : { text: '' },
})

function StepCard({ step, index, count, meta, canEdit, bad, onChange, onMove, onRemove }: {
  step: Step; index: number; count: number; meta: AutomationMeta; canEdit: boolean; bad: boolean
  onChange: (s: Step) => void; onMove: (d: -1 | 1) => void; onRemove: () => void
}) {
  const { t, fmtNumber } = useT(dict)
  const { t: tc } = useAutoT()
  const c = step.config
  const set = (patch: Record<string, unknown>) => onChange({ ...step, config: { ...c, ...patch } })
  const Icon = KIND_ICON[step.kind]
  const st = step.stats || {}
  const sent = (st.sent || 0)
  const replyRate = sent ? Math.round(((st.replied || 0) / sent) * 100) : null
  const tplName = (v: string) => v.replace(/[^a-z0-9_]/gi, '').toLowerCase()
  return (
    <li className="relative ps-10">
      <span className="absolute start-[15px] top-0 h-full w-px bg-line" aria-hidden="true" />
      <div className="mb-2 flex flex-wrap items-center gap-2 text-sm text-muted">
        <span className="absolute start-1.5 flex h-[19px] w-[19px] items-center justify-center rounded-full bg-surface ring-2 ring-line"><ClockIcon className="h-3 w-3" aria-hidden="true" /></span>
        <span>{t('wait')}</span>
        <DelayInput minutes={step.delay_minutes} disabled={!canEdit} label={`${t('step_n', { n: index + 1 })} · ${t('wait')}`} onChange={m => onChange({ ...step, delay_minutes: m })} />
        <span>{t('then_send')}</span>
      </div>
      <Card padding="none" className={cn('mb-5 p-4', bad && 'border-danger')}>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-chip text-chip-ink"><Icon className="h-4 w-4" aria-hidden="true" /></span>
          <span className="text-sm font-semibold text-ink">{t('step_n', { n: index + 1 })}</span>
          <div className="order-last w-full sm:order-none sm:w-52"><Select size="sm" aria-label={t('step_n', { n: index + 1 })} disabled={!canEdit} value={step.kind}
            onChange={e => { const k = e.target.value as StepKind; onChange({ ...newStep(k), delay_minutes: step.delay_minutes, id: step.id, key: step.key }) }}
            options={(['text', 'template', 'media', 'task'] as StepKind[]).map(k => ({ value: k, label: t(`kind_${k}` as K) }))} /></div>
          {canEdit && <span className="ms-auto flex">
            <Button size="icon" variant="ghost" icon={ArrowUpIcon} aria-label="↑" disabled={index === 0} onClick={() => onMove(-1)} />
            <Button size="icon" variant="ghost" icon={ArrowDownIcon} aria-label="↓" disabled={index === count - 1} onClick={() => onMove(1)} />
            <Button size="icon" variant="ghost" icon={TrashIcon} aria-label={tc('remove')} disabled={count === 1} onClick={onRemove} />
          </span>}
        </div>
        <fieldset disabled={!canEdit} className="grid gap-3">
          {step.kind === 'text' && <>
            <Field label={t('text')} hint={t('text_hint')}><Textarea rows={3} dir="auto" maxLength={4096} value={String(c.text || '')} invalid={bad && !c.text} onChange={e => set({ text: e.target.value })} /></Field>
            <details className="rounded-xl bg-surface-2 px-3 py-2 text-sm" open={!!c.template_name}>
              <summary className="cursor-pointer text-[13px] font-medium text-body">{t('fallback_template')}</summary>
              <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_110px]">
                <Field label={t('template_name')} hint={t('fallback_hint')}><Input size="sm" dir="ltr" className="font-mono" value={String(c.template_name || '')} onChange={e => set({ template_name: tplName(e.target.value) })} /></Field>
                <Field label={t('template_lang')}><Input size="sm" dir="ltr" value={String(c.template_lang || '')} placeholder="en" onChange={e => set({ template_lang: e.target.value.slice(0, 15) })} /></Field>
              </div>
            </details>
          </>}
          {step.kind === 'template' && <>
            <div className="grid gap-3 sm:grid-cols-[1fr_110px]">
              <Field label={t('template_name')}><Input size="sm" dir="ltr" className="font-mono" value={String(c.template_name || '')} invalid={bad && !c.template_name} onChange={e => set({ template_name: tplName(e.target.value) })} /></Field>
              <Field label={t('template_lang')}><Input size="sm" dir="ltr" value={String(c.template_lang || '')} placeholder="en" onChange={e => set({ template_lang: e.target.value.slice(0, 15) })} /></Field>
            </div>
            <Field label={t('template_params')} hint={t('template_params_hint')}>
              <Textarea rows={2} dir="auto" value={((c.params as string[]) || []).join('\n')} onChange={e => set({ params: e.target.value.split('\n').slice(0, 10) })} />
            </Field>
            {meta.instances.some(i => i.provider === 'wa_web') && (
              <Field label={t('template_text_wa_web')}><Textarea rows={2} dir="auto" value={String(c.text || '')} onChange={e => set({ text: e.target.value })} /></Field>
            )}
          </>}
          {step.kind === 'media' && <>
            <div className="grid gap-3 sm:grid-cols-[1fr_150px]">
              <Field label={t('media_url')}><Input size="sm" dir="ltr" type="url" placeholder="https://" value={String(c.media_url || '')} invalid={bad && !c.media_url} onChange={e => set({ media_url: e.target.value })} /></Field>
              <Field label={t('media_type')}><Select size="sm" value={String(c.media_type || 'image')} onChange={e => set({ media_type: e.target.value })} options={['image', 'video', 'document'].map(m => ({ value: m, label: t(`media_${m}` as K) }))} /></Field>
            </div>
            <Field label={t('caption')} hint={t('text_hint')}><Textarea rows={2} dir="auto" maxLength={1024} value={String(c.caption || '')} onChange={e => set({ caption: e.target.value })} /></Field>
            <details className="rounded-xl bg-surface-2 px-3 py-2 text-sm" open={!!c.template_name}>
              <summary className="cursor-pointer text-[13px] font-medium text-body">{t('fallback_template')}</summary>
              <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_110px]">
                <Field label={t('template_name')} hint={t('fallback_hint')}><Input size="sm" dir="ltr" className="font-mono" value={String(c.template_name || '')} onChange={e => set({ template_name: tplName(e.target.value) })} /></Field>
                <Field label={t('template_lang')}><Input size="sm" dir="ltr" value={String(c.template_lang || '')} placeholder="en" onChange={e => set({ template_lang: e.target.value.slice(0, 15) })} /></Field>
              </div>
            </details>
          </>}
          {step.kind === 'task' && (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={t('task_title')} className="sm:col-span-2"><Input size="sm" dir="auto" maxLength={200} value={String(c.title || '')} invalid={bad && !c.title} onChange={e => set({ title: e.target.value })} /></Field>
              <Field label={t('task_assignee')}><Select size="sm" value={String(c.assignee || 'deal_owner')} onChange={e => set({ assignee: e.target.value })} options={personTargetOptions(meta.people, tc)} /></Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label={t('task_due')}><Input size="sm" type="number" dir="ltr" min={0} max={8760} value={Number(c.due_in_hours ?? 24)} onChange={e => set({ due_in_hours: Math.max(0, Math.min(8760, Number(e.target.value) || 0)) })} /></Field>
                <Field label={t('priority')}><Select size="sm" value={String(c.priority || 'normal')} onChange={e => set({ priority: e.target.value })} options={['low', 'normal', 'high', 'urgent'].map(p => ({ value: p, label: tc(`prio_${p}` as 'prio_low') }))} /></Field>
              </div>
            </div>
          )}
        </fieldset>
        {step.id && (st.sent || st.failed || st.replied || st.task) ? (
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line-soft pt-3 text-xs tabular">
            {step.kind === 'task' ? <Badge size="sm" tone="info">{t('stats_tasks', { n: fmtNumber(st.task || 0) })}</Badge> : <>
              <Badge size="sm" tone="success">{t('stats_sent', { n: fmtNumber(sent) })}</Badge>
              {!!st.failed && <Badge size="sm" tone="danger">{t('stats_failed', { n: fmtNumber(st.failed) })}</Badge>}
              <Badge size="sm" tone="violet">{t('stats_replied', { n: fmtNumber(st.replied || 0) })}</Badge>
              {replyRate !== null && <span className="text-muted">{t('reply_rate', { p: fmtNumber(replyRate) })}</span>}
            </>}
          </div>
        ) : null}
      </Card>
    </li>
  )
}

function EnrollModal({ open, onClose, seqId, firstDelay }: { open: boolean; onClose: () => void; seqId: string; firstDelay: number }) {
  const { t } = useT(dict)
  const { t: tc } = useAutoT()
  const qc = useQueryClient()
  const [picked, setPicked] = useState<CrmContactRef[]>([])
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (open) setPicked([]) }, [open])
  const submit = async () => {
    setBusy(true)
    try {
      const r = await axios.post(`/api/crm/automation/sequences/${seqId}/enroll`, { contact_ids: picked.map(p => p.id) })
      const ok = r.data.enrolled as number
      const skipped = picked.length - ok
      toast.success(skipped ? t('enrolled_some', { ok, skipped }) : t('enrolled_toast', { n: ok }))
      qc.invalidateQueries(['crm-automation'])
      onClose()
    } catch (e) { toast.error(autoErrorText(e, tc)) } finally { setBusy(false) }
  }
  return (
    <Modal open={open} onClose={onClose} size="md" icon={UserPlusIcon} title={t('enroll_title')}
      description={t('enroll_desc', { delay: firstDelay ? t('enroll_after', { delay: fmtDelay(firstDelay, tc) }) : t('enroll_now') })}
      footer={<><Button variant="secondary" onClick={onClose}>{tc('cancel')}</Button><Button loading={busy} disabled={!picked.length} onClick={submit}>{t('enroll_btn', { n: picked.length })}</Button></>}>
      <div className="flex flex-col gap-3">
        <Field label={t('add_contact')}>
          <ContactPicker value={null} onChange={c => c && setPicked(p => (p.some(x => x.id === c.id) || p.length >= 100 ? p : [...p, c]))} />
        </Field>
        {!picked.length ? <p className="text-sm text-muted">{t('picked_none')}</p> : (
          <ul className="flex max-h-64 flex-col divide-y divide-line-soft overflow-y-auto rounded-card border border-line-soft">
            {picked.map(c => (
              <li key={c.id} className="flex items-center gap-2 px-3 py-2">
                <Avatar name={c.name || c.phone || ''} size="xs" />
                <span className="min-w-0 flex-1 truncate text-sm text-ink" dir="auto">{contactLabel(c, '—')}</span>
                {c.name && c.phone && <span className="text-xs text-muted" dir="ltr">{phoneText(c.phone)}</span>}
                <button type="button" aria-label={tc('remove')} onClick={() => setPicked(p => p.filter(x => x.id !== c.id))} className="rounded p-1 text-muted hover:bg-surface-3 hover:text-ink"><XMarkIcon className="h-4 w-4" /></button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  )
}

function Enrollments({ seqId, canEdit, firstDelay, stepCount }: { seqId: string; canEdit: boolean; firstDelay: number; stepCount: number }) {
  const { t, fmtDate, fmtRelative } = useT(dict)
  const { t: tc } = useAutoT()
  const qc = useQueryClient()
  const [status, setStatus] = useState('all')
  const [enrolling, setEnrolling] = useState(false)
  const q = useInfiniteQuery<{ enrollments: Enrollment[] }>(['crm-automation', 'enrollments', seqId, status],
    ({ pageParam }) => axios.get(`/api/crm/automation/sequences/${seqId}`, { params: { ...(status !== 'all' ? { status } : {}), ...(pageParam ? { before: pageParam } : {}) } }).then(r => r.data),
    { retry: autoRetry, getNextPageParam: last => (last.enrollments.length === 50 ? last.enrollments[last.enrollments.length - 1].enrolled_at : undefined) })
  const rows = (q.data?.pages || []).flatMap(p => p.enrollments)
  const stop = async (id: string) => {
    try { await axios.patch(`/api/crm/automation/enrollments/${id}`, { action: 'stop' }); toast.success(t('stopped_toast')); qc.invalidateQueries(['crm-automation']) }
    catch (e) { toast.error(autoErrorText(e, tc)) }
  }
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <Tabs variant="pills" size="sm" value={status} onChange={setStatus} tabs={[{ id: 'all', label: tc('all') }, ...(['active', 'completed', 'stopped'] as const).map(s => ({ id: s, label: t(`st_${s}` as K) }))]} />
        <span className="flex-1" />
        {canEdit && <Button size="sm" icon={UserPlusIcon} onClick={() => setEnrolling(true)}>{t('enroll')}</Button>}
      </div>
      {q.isLoading ? <Card padding="none">{[0, 1, 2].map(i => <div key={i} className="border-b border-line-soft p-4 last:border-0"><Skeleton className="h-4 w-1/2" /></div>)}</Card>
        : q.isError ? <Card><LoadError size="sm" title={t('load_failed')} description={autoErrorText(q.error, tc)} onRetry={() => q.refetch()} /></Card>
        : !rows.length ? <EmptyState variant="card" size="sm" icon={UsersIcon} title={status === 'all' ? t('en_empty') : t('en_empty_filtered')}
            action={canEdit && status === 'all' ? <Button size="sm" icon={UserPlusIcon} onClick={() => setEnrolling(true)}>{t('enroll')}</Button> : undefined} />
        : (
          <Card padding="none">
            <ul className="divide-y divide-line-soft">
              {rows.map(e => (
                <li key={e.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3">
                  <Avatar name={e.contact?.name || e.contact?.phone || '?'} size="sm" />
                  <div className="min-w-0 flex-1">
                    <Link href={`/dashboard/crm/contacts/${e.contact_id}`} className="block truncate text-sm font-medium text-ink hover:text-link" dir="auto">{e.contact ? contactLabel(e.contact, '—') : '—'}</Link>
                    <p className="text-xs text-muted">
                      {t(`by_${e.enrolled_by}` as K)} · {fmtDate(e.enrolled_at)}
                      {e.status === 'active' && e.next_run_at && e.next_step < stepCount && <> · {t('next_step', { n: e.next_step + 1, when: fmtRelative(e.next_run_at) })}</>}
                    </p>
                  </div>
                  <Badge size="sm" dot tone={ST_TONE[e.status]}>{e.status === 'stopped' && e.stop_reason ? t(`sr_${e.stop_reason}` as K) : t(`st_${e.status}` as K)}</Badge>
                  {canEdit && e.status === 'active' && <Button size="xs" variant="ghost" icon={StopCircleIcon} onClick={() => stop(e.id)}>{t('stop')}</Button>}
                </li>
              ))}
            </ul>
          </Card>
        )}
      {q.hasNextPage && <Button variant="secondary" size="sm" loading={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}>{tc('load_more')}</Button>}
      <EnrollModal open={enrolling} onClose={() => setEnrolling(false)} seqId={seqId} firstDelay={firstDelay} />
    </div>
  )
}

export default function SequenceEditorPage() {
  const { t, fmtNumber } = useT(dict)
  const { t: tc } = useAutoT()
  const router = useRouter()
  const qc = useQueryClient()
  const id = typeof router.query.id === 'string' ? router.query.id : ''
  const isNew = id === 'new'
  const meta = useAutomationMeta()
  const canEdit = useAutoCanEdit(meta.data)
  const q = useQuery<{ sequence: Seq & { id: string }; steps: Step[]; active: number }>(['crm-automation', 'sequence', id],
    () => axios.get(`/api/crm/automation/sequences/${id}`).then(r => r.data), { enabled: !!id && !isNew, retry: autoRetry, refetchOnWindowFocus: false })
  const [seq, setSeq] = useState<Seq>(NEW_SEQ)
  const [steps, setSteps] = useState<Step[]>([newStep('text', true)])
  const [dirty, setDirty] = useState(false)
  const [tab, setTab] = useState('steps')
  const [busy, setBusy] = useState(false)
  const [bad, setBad] = useState<Set<string>>(new Set())
  const [err, setErr] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)
  const loaded = useRef('')
  useEffect(() => {
    // Read again after someone was enrolled or stopped: unsaved changes stay.
    if (q.data && dirty && loaded.current === q.data.sequence.id) return
    if (q.data) { loaded.current = q.data.sequence.id; setSeq({ ...NEW_SEQ, ...q.data.sequence }); setSteps(q.data.steps.length ? q.data.steps : [newStep('text', true)]); setDirty(false) }
  }, [q.data]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (isNew) { setSeq(NEW_SEQ); setSteps([newStep('text', true)]); setDirty(false); setTab('steps') } }, [isNew])
  const upd = (patch: Partial<Seq>) => { setSeq(s => ({ ...s, ...patch })); setDirty(true) }
  const setStep = (i: number, s: Step) => { setSteps(x => x.map((y, j) => (j === i ? s : y))); setDirty(true) }
  const totalMinutes = useMemo(() => steps.reduce((a, s) => a + s.delay_minutes, 0), [steps])

  const save = async () => {
    setBusy(true); setErr(null); setBad(new Set())
    const body = { ...seq, steps: steps.map(s => ({ id: s.id, delay_minutes: s.delay_minutes, kind: s.kind, config: s.config })) }
    try {
      if (isNew) {
        const r = await axios.post('/api/crm/automation/sequences', body)
        toast.success(t('created'))
        qc.invalidateQueries(['crm-automation'])
        router.replace(`/dashboard/crm/sequences/${r.data.sequence.id}`)
      } else {
        const r = await axios.put(`/api/crm/automation/sequences/${id}`, body)
        setSteps(r.data.steps) // new steps have their ids from here on
        toast.success(t('saved'))
        setDirty(false)
        qc.invalidateQueries(['crm-automation'])
      }
    } catch (e) {
      const f = errFields(e)
      setBad(new Set(f.map(x => x.field)))
      setErr(f.some(x => x.field === 'name') ? t('err_name') : f.some(x => x.field === 'send_window') ? t('no_open_day') : f.some(x => x.field === 'steps') ? t('err_no_steps') : f.some(x => x.field.startsWith('steps.')) ? t('err_steps') : autoErrorText(e, tc))
    } finally { setBusy(false) }
  }
  const remove = async () => {
    try { await axios.delete(`/api/crm/automation/sequences/${id}`); toast.success(t('deleted')); qc.invalidateQueries(['crm-automation']); router.replace('/dashboard/crm/sequences') }
    catch (e) { toast.error(autoErrorText(e, tc)) }
  }

  const plan = meta.data?.plan
  const locked = !!plan && !plan.allow_sequences
  const loading = meta.isLoading || (!isNew && q.isLoading) || !id
  const error = meta.error || (!isNew && q.error)

  return (
    <DashboardLayout title={seq.name || t('untitled')}>
      <div className="space-y-6">
        <PageHeader back={{ href: '/dashboard/crm/sequences', label: t('back') }} title={loading ? <Skeleton className="h-8 w-64" /> : (seq.name || t('untitled'))}
          actions={canEdit && !locked && !loading && !error ? <>
            {!isNew && <Button variant="ghost" icon={TrashIcon} onClick={() => setDeleting(true)}>{t('delete')}</Button>}
            <Button loading={busy} onClick={save}>{tc('save')}</Button>
          </> : undefined}>
          {dirty && !isNew && <Badge tone="warning" size="sm" dot className="self-start">{t('unsaved')}</Badge>}
        </PageHeader>
        {!canEdit && <Notice tone="info" icon={LockClosedIcon}>{tc('view_only')}</Notice>}
        {err && <Notice tone="danger">{err}</Notice>}

        {loading ? (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_360px]"><Card className="space-y-4"><Skeleton className="h-6 w-1/3" /><Skeleton className="h-28" /><Skeleton className="h-28" /></Card><Card><Skeleton className="h-60" /></Card></div>
        ) : error ? (
          <Card><LoadError title={t('load_failed')} description={autoErrorText(error, tc)} onRetry={() => { meta.refetch(); q.refetch() }} /></Card>
        ) : locked && isNew ? (
          <PlanLocked plan="pro" />
        ) : (
          <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
            <div className="min-w-0 space-y-5">
              {!isNew && <Tabs value={tab} onChange={setTab} tabs={[{ id: 'steps', label: t('tab_steps'), icon: QueueListIcon }, { id: 'enrollments', label: t('tab_enrollments'), icon: UsersIcon }]} />}
              {tab === 'steps' || isNew ? (
                <section aria-label={t('tab_steps')}>
                  {!isNew && canEdit && !!q.data?.active && <Notice tone="info" className="mb-5">{q.data.active === 1 ? t('inside_one') : t('inside_n', { n: fmtNumber(q.data.active) })}</Notice>}
                  <ol>
                    {steps.map((s, i) => (
                      <StepCard key={s.id || s.key || i} step={s} index={i} count={steps.length} meta={meta.data!} canEdit={canEdit && !locked} bad={bad.has(`steps.${i}`)}
                        onChange={x => setStep(i, x)} onRemove={() => { setSteps(x => x.filter((_, j) => j !== i)); setDirty(true) }}
                        onMove={d => { setSteps(x => { const a = [...x]; const j = i + d; if (j < 0 || j >= a.length) return x; [a[i], a[j]] = [a[j], a[i]]; return a }); setDirty(true) }} />
                    ))}
                  </ol>
                  {canEdit && !locked && (
                    <div className="flex flex-wrap gap-2 ps-10">
                      {(['text', 'template', 'media', 'task'] as StepKind[]).map(k => {
                        const I = KIND_ICON[k]
                        return <Button key={k} size="sm" variant="secondary" icon={steps.length >= 20 ? undefined : I} disabled={steps.length >= 20} onClick={() => { setSteps(x => [...x, newStep(k)]); setDirty(true) }}>{t(`kind_${k}` as K)}</Button>
                      })}
                    </div>
                  )}
                </section>
              ) : (
                <Enrollments seqId={id} canEdit={canEdit && !locked} firstDelay={steps[0]?.delay_minutes || 0} stepCount={steps.length} />
              )}
            </div>

            <aside className="flex flex-col gap-5">
              <Card padding="none">
                <SectionHead icon={QueueListIcon} title={t('tab_settings')} />
                <fieldset disabled={!canEdit || locked} className="flex flex-col gap-4 px-5 pb-5 pt-4">
                  <Field label={t('name')} required><Input dir="auto" maxLength={120} placeholder={t('name_ph')} value={seq.name} invalid={bad.has('name')} onChange={e => upd({ name: e.target.value })} /></Field>
                  <Field label={t('description')}><Textarea rows={2} dir="auto" maxLength={500} value={seq.description || ''} onChange={e => upd({ description: e.target.value })} /></Field>
                  {meta.data!.instances.length > 1 && (
                    <Field label={t('from_number')}><Select size="sm" value={seq.instance_id || ''} onChange={e => upd({ instance_id: e.target.value || null })}
                      options={[{ value: '', label: t('default_number') }, ...meta.data!.instances.map(n => ({ value: n.id, label: n.name }))]} /></Field>
                  )}
                  <Switch checked={seq.is_active} onChange={v => upd({ is_active: v })} label={t('active')} description={t('active_desc')} />
                  {totalMinutes > 0 && <p className="text-xs text-muted">{t('steps_n', { n: steps.length })} · {t('over', { delay: fmtDelay(totalMinutes, tc) })}</p>}
                </fieldset>
              </Card>
              <Card padding="none">
                <SectionHead icon={StopCircleIcon} title={t('stop_title')} />
                <fieldset disabled={!canEdit || locked} className="flex flex-col gap-3 px-5 pb-5 pt-4">
                  <Switch size="sm" checked={seq.stop_on_reply} onChange={v => upd({ stop_on_reply: v })} label={t('stop_reply')} />
                  <Switch size="sm" checked={seq.stop_on_booking} onChange={v => upd({ stop_on_booking: v })} label={t('stop_booking')} />
                  <Switch size="sm" checked={seq.stop_on_payment} onChange={v => upd({ stop_on_payment: v })} label={t('stop_payment')} />
                  <Switch size="sm" checked={seq.stop_on_deal_closed} onChange={v => upd({ stop_on_deal_closed: v })} label={t('stop_deal')} />
                </fieldset>
              </Card>
              <Card padding="none">
                <SectionHead icon={ClockIcon} title={t('window_title')} desc={t('window_desc')} />
                <div className="flex flex-col gap-4 px-5 pb-5 pt-4">
                  <Switch size="sm" disabled={!canEdit || locked} checked={!!seq.send_window} onChange={v => upd({ send_window: v ? defaultHours() : null })} label={t('window_on')} />
                  {seq.send_window && <HoursEditor idPrefix="seq-window" value={seq.send_window} disabled={!canEdit || locked} onChange={h => upd({ send_window: h })} />}
                  {neverOpen(seq.send_window) && <Notice tone="warning">{t('no_open_day')}</Notice>}
                </div>
              </Card>
            </aside>
          </div>
        )}
      </div>
      <ConfirmDialog open={deleting} onClose={() => setDeleting(false)} onConfirm={remove} destructive
        title={t('delete_title')} description={t('delete_desc', { name: seq.name })} confirmLabel={tc('delete')} cancelLabel={tc('cancel')} />
    </DashboardLayout>
  )
}
