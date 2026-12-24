import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { ClockIcon, PencilSquareIcon, PlusIcon, Squares2X2Icon, TrashIcon, UserGroupIcon } from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import { Badge, Button, Card, Checkbox, ConfirmDialog, EmptyState, Field, Input, Modal, PageHeader, Skeleton, Switch, Textarea, Tooltip, cn } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/appointments/manage'
import cal from '@/locales/dashboard/appointments/calendar'
import common from '@/locales/dashboard/appointments/common'
import { apiFields, SchedulingGate, useApiErrorText, type SchedulingOverview } from '@/components/appointments/SchedulingGate'
import { AppointmentsTabs } from '@/components/appointments/AppointmentsTabs'
import { money } from '@/components/appointments/time'
import type { Service, Staff } from '@/components/appointments/types'

import { ColorPicker, COLORS } from '@/components/appointments/ColorPicker'

interface Form {
  name: string; description: string; duration_min: string; price: string; buffer_before_min: string; buffer_after_min: string
  color: string; deposit_override: string; staff_ids: string[]; is_public: boolean; is_active: boolean
}
const EMPTY: Form = { name: '', description: '', duration_min: '30', price: '0', buffer_before_min: '0', buffer_after_min: '0', color: COLORS[0], deposit_override: '', staff_ids: [], is_public: true, is_active: true }
const toForm = (s: Service): Form => ({
  name: s.name, description: s.description || '', duration_min: String(s.duration_min), price: String(s.price), buffer_before_min: String(s.buffer_before_min),
  buffer_after_min: String(s.buffer_after_min), color: s.color, deposit_override: s.deposit_override === null ? '' : String(s.deposit_override),
  staff_ids: s.staff_ids, is_public: s.is_public, is_active: s.is_active,
})

