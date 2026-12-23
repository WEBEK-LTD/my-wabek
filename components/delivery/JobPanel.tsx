// One delivery: customer, links, courier, status actions, cash, proof, timeline.
import React, { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ArrowTopRightOnSquareIcon, BanknotesIcon, CameraIcon, ChatBubbleOvalLeftEllipsisIcon, CheckBadgeIcon, ClipboardDocumentIcon,
  KeyIcon, MapPinIcon, PencilIcon, PhoneIcon, TruckIcon,
} from '@heroicons/react/24/outline'
import { Badge, Button, Card, ConfirmDialog, Field, Input, Modal, Select, Skeleton, Switch, Textarea, cn } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { rich } from '@/components/settings/Shared'
import { useT } from '@/lib/i18n-local'
import { sendErrorText } from '@/lib/send-error-text'
import messages from '@/locales/dashboard/delivery/board'
import common from '@/locales/dashboard/delivery/common'
import { FAILURE_REASONS, StatusBadge, useDeliveryError, useMoney, type Courier, type Job, type JobStatus } from './shared'
import { SignatureImage, SignaturePad, fileToDataUrl, type Strokes } from './SignaturePad'

const NEXT: Record<JobStatus, JobStatus[]> = {
  unassigned: ['cancelled'],
  assigned: ['picked_up', 'on_the_way', 'failed', 'unassigned', 'cancelled'],
  picked_up: ['on_the_way', 'delivered', 'failed', 'cancelled'],
  on_the_way: ['delivered', 'failed', 'cancelled'],
  failed: ['assigned', 'unassigned', 'cancelled'],
  delivered: [],
  cancelled: [],
}

function Section({ title, children, aside }: { title: string; children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2"><h3 className="eyebrow">{title}</h3>{aside}</div>
      {children}
    </section>
  )
}

