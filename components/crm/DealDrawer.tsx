import React, { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { Dialog, Transition } from '@headlessui/react'
import { useMutation, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  XMarkIcon, TrophyIcon, XCircleIcon, ArrowUturnLeftIcon, TrashIcon, ChatBubbleLeftRightIcon,
  PlusCircleIcon, ArrowsRightLeftIcon, BanknotesIcon, PencilSquareIcon, UserIcon, ChatBubbleBottomCenterTextIcon, DocumentTextIcon,
} from '@heroicons/react/24/outline'
import { Avatar, Badge, Button, ConfirmDialog, Field, Input, Select, Skeleton, Textarea, cn } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/deals/deals'
import common from '@/locales/dashboard/common-a'
import { COMMON_CURRENCIES, effectiveProbability, parseMoney } from '@/lib/crm/logic'
import { DEAL_SOURCES, type CrmContactRef, type CrmDeal, type CrmDealActivity, type CrmPersonRef } from '@/lib/crm/types'
import { useDeal, crmKeys, type PipelineWithStages } from './hooks'
import { getProvider } from '@/lib/integrations/registry'
import { useDialogLayer } from '@/hooks/useDialogLayer'
import { ContactPicker } from './ContactPicker'
import { LostReasonModal } from './LostReasonModal'
import { useMoney, dateOnly } from './format'
import { useCrmErrorText } from './errors'
import { usePlanFeatures } from './shared'
import { usePermissions } from '@/components/layout/usePermissions'
import { canUseWhatsApp } from '@/lib/channels/phone-display'

interface Props {
  dealId: string | null
  onClose: () => void
  pipelines: PipelineWithStages[]
  members: CrmPersonRef[]
  canEdit: boolean
}

type Form = {
  title: string; value: string; currency: string; pipeline_id: string; stage_id: string; probability: string
  expected_close_date: string; owner_member_id: string; contact: CrmContactRef | null; source: string; notes: string
}

/** Won / lost / open again, or another stage: saved at once, together with what was typed. */
type QuickChange = { status?: 'won' | 'lost' | 'open'; lost_reason?: string; stage_id?: string }

const toForm = (d: CrmDeal): Form => ({
  title: d.title, value: String(Number(d.value) || 0), currency: d.currency, pipeline_id: d.pipeline_id, stage_id: d.stage_id,
  probability: d.probability === null ? '' : String(d.probability), expected_close_date: d.expected_close_date || '',
  owner_member_id: d.owner_member_id || '', contact: d.contact || null, source: d.source, notes: d.notes || '',
})

/** The fields that differ. */
const changed = (a: Form, b: Form): Array<keyof Form> => (Object.keys(a) as Array<keyof Form>)
  .filter(k => (k === 'contact' ? (a.contact?.id || null) !== (b.contact?.id || null) : a[k] !== b[k]))

/** Slide-over with every deal field, the stage track, won / lost and the activity timeline. */
export function DealDrawer({ dealId, onClose, pipelines, members, canEdit }: Props) {
  const { t, fmtDate, fmtDateTime, fmtRelative, dir } = useT(messages)
  const { t: tc } = useT(common)
  const { money } = useMoney()
  const features = usePlanFeatures()
  const canQuote = usePermissions().can('growth', 'edit') && features.allowQuotes
  const errText = useCrmErrorText()
  const qc = useQueryClient()
  const { data, isLoading, isError, refetch } = useDeal(dealId)
  const deal = data?.deal
  const [form, setForm] = useState<Form | null>(null)
  /** The deal as the form got it last: a field that still equals it was not touched. */
  const base = useRef<{ id: string; form: Form } | null>(null)
  /** The form as it was when the last change was sent. */
  const sent = useRef<Form | null>(null)
  const [lostOpen, setLostOpen] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const layer = useDialogLayer(!!dealId)
  const [note, setNote] = useState('')

  // A newer version of the same deal (saved here, or changed by a teammate) only fills the untouched fields.
  useEffect(() => {
    if (!deal) return
    const next = toForm(deal)
    const old = base.current?.id === deal.id ? base.current.form : null
    base.current = { id: deal.id, form: next }
    setForm(f => {
      if (!f || !old) return next
      let typed = changed(old, f)
      // Pipeline and stage belong together.
      if (typed.includes('pipeline_id')) typed.push('stage_id')
      else if (next.pipeline_id !== old.pipeline_id) typed = typed.filter(k => k !== 'stage_id')
      return { ...next, ...Object.fromEntries(typed.map(k => [k, f[k]])) }
    })
  }, [deal?.id, deal?.updated_at]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!dealId) { setForm(null); setNote(''); base.current = null } }, [dealId])

  const pipeline = pipelines.find(p => p.id === (form?.pipeline_id || deal?.pipeline_id))
  const stage = pipeline?.stages.find(s => s.id === (form?.stage_id || deal?.stage_id))
  const dirty = useMemo(() => !!deal && !!form && changed(toForm(deal), form).length > 0, [deal, form])

  const refresh = (updated?: CrmDeal) => {
    type DealData = { deal: CrmDeal; activities: CrmDealActivity[] }
    if (updated) qc.setQueryData<DealData>(crmKeys.deal(updated.id), old => (old ? { ...old, deal: updated } : old) as DealData)
    qc.invalidateQueries(['crm'])
  }

  const update = useMutation((body: Record<string, unknown>) => axios.put(`/api/crm/deals/${dealId}`, body).then(r => r.data.deal as CrmDeal), {
    onSuccess: (d, body) => {
      // What was sent is saved: these fields show the deal again. What was typed since stays.
      if (sent.current && base.current?.id === d.id) base.current = { id: d.id, form: sent.current }
      refresh(d)
      if (body.status === 'won') toast.success(t('won_toast'))
      else if (body.status === 'lost') { toast.success(t('lost_toast')); setLostOpen(false) }
      else if (body.status === 'open') toast.success(t('reopened_toast'))
      else toast.success(t('saved'))
    },
    onError: (e: unknown) => void toast.error(errText(e, t('save_failed'))),
  })
  const remove = useMutation(() => axios.delete(`/api/crm/deals/${dealId}`), {
    onSuccess: () => { setConfirmDelete(false); onClose(); qc.invalidateQueries(['crm'], { predicate: q => q.queryKey[2] !== dealId }); toast.success(t('deleted')) },
    onError: (e: unknown) => void toast.error(errText(e, t('delete_failed'))),
  })
  const addNote = useMutation((body: string) => axios.post(`/api/crm/deals/${dealId}/notes`, { body }), {
    onSuccess: () => { setNote(''); qc.invalidateQueries(crmKeys.deal(dealId || '')); toast.success(t('note_added')) },
    onError: (e: unknown) => void toast.error(errText(e, t('save_failed'))),
  })

  /** Save the changed fields, and with them `quick`. False: something in the form is wrong. */
  const save = (quick: QuickChange = {}): boolean => {
    if (!form || !deal) return false
    const value = parseMoney(form.value || '0')
    if (value === null) { toast.error(t('err_value')); return false }
    if (!form.title.trim()) { toast.error(t('err_title')); return false }
    const all: Record<keyof Form, Record<string, unknown>> = {
      title: { title: form.title.trim() }, value: { value }, currency: { currency: form.currency },
      pipeline_id: { pipeline_id: form.pipeline_id, stage_id: form.stage_id }, stage_id: { stage_id: form.stage_id },
      probability: { probability: form.probability === '' ? null : Number(form.probability) }, expected_close_date: { expected_close_date: form.expected_close_date || null },
      owner_member_id: { owner_member_id: form.owner_member_id || null }, contact: { contact_id: form.contact?.id || null },
      source: { source: form.source }, notes: { notes: form.notes || null },
    }
    sent.current = form
    update.mutate(Object.assign({}, ...changed(toForm(deal), form).map(k => all[k]), quick))
    return true
  }
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm(f => (f ? { ...f, [k]: v } : f))
  const ro = !canEdit
  const currencies = Array.from(new Set([form?.currency || 'USD', ...COMMON_CURRENCIES]))
  const sourceLabel = (s: string) => (`source_${s}` in messages.en ? t(`source_${s}` as 'source_manual') : getProvider(s)?.name || t('source_other'))
  const own = form?.source || 'manual'
  // The words other parts of the app write (a journey, a store …) can be kept, not chosen. An unknown one takes the place of "Other".
  const sources = Array.from(new Set([...(DEAL_SOURCES as readonly string[]), own])).filter(s => s !== 'other' || own === 'other' || sourceLabel(own) !== t('source_other'))

  return (
    <>
      <Transition show={!!dealId} as={Fragment}>
        <Dialog as="div" {...layer} className="relative z-modal" onClose={onClose} dir={dir}>
          <Transition.Child as={Fragment} enter="ease-out duration-200" enterFrom="opacity-0" enterTo="opacity-100" leave="ease-in duration-150" leaveFrom="opacity-100" leaveTo="opacity-0">
            <div className="fixed inset-0 bg-overlay/45 backdrop-blur-[2px]" aria-hidden="true" />
          </Transition.Child>
          <div className="fixed inset-0 flex justify-end overflow-hidden">
            <Transition.Child as={Fragment}
              enter="ease-out duration-250" enterFrom="ltr:translate-x-full rtl:-translate-x-full" enterTo="translate-x-0"
              leave="ease-in duration-200" leaveFrom="translate-x-0" leaveTo="ltr:translate-x-full rtl:-translate-x-full">
              <Dialog.Panel className="flex h-full w-full max-w-[560px] flex-col border-s border-line bg-surface shadow-dropdown">
                {/* Header */}
                <div className="flex items-start gap-3 border-b border-line-soft px-5 pb-4 pt-5 sm:px-6">
                  <div className="min-w-0 flex-1">
                    <p className="text-[11.5px] font-semibold uppercase tracking-wide text-muted">{t('deal_details')}</p>
                    <Dialog.Title className="mt-1 line-clamp-2 text-lg font-semibold leading-snug text-ink" dir="auto">
                      {deal ? deal.title : isLoading ? <Skeleton className="h-6 w-56" /> : '—'}
                    </Dialog.Title>
                    {deal && (
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <span className="tabular text-base font-bold text-ink"><bdi>{money(deal.value, deal.currency)}</bdi></span>
                        {deal.status === 'open' && stage && (
                          <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-3 px-2.5 py-1 text-xs font-medium text-body">
                            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: stage.color }} aria-hidden="true" />{stage.name}
                          </span>
                        )}
                        {deal.status === 'won' && <Badge tone="success" icon={TrophyIcon}>{t('won_on', { date: fmtDate(deal.closed_at) })}</Badge>}
                        {deal.status === 'lost' && <Badge tone="danger" icon={XCircleIcon}>{t('lost_on', { date: fmtDate(deal.closed_at) })}</Badge>}
                        {ro && <Badge tone="neutral">{t('read_only')}</Badge>}
                      </div>
                    )}
                  </div>
                  <button type="button" onClick={onClose} aria-label={t('close')}
                    className="-me-1.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-muted transition hover:bg-surface-3 hover:text-ink">
                    <XMarkIcon className="h-5 w-5" aria-hidden="true" />
                  </button>
                </div>

                <div className="min-h-0 flex-1 overflow-y-auto">
                  {isError ? <LoadError onRetry={() => refetch()} /> : !deal || !form ? (
                    <div className="flex flex-col gap-4 p-6"><Skeleton lines={3} /><Skeleton lines={4} /></div>
                  ) : (
                    <>
                      {/* Stage track */}
                      {pipeline && deal.status === 'open' && (
                        <div className="border-b border-line-soft px-5 py-4 sm:px-6">
                          <div className="flex gap-1" role="group" aria-label={t('f_stage')}>
                            {pipeline.stages.map((s, i) => {
                              const idx = pipeline.stages.findIndex(x => x.id === deal.stage_id)
                              const reached = i <= idx
                              return (
                                <button key={s.id} type="button" disabled={ro || update.isLoading} title={s.name}
                                  aria-current={s.id === deal.stage_id ? 'step' : undefined} aria-label={s.name}
                                  onClick={() => { if (s.id !== deal.stage_id) save({ stage_id: s.id }) }}
                                  className={cn('h-2.5 flex-1 rounded-full transition hover:opacity-80 disabled:cursor-default disabled:hover:opacity-100', !reached && 'bg-surface-3')}
                                  style={reached ? { backgroundColor: s.color } : undefined} />
                              )
                            })}
                          </div>
                          <p className="mt-2 text-xs text-muted">
                            {t('stage_since', { stage: stage?.name || '', date: fmtRelative(deal.stage_changed_at) })} · {t('pct', { n: effectiveProbability(deal, stage) })}
                          </p>
                        </div>
                      )}

                      {/* Won / lost actions */}
                      {canEdit && (
                        <div className="flex flex-wrap gap-2 border-b border-line-soft px-5 py-4 sm:px-6">
                          {deal.status === 'open' ? (
                            <>
                              <Button size="sm" icon={TrophyIcon} className="flex-1 sm:flex-none" loading={update.isLoading && update.variables?.status === 'won'} onClick={() => save({ status: 'won' })}>{t('mark_won')}</Button>
                              <Button size="sm" variant="danger-soft" icon={XCircleIcon} className="flex-1 sm:flex-none" onClick={() => setLostOpen(true)}>{t('mark_lost')}</Button>
                            </>
                          ) : (
                            <Button size="sm" variant="secondary" icon={ArrowUturnLeftIcon} loading={update.isLoading} onClick={() => save({ status: 'open' })}>{t('reopen')}</Button>
                          )}
                          {canQuote && (
                            <Button size="sm" variant="ghost" icon={DocumentTextIcon} href={`/dashboard/quotes/new?${new URLSearchParams({
                              deal_id: deal.id, currency: deal.currency,
                              ...(deal.contact ? { contact_id: deal.contact.id, name: deal.contact.name || '', phone: (canUseWhatsApp(deal.contact.phone) && deal.contact.phone) || '' } : {}),
                            })}`}>{t('create_quote')}</Button>
                          )}
                          {deal.contact_id && (
                            <Button size="sm" variant="ghost" icon={ChatBubbleLeftRightIcon} href={`/dashboard/chat?contact=${deal.contact_id}`}>{t('open_conversation')}</Button>
                          )}
                        </div>
                      )}
                      {deal.status === 'lost' && deal.lost_reason && (
                        <div className="mx-5 mt-4 rounded-xl bg-danger-bg/60 px-4 py-3 text-sm sm:mx-6">
                          <span className="font-semibold text-danger">{t('lost_reason_label')}: </span><span className="text-ink" dir="auto">{deal.lost_reason}</span>
                        </div>
                      )}

                      {/* Fields */}
                      <form className="grid gap-4 px-5 py-5 sm:grid-cols-2 sm:px-6" onSubmit={e => { e.preventDefault(); save() }}>
                        <Field label={t('f_title')} required className="sm:col-span-2">
                          <Input value={form.title} maxLength={200} readOnly={ro} onChange={e => set('title', e.target.value)} dir="auto" />
                        </Field>
                        <Field label={t('f_value')}>
                          <Input value={form.value} inputMode="decimal" readOnly={ro} onChange={e => set('value', e.target.value)} dir="ltr" className="tabular" />
                        </Field>
                        <Field label={t('f_currency')}>
                          <Select value={form.currency} disabled={ro} onChange={e => set('currency', e.target.value)} options={currencies.map(c => ({ value: c, label: c }))} />
                        </Field>
                        {pipelines.length > 1 && (
                          <Field label={t('f_pipeline')}>
                            <Select value={form.pipeline_id} disabled={ro} onChange={e => {
                              const p = pipelines.find(x => x.id === e.target.value)
                              setForm(f => (f ? { ...f, pipeline_id: e.target.value, stage_id: p?.stages[0]?.id || '' } : f))
                            }} options={pipelines.map(p => ({ value: p.id, label: p.name }))} />
                          </Field>
                        )}
                        <Field label={t('f_stage')}>
                          <Select value={form.stage_id} disabled={ro} onChange={e => set('stage_id', e.target.value)}
                            options={(pipeline?.stages || []).map(s => ({ value: s.id, label: s.name }))} />
                        </Field>
                        <Field label={t('f_probability')} hint={t('f_probability_hint', { n: stage?.probability ?? 0 })}>
                          <Input value={form.probability} inputMode="numeric" readOnly={ro} placeholder={String(stage?.probability ?? 0)}
                            onChange={e => set('probability', e.target.value.replace(/[^\d]/g, '').slice(0, 3))} className="tabular" endAdornment={<span className="text-muted">%</span>} />
                        </Field>
                        <Field label={t('f_close_date')}>
                          <Input type="date" value={form.expected_close_date} readOnly={ro} onChange={e => set('expected_close_date', e.target.value)} dir="ltr" />
                        </Field>
                        <Field label={t('f_owner')}>
                          <Select value={form.owner_member_id} disabled={ro} onChange={e => set('owner_member_id', e.target.value)}>
                            <option value="">{t('unassigned')}</option>
                            {members.map(m => <option key={m.id} value={m.id}>{m.name || m.email}</option>)}
                            {form.owner_member_id && !members.some(m => m.id === form.owner_member_id) && (
                              <option value={form.owner_member_id}>{deal.owner_member?.name || deal.owner_member?.email || t('former_member')}</option>
                            )}
                          </Select>
                        </Field>
                        <Field label={t('f_source')}>
                          <Select value={form.source} disabled={ro} onChange={e => set('source', e.target.value)} options={sources.map(s => ({ value: s, label: sourceLabel(s) }))} />
                        </Field>
                        <Field label={t('f_contact')} className="sm:col-span-2">
                          <ContactPicker value={form.contact} disabled={ro} onChange={c => set('contact', c)} />
                        </Field>
                        <Field label={t('f_notes')} className="sm:col-span-2">
                          <Textarea rows={3} maxLength={10000} value={form.notes} readOnly={ro} placeholder={ro ? undefined : t('f_notes_ph')} onChange={e => set('notes', e.target.value)} dir="auto" />
                        </Field>
                        <p className="text-xs text-muted sm:col-span-2">
                          {t('created_meta', { date: fmtDateTime(deal.created_at) })}
                          {deal.expected_close_date && <> · {t('close_on', { date: fmtDate(dateOnly(deal.expected_close_date)) })}</>}
                        </p>
                        {canEdit && dirty && (
                          <div className="sticky bottom-0 -mx-5 flex items-center justify-end gap-2 border-t border-line-soft bg-surface/95 px-5 py-3 backdrop-blur sm:col-span-2 sm:-mx-6 sm:px-6">
                            <span className="me-auto text-xs font-medium text-warning">{t('unsaved')}</span>
                            <Button type="button" size="sm" variant="secondary" onClick={() => setForm(toForm(deal))}>{t('discard')}</Button>
                            <Button type="submit" size="sm" loading={update.isLoading}>{tc('save')}</Button>
                          </div>
                        )}
                      </form>

                      {/* Activity */}
                      <section className="border-t border-line-soft px-5 py-5 sm:px-6" aria-labelledby="crm-activity-h">
                        <h3 id="crm-activity-h" className="mb-3 text-[11.5px] font-semibold uppercase tracking-wide text-muted">{t('activity')}</h3>
                        {canEdit && (
                          <form className="mb-5 flex flex-col gap-2" onSubmit={e => { e.preventDefault(); if (note.trim()) addNote.mutate(note.trim()) }}>
                            <Textarea rows={2} maxLength={5000} value={note} placeholder={t('note_ph')} onChange={e => setNote(e.target.value)} aria-label={t('note_ph')} dir="auto" className="bg-warning-bg/30" />
                            <div className="flex justify-end"><Button type="submit" size="sm" variant="secondary" disabled={!note.trim()} loading={addNote.isLoading}>{t('add_note')}</Button></div>
                          </form>
                        )}
                        <Timeline activities={data?.activities || []} members={members} />
                      </section>

                      {canEdit && (
                        <div className="border-t border-line-soft px-5 py-4 sm:px-6">
                          <Button size="sm" variant="ghost" icon={TrashIcon} className="text-danger hover:bg-danger-bg hover:text-danger" onClick={() => setConfirmDelete(true)}>{t('delete_deal')}</Button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              </Dialog.Panel>
            </Transition.Child>
          </div>
        </Dialog>
      </Transition>

      <LostReasonModal open={lostOpen} onClose={() => setLostOpen(false)} saving={update.isLoading} dealTitle={deal?.title}
        onConfirm={reason => { if (!save({ status: 'lost', lost_reason: reason })) setLostOpen(false) }} />
      <ConfirmDialog destructive open={confirmDelete} onClose={() => setConfirmDelete(false)} loading={remove.isLoading}
        onConfirm={() => remove.mutate()} title={t('delete_title')} description={t('delete_desc')} confirmLabel={tc('delete')} />
    </>
  )
}

function Timeline({ activities, members }: { activities: CrmDealActivity[]; members: CrmPersonRef[] }) {
  const { t, fmtRelative, fmtDateTime } = useT(messages)
  const { money } = useMoney()
  if (!activities.length) return <p className="py-4 text-center text-sm text-muted">{t('activity_empty')}</p>
  const person = (id: unknown) => { const m = members.find(x => x.id === id); return m ? (m.name || m.email || '') : t('former_member') }
  const describe = (a: CrmDealActivity): { icon: React.ElementType; text: string; tone: string } => {
    const d = a.data || {}
    switch (a.type) {
      case 'created': return { icon: PlusCircleIcon, tone: 'text-brand-ink', text: t('act_created', { stage: String(d.stage_name || '') }) }
      case 'stage_changed': return { icon: ArrowsRightLeftIcon, tone: 'text-brand-ink', text: t('act_stage', { from: String(d.from_name || '—'), to: String(d.to_name || '—') }) }
      case 'value_changed': return { icon: BanknotesIcon, tone: 'text-violet', text: t('act_value', { from: money(Number(d.from), String(d.from_currency || d.currency || 'USD')), to: money(Number(d.to), String(d.currency || 'USD')) }) }
      case 'status_changed':
        if (d.to === 'won') return { icon: TrophyIcon, tone: 'text-success', text: t('act_won') }
        if (d.to === 'lost') return { icon: XCircleIcon, tone: 'text-danger', text: d.lost_reason ? t('act_lost_reason', { reason: String(d.lost_reason) }) : t('act_lost') }
        return { icon: ArrowUturnLeftIcon, tone: 'text-brand-ink', text: t('act_reopened') }
      case 'owner_changed': return { icon: UserIcon, tone: 'text-brand-ink', text: d.to ? t('act_owner', { name: person(d.to) }) : t('act_owner_none') }
      case 'note': return { icon: ChatBubbleBottomCenterTextIcon, tone: 'text-warning', text: t('act_note') }
      default: return { icon: PencilSquareIcon, tone: 'text-muted', text: t('act_updated') }
    }
  }
  return (
    <ol className="relative flex flex-col gap-4 ps-7">
      <span className="absolute inset-y-1 start-[11px] w-px bg-line" aria-hidden="true" />
      {activities.map(a => {
        const x = describe(a)
        const who = a.actor?.name || a.actor?.email || t('someone')
        return (
          <li key={a.id} className="relative">
            <span className="absolute -start-7 top-0 flex h-[23px] w-[23px] items-center justify-center rounded-full bg-surface ring-2 ring-line">
              <x.icon className={cn('h-3.5 w-3.5', x.tone)} aria-hidden="true" />
            </span>
            <p className="text-[13px] leading-snug text-body">
              <span className="font-semibold text-ink">{who}</span> <span dir="auto">{x.text}</span>
            </p>
            {a.type === 'note' && a.body && (
              <p className="mt-1.5 whitespace-pre-wrap rounded-xl bg-warning-bg/40 px-3 py-2 text-[13px] leading-relaxed text-ink" dir="auto">{a.body}</p>
            )}
            <time className="mt-0.5 block text-[11.5px] text-muted" dateTime={a.created_at} title={fmtDateTime(a.created_at)}>{fmtRelative(a.created_at)}</time>
          </li>
        )
      })}
    </ol>
  )
}