function ServiceModal({ open, onClose, initial, id, staff, currency, deposits }: { open: boolean; onClose: () => void; initial: Form; id: string | null; staff: Staff[]; currency: string; deposits: boolean }) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const errText = useApiErrorText()
  const qc = useQueryClient()
  const [f, setF] = useState<Form>(initial)
  const [bad, setBad] = useState<string[]>([])
  useEffect(() => { if (open) { setF(initial); setBad([]) } }, [open, initial])
  const set = <K extends keyof Form>(k: K, v: Form[K]) => { setF(x => ({ ...x, [k]: v })); setBad(l => l.filter(x => x !== k)) }
  const wrong = (k: keyof Form) => (bad.includes(k) ? t('check_field') : undefined)
  // Somebody switched off who still has this service stays visible, so taking them off is a choice.
  const people = staff.filter(s => s.is_active || initial.staff_ids.includes(s.id))
  const nobody = f.staff_ids.length > 0 && staff.length > 0 && !staff.some(s => s.is_active && f.staff_ids.includes(s.id))
  const valid = f.name.trim() && Number(f.duration_min) >= 5 && Number(f.price) >= 0
  const save = useMutation(() => {
    const body = {
      name: f.name.trim(), description: f.description.trim(), duration_min: Number(f.duration_min), price: Number(f.price) || 0,
      buffer_before_min: Number(f.buffer_before_min) || 0, buffer_after_min: Number(f.buffer_after_min) || 0, color: f.color,
      deposit_override: f.deposit_override === '' ? null : Number(f.deposit_override), staff_ids: f.staff_ids, is_public: f.is_public, is_active: f.is_active,
    }
    return id ? axios.put(`/api/appointments/services/${id}`, body) : axios.post('/api/appointments/services', body)
  }, {
    onSuccess: () => { qc.invalidateQueries('appt-services'); qc.invalidateQueries('appointments-overview'); toast.success(t('service_saved')); onClose() },
    onError: (e: unknown) => { setBad(apiFields(e)); toast.error(errText(e, t('save_failed'))) },
  })
  return (
    <Modal open={open} onClose={onClose} title={id ? t('edit_service') : t('new_service')} icon={Squares2X2Icon} size="lg"
      footer={<div className="flex w-full justify-end gap-2"><Button variant="secondary" onClick={onClose}>{tc('cancel')}</Button><Button onClick={() => save.mutate()} loading={save.isLoading} disabled={!valid}>{tc('save')}</Button></div>}>
      <form className="flex flex-col gap-4" onSubmit={e => { e.preventDefault(); if (valid) save.mutate() }}>
        <Field label={t('s_name')} required><Input value={f.name} maxLength={120} placeholder={t('s_name_ph')} onChange={e => set('name', e.target.value)} autoFocus /></Field>
        <Field label={t('s_description')}><Textarea rows={2} maxLength={1000} value={f.description} onChange={e => set('description', e.target.value)} /></Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('s_duration')} error={wrong('duration_min')} required><Input type="number" min={5} max={1440} step={5} value={f.duration_min} onChange={e => set('duration_min', e.target.value)} dir="ltr" /></Field>
          <Field label={t('s_price', { currency })} error={wrong('price')}><Input type="number" min={0} step="0.01" value={f.price} onChange={e => set('price', e.target.value)} dir="ltr" /></Field>
          <Field label={t('s_buffer_before')} error={wrong('buffer_before_min')}><Input type="number" min={0} max={240} step={5} value={f.buffer_before_min} onChange={e => set('buffer_before_min', e.target.value)} dir="ltr" /></Field>
          <Field label={t('s_buffer_after')} error={wrong('buffer_after_min')}><Input type="number" min={0} max={240} step={5} value={f.buffer_after_min} onChange={e => set('buffer_after_min', e.target.value)} dir="ltr" /></Field>
        </div>
        {deposits && (
          <Field label={t('s_deposit', { currency })} hint={t('s_deposit_hint')} error={wrong('deposit_override')}>
            <Input type="number" min={0} step="0.01" value={f.deposit_override} onChange={e => set('deposit_override', e.target.value)} dir="ltr" />
          </Field>
        )}
        <Field label={t('s_color')}><ColorPicker value={f.color} onChange={c => set('color', c)} label={t('s_color')} /></Field>
        {staff.length > 0 && (
          <Field label={t('s_staff')} hint={t('s_staff_hint')} error={nobody ? t('nobody_left') : undefined}>
            <div className="grid gap-2 sm:grid-cols-2">
              {people.map(s => (
                <Checkbox key={s.id} checked={f.staff_ids.includes(s.id)} label={s.is_active ? s.name : t('inactive_name', { name: s.name })}
                  onChange={e => set('staff_ids', e.target.checked ? [...f.staff_ids, s.id] : f.staff_ids.filter(x => x !== s.id))} />
              ))}
            </div>
          </Field>
        )}
        <div className="flex flex-col gap-3 rounded-xl bg-surface-2 p-3">
          <Switch checked={f.is_public} onChange={v => set('is_public', v)} label={t('s_public')} size="sm" />
          <Switch checked={f.is_active} onChange={v => set('is_active', v)} label={t('s_active')} size="sm" />
        </div>
      </form>
    </Modal>
  )
}