export function JobPanel({ jobId, couriers, proofRules, canEdit, canManage, onClose }: {
  jobId: string | null; couriers: Courier[]; proofRules: { require_photo: boolean; require_signature: boolean; require_otp: boolean }
  canEdit: boolean; canManage: boolean; onClose: () => void
}) {
  const { t, lang, fmtDate, fmtDateTime } = useT(messages)
  const { t: tc } = useT(common)
  const money = useMoney()
  const errText = useDeliveryError()
  const qc = useQueryClient()
  const key = ['delivery-job', jobId]
  const q = useQuery<{ job: Job }>(key, () => axios.get(`/api/delivery/jobs/${jobId}`).then(r => r.data), { enabled: !!jobId })
  const job = q.data?.job
  const [failOpen, setFailOpen] = useState(false)
  const [reason, setReason] = useState<string>('no_answer')
  const [note, setNote] = useState('')
  const [notify, setNotify] = useState(true)
  const [cancelOpen, setCancelOpen] = useState(false)
  const [noCodeOpen, setNoCodeOpen] = useState(false)
  const [noCode, setNoCode] = useState('')
  const [cash, setCash] = useState('')
  const [cashNote, setCashNote] = useState('')
  const [code, setCode] = useState('')
  const [sig, setSig] = useState<Strokes>([])
  const [sigOpen, setSigOpen] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => { setFailOpen(false); setNote(''); setNoCodeOpen(false); setNoCode(''); setCode(''); setSig([]); setSigOpen(false); setNotify(true); setCashNote('') }, [jobId])
  useEffect(() => { if (job) setCash(job.cash_collected === null ? (job.cod_amount ? String(job.cod_amount) : '') : String(job.cash_collected)) }, [job?.id, job?.cash_collected, job?.cod_amount]) // eslint-disable-line react-hooks/exhaustive-deps

  const done = (data: { job: Job }) => { qc.setQueryData(key, data); qc.invalidateQueries('delivery-board'); qc.invalidateQueries('delivery-assignable') }
  const onErr = (e: unknown) => { toast.error(errText(e)); if ((e as { response?: { data?: { code?: string } } })?.response?.data?.code === 'conflict') q.refetch() }
  const patch = useMutation((b: Record<string, unknown>) => axios.patch(`/api/delivery/jobs/${jobId}`, b).then(r => r.data), { onSuccess: d => { done(d); toast.success(tc('saved')) }, onError: onErr })
  const proof = useMutation((b: Record<string, unknown>) => axios.post(`/api/delivery/jobs/${jobId}/proof`, b).then(r => r.data), { onSuccess: done, onError: onErr })

  // The amount in the field goes along: it is what the office sees as collected.
  const deliver = (more: Record<string, unknown> = {}) => ({ status: 'delivered', ...(job && job.cod_amount > 0 && cash !== '' ? { cash_collected: Number(cash) } : {}), ...more })
  const move = (to: JobStatus) => {
    if (to === 'failed') { setFailOpen(true); return }
    if (to === 'cancelled') { setCancelOpen(true); return }
    if (to === 'delivered' && proofRules.require_otp && !job?.otp_verified_at) { setNoCodeOpen(true); return }
    patch.mutate(to === 'delivered' ? deliver() : { status: to })
  }
  const actorLabel = (k: string) => (k === 'courier' ? t('by_courier') : k === 'system' ? t('by_system') : '')
  const evText = (e: NonNullable<Job['events']>[number]) => {
    if (e.type === 'status') {
      const more = [e.details?.reason === 'order_cancelled' ? t('ev_order_cancelled') : e.details?.without_code ? t('ev_without_code', { note: String(e.details.without_code) }) : '',
        e.details?.planned_for ? t('ev_planned_for', { date: fmtDate(String(e.details.planned_for)) }) : ''].filter(Boolean).join(tc('list_sep'))
      return `${t('ev_status', { to: tc(`st_${e.to_status as JobStatus}`) })}${more ? ` (${more})` : ''}`
    }
    if (e.type === 'order_changed') {
      return [e.details?.address && t('ev_order_address'), e.details?.amount !== undefined && t('ev_order_cash', { amount: money(Number(e.details.amount), String(e.details.currency || job?.currency || '')) })].filter(Boolean).join(' · ')
    }
    const sendError = e.details?.error ? `: ${sendErrorText(e.details.error, lang)}` : ''
    if (e.type === 'courier_notified') return e.details?.ok === false ? `${t('ev_courier_not_told')}${sendError}` : t('ev_courier_told')
    if (e.type === 'assign') { const c = couriers.find(x => x.id === (e.details?.courier_id as string)); return c ? `${t('ev_assign')} · ${c.name}` : tc(`st_${(e.to_status || 'unassigned') as JobStatus}`) }
    if (e.type === 'message') return e.details?.ok ? t('ev_message') : `${t('ev_message_failed')}${sendError}`
    if (e.type === 'otp_sent') return t('ev_otp_sent')
    if (e.type === 'otp_failed') return t('ev_otp_failed')
    if (e.type === 'proof') return t('ev_proof', { kind: tc(`proof_${String(e.details?.kind || 'photo')}` as 'proof_photo') })
    if (e.type === 'earlier_try') {
      const d = e.details || {}
      const kept: React.ReactNode[] = [!!d.photo_url && <a key="photo" href={String(d.photo_url)} target="_blank" rel="noopener noreferrer" className="text-brand-ink underline">{tc('proof_photo')}</a>,
        !!d.signature_svg && tc('proof_signature'), !!d.otp_verified_at && tc('proof_otp'), typeof d.amount === 'number' && money(d.amount, String(d.currency || job?.currency || ''))].filter(Boolean)
      return <>{rich(t('ev_earlier_try'), { list: kept.flatMap((k, i) => (i ? [tc('list_sep'), k] : [k])) })}</>
    }
    if (e.type === 'cash' && e.details?.corrected_from !== undefined) {
      const cur = String(e.details.currency || job?.currency || '')
      return `${t('ev_cash_corrected', { from: money(Number(e.details.corrected_from), cur), amount: money(Number(e.details.amount || 0), cur) })}${e.details.note ? ` (${String(e.details.note)})` : ''}`
    }
    if (e.type === 'cash') return t('ev_cash', { amount: money(Number(e.details?.amount || 0), String(e.details?.currency || job?.currency || '')) })
    return e.type
  }

  const open = ['assigned', 'picked_up', 'on_the_way'].includes(job?.status || '')
  const settled = !!job?.settlement_id
  const title = job ? t('job_title', { ref: tc('order_ref', { ref: job.order_ref || '' }) }) : ''

  return (
    <Modal open={!!jobId} onClose={onClose} size="lg" icon={TruckIcon} title={title || ' '}
      description={job ? <span className="inline-flex flex-wrap items-center gap-2"><StatusBadge status={job.status} />{job.order_kind === 'cod' ? <Badge size="sm">{tc('kind_cod')}</Badge> : null}</span> : undefined}>
      {q.isLoading ? <Skeleton lines={10} /> : q.isError || !job ? <LoadError size="sm" onRetry={() => q.refetch()} /> : (
        <div className="flex flex-col gap-6">
          {/* Customer */}
          <Card padding="sm" className="flex flex-col gap-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[15px] font-semibold text-ink" dir="auto">{job.customer_name || tc('unknown_customer')}</p>
                <p className="tabular text-sm text-muted" dir="ltr">{job.customer_phone ? `+${job.customer_phone}` : tc('no_phone')}</p>
              </div>
              {job.cod_amount > 0 ? <Badge tone="warning" icon={BanknotesIcon}>{tc('cod', { amount: money(job.cod_amount, job.currency) })}</Badge> : <Badge tone="success">{tc('prepaid')}</Badge>}
            </div>
            <p className="flex items-start gap-2 text-sm text-body"><MapPinIcon className="mt-0.5 h-4 w-4 shrink-0 text-muted" aria-hidden="true" /><span dir="auto">{[job.address_text, job.city].filter(Boolean).join(', ') || tc('no_address')}</span></p>
            {job.notes && <p className="rounded-xl bg-surface-2 px-3 py-2 text-sm text-body" dir="auto">{job.notes}</p>}
            <div className="flex flex-wrap gap-2">
              {job.links.call && <Button size="sm" variant="secondary" icon={PhoneIcon} href={job.links.call}>{t('call')}</Button>}
              {job.links.whatsapp && <Button size="sm" variant="secondary" icon={ChatBubbleOvalLeftEllipsisIcon} href={job.links.whatsapp} external>{t('whatsapp')}</Button>}
              {job.links.navigate && <Button size="sm" variant="secondary" icon={MapPinIcon} href={job.links.navigate} external>{t('navigate')}</Button>}
              <Button size="sm" variant="ghost" icon={ClipboardDocumentIcon} onClick={() => navigator.clipboard?.writeText(job.links.track).then(() => toast.success(t('copied')))}>{t('track_link')}</Button>
              {job.order_kind === 'commerce' && <Button size="sm" variant="ghost" iconEnd={ArrowTopRightOnSquareIcon} href={`/dashboard/commerce/orders/${job.order_id}`}>{t('open_order')}</Button>}
            </div>
          </Card>

          {/* Courier + status */}
          {canEdit && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('reassign')}>
                <Select value={job.courier_id || ''} disabled={patch.isLoading || ['delivered', 'cancelled'].includes(job.status)}
                  onChange={e => patch.mutate({ courier_id: e.target.value || null })}
                  options={[{ value: '', label: t('unassign') }, ...couriers.filter(c => c.is_active || c.id === job.courier_id).map(c => ({ value: c.id, label: c.name }))]} />
              </Field>
              <Field label={t('route_day')}>
                <Input type="date" dir="ltr" value={job.route_date} disabled={patch.isLoading || ['delivered', 'cancelled'].includes(job.status)}
                  onChange={e => e.target.value && patch.mutate({ route_date: e.target.value })} />
              </Field>
            </div>
          )}
          {job.failure_reason && <p className="rounded-xl border border-danger/25 bg-danger-bg px-3 py-2 text-sm text-danger">{t('reason_label', { reason: tc(`r_${job.failure_reason}` as 'r_other') })}{job.failure_note ? ` — ${job.failure_note}` : ''}</p>}
          {canEdit && NEXT[job.status].length > 0 && (
            <Section title={t('actions')}>
              <div className="flex flex-wrap gap-2">
                {NEXT[job.status].map(to => (
                  <Button key={to} size="sm" loading={patch.isLoading && patch.variables?.status === to}
                    variant={to === 'delivered' ? 'primary' : to === 'failed' || to === 'cancelled' ? 'danger-soft' : 'secondary'}
                    onClick={() => move(to)}>{t(`to_${to}` as 'to_delivered')}</Button>
                ))}
              </div>
              {failOpen && (
                <Card padding="sm" className="flex flex-col gap-3 border-danger/30">
                  <Field label={t('fail_reason')}>
                    <Select value={reason} onChange={e => setReason(e.target.value)} options={FAILURE_REASONS.map(r => ({ value: r, label: tc(`r_${r}`) }))} />
                  </Field>
                  <Field label={t('fail_note')}><Textarea rows={2} value={note} onChange={e => setNote(e.target.value)} maxLength={500} /></Field>
                  <Switch size="sm" checked={notify} onChange={setNotify} label={t('notify_customer')} />
                  <div className="flex justify-end gap-2">
                    <Button size="sm" variant="ghost" onClick={() => setFailOpen(false)}>{tc('cancel')}</Button>
                    <Button size="sm" variant="danger" loading={patch.isLoading} onClick={() => patch.mutate({ status: 'failed', reason, note, notify }, { onSuccess: () => setFailOpen(false) })}>{t('confirm_fail')}</Button>
                  </div>
                </Card>
              )}
              {noCodeOpen && (
                <Card padding="sm" className="flex flex-col gap-3">
                  <p className="text-sm font-semibold text-ink">{t('no_code_title')}</p>
                  <Field label={t('no_code_why')} hint={t('no_code_hint')}><Textarea rows={2} value={noCode} onChange={e => setNoCode(e.target.value)} maxLength={500} /></Field>
                  <div className="flex justify-end gap-2">
                    <Button size="sm" variant="ghost" onClick={() => setNoCodeOpen(false)}>{tc('cancel')}</Button>
                    <Button size="sm" disabled={!noCode.trim()} loading={patch.isLoading} onClick={() => patch.mutate(deliver({ without_code: noCode.trim() }), { onSuccess: () => setNoCodeOpen(false) })}>{t('no_code_confirm')}</Button>
                  </div>
                </Card>
              )}
            </Section>
          )}

          {/* Cash */}
          {(job.cod_amount > 0 || job.cash_collected !== null) && (
            <Section title={t('cash')} aside={job.settlement_id ? <Badge size="sm" tone="success" icon={CheckBadgeIcon}>{t('cash_settled')}</Badge> : undefined}>
              <div className="grid items-end gap-3 sm:grid-cols-[1fr_1fr_auto]">
                <div className="rounded-xl bg-surface-2 px-3 py-2.5"><p className="text-xs text-muted">{t('cash_due')}</p><p className="tabular font-semibold text-ink">{money(job.cod_amount, job.currency)}</p></div>
                <Field label={t('cash_collected')}>
                  <Input type="number" inputMode="decimal" dir="ltr" min={0} step="0.01" value={cash} disabled={!canEdit || (!!job.settlement_id && !canManage) || !['assigned', 'picked_up', 'on_the_way', 'delivered'].includes(job.status)} onChange={e => setCash(e.target.value)} />
                </Field>
                {canEdit && (!job.settlement_id || canManage) && ['assigned', 'picked_up', 'on_the_way', 'delivered'].includes(job.status) && <Button variant="secondary" loading={patch.isLoading && patch.variables?.cash_collected !== undefined} disabled={cash === '' || (settled && (!cashNote.trim() || Number(cash) === job.cash_collected))} onClick={() => patch.mutate({ cash_collected: Number(cash), ...(settled ? { cash_note: cashNote.trim() } : {}) }, { onSuccess: () => setCashNote('') })}>{t('cash_save')}</Button>}
              </div>
              {settled && canEdit && canManage && cash !== '' && Number(cash) !== job.cash_collected && (
                <Field label={t('cash_note')} hint={t('cash_note_hint')}><Textarea rows={2} value={cashNote} onChange={e => setCashNote(e.target.value)} maxLength={500} /></Field>
              )}
            </Section>
          )}

          {/* Proof */}
          <Section title={t('proof')}>
            <div className="grid gap-3 sm:grid-cols-3">
              <Card padding="sm" className="flex flex-col gap-2">
                <p className="flex items-center gap-2 text-sm font-medium text-ink"><CameraIcon className="h-4 w-4 text-muted" aria-hidden="true" />{tc('proof_photo')}{proofRules.require_photo && <Badge size="sm" tone="info">{t('required')}</Badge>}</p>
                {job.photo_url
                  // eslint-disable-next-line @next/next/no-img-element
                  ? <a href={job.photo_url} target="_blank" rel="noopener noreferrer"><img src={job.photo_url} alt={t('photo_alt')} className="aspect-[4/3] w-full rounded-xl border border-line-soft object-cover" /></a>
                  : null}
                {canEdit && open && (
                  <>
                    <input ref={fileRef} type="file" accept="image/*" capture="environment" className="sr-only" aria-label={t('photo_add')}
                      onChange={async e => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; try { proof.mutate({ action: 'photo', photo: await fileToDataUrl(f) }) } catch { toast.error(tc('error_generic')) } }} />
                    <Button size="sm" variant="secondary" icon={CameraIcon} loading={proof.isLoading && proof.variables?.action === 'photo'} onClick={() => fileRef.current?.click()}>{job.has_photo ? t('photo_replace') : t('photo_add')}</Button>
                  </>
                )}
              </Card>
              <Card padding="sm" className="flex flex-col gap-2">
                <p className="flex items-center gap-2 text-sm font-medium text-ink"><PencilIcon className="h-4 w-4 text-muted" aria-hidden="true" />{tc('proof_signature')}{proofRules.require_signature && <Badge size="sm" tone="info">{t('required')}</Badge>}</p>
                {job.signature_svg ? <SignatureImage svg={job.signature_svg} alt={t('signature_alt')} /> : null}
                {canEdit && open && !sigOpen && <Button size="sm" variant="secondary" icon={PencilIcon} onClick={() => { setSig([]); setSigOpen(true) }}>{t('signature_add')}</Button>}
              </Card>
              <Card padding="sm" className="flex flex-col gap-2">
                <p className="flex items-center gap-2 text-sm font-medium text-ink"><KeyIcon className="h-4 w-4 text-muted" aria-hidden="true" />{tc('proof_otp')}{proofRules.require_otp && <Badge size="sm" tone="info">{t('required')}</Badge>}</p>
                {job.otp_verified_at ? <Badge tone="success" icon={CheckBadgeIcon}>{t('otp_verified')}</Badge> : canEdit && open ? (
                  <>
                    {job.otp_sent_at && !job.otp_locked && (
                      <div className="flex gap-2">
                        <Input dir="ltr" inputMode="numeric" maxLength={6} value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ''))} aria-label={t('otp_enter')} placeholder="0000" className="tabular" />
                        <Button size="sm" loading={proof.isLoading && proof.variables?.action === 'otp_verify'} disabled={code.length < 4} onClick={() => proof.mutate({ action: 'otp_verify', code }, { onSuccess: () => { setCode('') } })}>{t('otp_verify')}</Button>
                      </div>
                    )}
                    <Button size="sm" variant="secondary" loading={proof.isLoading && proof.variables?.action === 'otp_send'} disabled={!job.customer_phone}
                      onClick={() => proof.mutate({ action: 'otp_send' }, { onSuccess: () => { toast.success(t('otp_sent')) } })}>{job.otp_sent_at ? t('otp_resend') : t('otp_send')}</Button>
                  </>
                ) : null}
              </Card>
            </div>
            {sigOpen && (
              <Card padding="sm" className="flex flex-col gap-3">
                <p className="text-sm text-muted">{t('signature_hint')}</p>
                <SignaturePad value={sig} onChange={setSig} label={t('signature_add')} />
                <div className="flex justify-end gap-2">
                  <Button size="sm" variant="ghost" onClick={() => setSig([])}>{t('signature_clear')}</Button>
                  <Button size="sm" variant="ghost" onClick={() => setSigOpen(false)}>{tc('cancel')}</Button>
                  <Button size="sm" loading={proof.isLoading && proof.variables?.action === 'signature'} disabled={!sig.length}
                    onClick={() => proof.mutate({ action: 'signature', strokes: sig }, { onSuccess: () => setSigOpen(false) })}>{t('signature_save')}</Button>
                </div>
              </Card>
            )}
          </Section>

          {/* Timeline */}
          {!!job.events?.length && (
            <Section title={t('timeline')}>
              <ol className="relative flex flex-col gap-3 border-s border-line-soft ps-4">
                {job.events.map(e => (
                  <li key={e.id} className="relative">
                    <span aria-hidden="true" className={cn('absolute -start-[21px] top-1.5 h-2.5 w-2.5 rounded-full ring-4 ring-surface', e.type === 'status' && e.to_status === 'failed' ? 'bg-danger' : e.type === 'status' && e.to_status === 'delivered' ? 'bg-success' : 'bg-brand-teal')} />
                    <p className="text-sm text-ink">{evText(e)} {actorLabel(e.actor_kind) && <span className="text-muted">· {actorLabel(e.actor_kind)}</span>}</p>
                    <p className="text-xs text-muted">{fmtDateTime(e.created_at)}</p>
                  </li>
                ))}
              </ol>
            </Section>
          )}
        </div>
      )}
      <ConfirmDialog open={cancelOpen} onClose={() => setCancelOpen(false)} destructive title={t('cancel_title')} description={t('cancel_desc')}
        confirmLabel={t('to_cancelled')} cancelLabel={tc('close')} loading={patch.isLoading}
        onConfirm={() => patch.mutate({ status: 'cancelled' }, { onSuccess: () => setCancelOpen(false) })} />
    </Modal>
  )
}