function Services({ o }: { o: SchedulingOverview }) {
  const { t, locale } = useT(messages)
  const { t: tcal } = useT(cal)
  const { t: tc } = useT(common)
  const errText = useApiErrorText()
  const qc = useQueryClient()
  const canEdit = usePermissions().can('appointments', 'edit')
  const currency = o.settings?.currency || 'USD'
  const q = useQuery<{ services: Service[] }>('appt-services', () => axios.get('/api/appointments/services').then(r => r.data))
  const staffQ = useQuery<{ staff: Staff[] }>('appt-staff', () => axios.get('/api/appointments/staff').then(r => r.data))
  const staff = staffQ.data?.staff || []
  const [editing, setEditing] = useState<{ id: string | null; form: Form } | null>(null)
  const [toDelete, setToDelete] = useState<Service | null>(null)
  const del = useMutation((id: string) => axios.delete(`/api/appointments/services/${id}`).then(r => r.data), {
    onSuccess: (d: { archived?: boolean }) => { qc.invalidateQueries('appt-services'); qc.invalidateQueries('appointments-overview'); setToDelete(null); toast.success(d?.archived ? t('service_archived') : t('service_deleted')) },
    onError: (e: unknown) => void toast.error(errText(e, t('save_failed'))),
  })
  const services = q.data?.services || []

  return (
    <div className="flex flex-col gap-6">
      <PageHeader eyebrow={tcal('title')} title={t('services_title')} description={t('services_desc')}
        actions={canEdit && <Button icon={PlusIcon} onClick={() => setEditing({ id: null, form: EMPTY })}>{t('new_service')}</Button>}>
        <AppointmentsTabs />
      </PageHeader>
      {q.isError && !q.data ? <Card><LoadError onRetry={() => q.refetch()} /></Card> : q.isLoading ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{[0, 1, 2].map(i => <Card key={i}><Skeleton lines={4} /></Card>)}</div>
      ) : services.length === 0 ? (
        <EmptyState variant="card" icon={Squares2X2Icon} title={t('services_empty')} description={t('services_empty_desc')}
          action={canEdit ? <Button icon={PlusIcon} onClick={() => setEditing({ id: null, form: EMPTY })}>{t('new_service')}</Button> : undefined} />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {services.map(s => {
            const who = s.staff_ids.length ? staff.filter(x => s.staff_ids.includes(x.id)).map(x => (x.is_active ? x.name : t('inactive_name', { name: x.name }))).join(', ') : t('all_staff_label')
            const nobody = s.is_active && s.staff_ids.length > 0 && !!staffQ.data && !staff.some(x => x.is_active && s.staff_ids.includes(x.id))
            return (
              <Card key={s.id} padding="none" className={cn('flex flex-col overflow-hidden', !s.is_active && 'opacity-70')}>
                <div className="h-1.5" style={{ background: s.color }} />
                <div className="flex flex-1 flex-col gap-3 p-5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="truncate text-base font-semibold text-ink" dir="auto">{s.name}</h3>
                      {s.description && <p className="mt-0.5 line-clamp-2 text-sm text-muted">{s.description}</p>}
                    </div>
                    <p className="shrink-0 text-lg font-bold text-ink">{s.price > 0 ? money(s.price, currency, locale) : tc('free')}</p>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <Badge size="sm" tone="brand" icon={ClockIcon}>{tc('min', { n: s.duration_min })}</Badge>
                    {(s.buffer_before_min > 0 || s.buffer_after_min > 0) && <Badge size="sm" tone="neutral">{tc('min', { n: `+${s.buffer_before_min + s.buffer_after_min}` })}</Badge>}
                    {s.deposit_override !== null && s.deposit_override > 0 && <Badge size="sm" tone="warning">{tcal('deposit')} {money(s.deposit_override, currency, locale)}</Badge>}
                    {!s.is_public && <Badge size="sm" tone="neutral">{t('hidden')}</Badge>}
                    {!s.is_active && <Badge size="sm" tone="neutral">{t('inactive')}</Badge>}
                  </div>
                  <p className="mt-auto flex items-center gap-1.5 text-xs text-muted"><UserGroupIcon className="h-4 w-4 shrink-0" aria-hidden="true" /><span className="truncate">{who}</span></p>
                  {nobody && <p className="rounded-xl bg-warning-bg px-3 py-2 text-xs text-ink">{t('nobody_left')}</p>}
                </div>
                {canEdit && (
                  <div className="flex justify-end gap-1 border-t border-line-soft px-3 py-2">
                    <Tooltip content={tc('edit')}><Button size="icon-sm" variant="ghost" icon={PencilSquareIcon} aria-label={`${tc('edit')} ${s.name}`} onClick={() => setEditing({ id: s.id, form: toForm(s) })} /></Tooltip>
                    <Tooltip content={tc('delete')}><Button size="icon-sm" variant="ghost" icon={TrashIcon} className="hover:text-danger" aria-label={`${tc('delete')} ${s.name}`} onClick={() => setToDelete(s)} /></Tooltip>
                  </div>
                )}
              </Card>
            )
          })}
        </div>
      )}
      {canEdit && <ServiceModal open={!!editing} onClose={() => setEditing(null)} initial={editing?.form || EMPTY} id={editing?.id || null} staff={staff} currency={currency} deposits={!!o.access.deposits} />}
      <ConfirmDialog destructive open={!!toDelete} onClose={() => setToDelete(null)} onConfirm={() => { if (toDelete) del.mutate(toDelete.id) }}
        title={t('delete_service')} description={t('delete_service_desc')} confirmLabel={tc('delete')} cancelLabel={tc('cancel')} loading={del.isLoading} />
    </div>
  )
}

export default function ServicesPage() {
  const { t } = useT(messages)
  return (
    <DashboardLayout title={t('services_title')}>
      <SchedulingGate feature="appointments">{o => <Services o={o} />}</SchedulingGate>
    </DashboardLayout>
  )
}
