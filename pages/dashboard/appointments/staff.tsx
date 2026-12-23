import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/router'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  CalendarIcon, PencilSquareIcon, PlusIcon, TrashIcon, UserGroupIcon, XMarkIcon, ExclamationTriangleIcon, CheckCircleIcon, SunIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import { Avatar, Badge, Button, Card, CardHeader, ConfirmDialog, EmptyState, Field, Input, Modal, PageHeader, Select, Skeleton, Switch, Tooltip, cn } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/appointments/manage'
import cal from '@/locales/dashboard/appointments/calendar'
import common from '@/locales/dashboard/appointments/common'
import { addDays, hoursProblems, nextRange } from '@/lib/appointments/core'
import { apiFields, SchedulingGate, useApiErrorText, type SchedulingOverview } from '@/components/appointments/SchedulingGate'
import { AppointmentsTabs } from '@/components/appointments/AppointmentsTabs'
import { ColorPicker } from '@/components/appointments/ColorPicker'
import { dateKeyIn, makeFormatters, wallToUtc } from '@/components/appointments/time'
import type { Staff, Week, TimeRange } from '@/components/appointments/types'

const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const
const DEFAULT_WEEK: Week = { mon: [{ start: '09:00', end: '17:00' }], tue: [{ start: '09:00', end: '17:00' }], wed: [{ start: '09:00', end: '17:00' }], thu: [{ start: '09:00', end: '17:00' }], fri: [{ start: '09:00', end: '17:00' }] }

interface TimeOff { id: string; staff_id: string | null; starts_at: string; ends_at: string; reason: string | null; source: 'manual' | 'google' }

function HoursEditor({ value, onChange }: { value: Week; onChange: (w: Week) => void }) {
  const { t } = useT(messages)
  const problems = hoursProblems(value)
  const setDay = (d: (typeof DAYS)[number], list: TimeRange[]) => onChange({ ...value, [d]: list.length ? list : undefined })
  return (
    <div className="flex flex-col divide-y divide-line-soft rounded-2xl border border-line-soft">
      {DAYS.map(d => {
        const list = value[d] || []
        const more = list.length < 6 ? nextRange(list) : null
        return (
          <div key={d} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-start">
            <div className="flex w-full items-center justify-between gap-3 sm:w-44 sm:pt-1.5">
              <Switch size="sm" checked={list.length > 0} onChange={on => setDay(d, on ? [{ start: '09:00', end: '17:00' }] : [])} label={t(`day_${d}` as 'day_mon')} />
            </div>
            <div className="flex flex-1 flex-col gap-2">
              {list.length === 0 ? <p className="text-sm text-muted sm:pt-2">{t('closed')}</p> : list.map((r, i) => {
                const problem = problems.find(p => p.day === d && p.index === i)?.problem
                return (
                <div key={i} className="flex flex-wrap items-center gap-2">
                  <Input type="time" size="sm" dir="ltr" value={r.start} aria-label={`${t(`day_${d}` as 'day_mon')} ${i + 1}`} onChange={e => setDay(d, list.map((x, j) => j === i ? { ...x, start: e.target.value } : x))} className="w-[120px]" />
                  <span className="text-muted" aria-hidden="true">–</span>
                  <Input type="time" size="sm" dir="ltr" value={r.end} aria-label={`${t(`day_${d}` as 'day_mon')} ${i + 1}`} onChange={e => setDay(d, list.map((x, j) => j === i ? { ...x, end: e.target.value } : x))} className="w-[120px]" />
                  <Button size="icon-sm" variant="ghost" icon={XMarkIcon} aria-label={t('remove_range')} onClick={() => setDay(d, list.filter((_, j) => j !== i))} />
                  {!problem && r.end <= r.start && <span className="text-xs text-muted">{t('hours_overnight')}</span>}
                  {problem && <p role="alert" className="w-full text-xs font-medium text-danger">{t(`hours_${problem}`)}</p>}
                </div>
                )
              })}
              {list.length > 0 && more && (
                <button type="button" className="self-start text-xs font-medium text-link hover:text-link-hover"
                  onClick={() => setDay(d, [...list, more])}>+ {t('add_range')}</button>
              )}
            </div>
          </div>
        )
      })}
      <div className="p-3">
        <Button size="xs" variant="secondary" onClick={() => onChange({ ...value, tue: value.mon, wed: value.mon, thu: value.mon, fri: value.mon })} disabled={!value.mon?.length}>{t('copy_to_all')}</Button>
      </div>
    </div>
  )
}

interface Member { id: string; name: string; owner: boolean; active: boolean }
interface Form { name: string; email: string; phone: string; color: string; is_active: boolean; working_hours: Week; member_user_id: string }
const EMPTY: Form = { name: '', email: '', phone: '', color: '#12B5BE', is_active: true, working_hours: DEFAULT_WEEK, member_user_id: '' }

function StaffModal({ open, onClose, id, initial, members }: { open: boolean; onClose: () => void; id: string | null; initial: Form; members: Member[] }) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const errText = useApiErrorText()
  const qc = useQueryClient()
  const [f, setF] = useState(initial)
  const [bad, setBad] = useState<string[]>([])
  useEffect(() => { if (open) { setF(initial); setBad([]) } }, [open, initial])
  const wrong = (k: string) => (bad.includes(k) ? t('check_field') : undefined)
  const hoursOk = hoursProblems(f.working_hours).length === 0
  const save = useMutation(() => {
    const body = { ...f, name: f.name.trim(), email: f.email.trim(), phone: f.phone.trim(), member_user_id: f.member_user_id || null }
    return id ? axios.put(`/api/appointments/staff/${id}`, body) : axios.post('/api/appointments/staff', body)
  }, {
    onSuccess: () => { qc.invalidateQueries('appt-staff'); qc.invalidateQueries('appointments-overview'); toast.success(t('staff_saved')); onClose() },
    onError: (e: unknown) => { setBad(apiFields(e)); toast.error(errText(e, t('save_failed'))) },
  })
  return (
    <Modal open={open} onClose={onClose} title={id ? t('edit_staff') : t('new_staff')} icon={UserGroupIcon} size="lg"
      footer={<div className="flex w-full justify-end gap-2"><Button variant="secondary" onClick={onClose}>{tc('cancel')}</Button><Button onClick={() => save.mutate()} loading={save.isLoading} disabled={!f.name.trim() || !hoursOk}>{tc('save')}</Button></div>}>
      <div className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label={t('st_name')} required className="sm:col-span-3"><Input value={f.name} maxLength={120} onChange={e => setF(x => ({ ...x, name: e.target.value }))} autoFocus /></Field>
          <Field label={t('st_email')} error={wrong('email')} className="sm:col-span-2"><Input type="email" dir="ltr" value={f.email} onChange={e => setF(x => ({ ...x, email: e.target.value }))} /></Field>
          <Field label={t('st_phone')}><Input inputMode="tel" dir="ltr" value={f.phone} onChange={e => setF(x => ({ ...x, phone: e.target.value }))} /></Field>
        </div>
        <Field label={t('st_member')} hint={t('st_member_hint')} error={wrong('member_user_id')}>
          <Select value={f.member_user_id} onChange={e => setF(x => ({ ...x, member_user_id: e.target.value }))}
            options={[{ value: '', label: t('st_member_none') }, ...members.filter(m => m.active || m.id === initial.member_user_id).map(m => ({ value: m.id, label: m.owner ? `${m.name} ${t('st_owner')}` : m.name }))]} />
        </Field>
        <Field label={t('st_color')}><ColorPicker value={f.color} onChange={c => setF(x => ({ ...x, color: c }))} label={t('st_color')} /></Field>
        <Switch checked={f.is_active} onChange={v => setF(x => ({ ...x, is_active: v }))} label={t('st_active')} size="sm" />
        <div>
          <p className="mb-2 text-sm font-medium text-ink">{t('hours')}</p>
          <HoursEditor value={f.working_hours} onChange={w => setF(x => ({ ...x, working_hours: w }))} />
        </div>
      </div>
    </Modal>
  )
}

function TimeOffModal({ open, onClose, staff, tz }: { open: boolean; onClose: () => void; staff: Staff[]; tz: string }) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const errText = useApiErrorText()
  const qc = useQueryClient()
  const today = dateKeyIn(Date.now(), tz)
  const [f, setF] = useState({ staff_id: '', from: `${today}T09:00`, until: `${today}T17:00`, reason: '' })
  // eslint-disable-next-line react-hooks/exhaustive-deps -- a new form only when the dialog opens
  useEffect(() => { if (open) setF({ staff_id: '', from: `${today}T09:00`, until: `${today}T17:00`, reason: '' }) }, [open])
  const toIso = (v: string) => { const [d, hm] = v.split('T'); const [h, m] = (hm || '0:0').split(':').map(Number); return new Date(wallToUtc(d, h * 60 + m, tz)).toISOString() }
  const valid = f.from && f.until && f.until > f.from
  const save = useMutation(() => axios.post('/api/appointments/time-off', { staff_id: f.staff_id || null, starts_at: toIso(f.from), ends_at: toIso(f.until), reason: f.reason }), {
    onSuccess: () => { qc.invalidateQueries('appt-time-off'); toast.success(t('to_saved')); onClose() },
    onError: (e: unknown) => void toast.error(errText(e, t('save_failed'))),
  })
  return (
    <Modal open={open} onClose={onClose} title={t('add_time_off')} icon={SunIcon}
      footer={<div className="flex w-full justify-end gap-2"><Button variant="secondary" onClick={onClose}>{tc('cancel')}</Button><Button onClick={() => save.mutate()} loading={save.isLoading} disabled={!valid}>{tc('save')}</Button></div>}>
      <div className="flex flex-col gap-4">
        <Field label={t('to_staff')}><Select value={f.staff_id} onChange={e => setF(x => ({ ...x, staff_id: e.target.value }))} options={[{ value: '', label: t('to_everyone') }, ...staff.map(s => ({ value: s.id, label: s.name }))]} /></Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('to_from')}><Input type="datetime-local" dir="ltr" value={f.from} onChange={e => setF(x => ({ ...x, from: e.target.value }))} /></Field>
          <Field label={t('to_until')}><Input type="datetime-local" dir="ltr" value={f.until} onChange={e => setF(x => ({ ...x, until: e.target.value }))} /></Field>
        </div>
        <Field label={t('to_reason')}><Input value={f.reason} maxLength={200} onChange={e => setF(x => ({ ...x, reason: e.target.value }))} /></Field>
      </div>
    </Modal>
  )
}

function StaffPage({ o }: { o: SchedulingOverview }) {
  const { t, locale, fmtRelative } = useT(messages)
  const { t: tcal } = useT(cal)
  const { t: tc } = useT(common)
  const errText = useApiErrorText()
  const router = useRouter()
  const qc = useQueryClient()
  const canEdit = usePermissions().can('appointments', 'edit')
  const tz = o.settings?.timezone || 'UTC'
  const fmt = useMemo(() => makeFormatters(locale, tz), [locale, tz])
  const q = useQuery<{ staff: Staff[]; limit: number; members?: Member[] }>('appt-staff', () => axios.get('/api/appointments/staff').then(r => r.data))
  const off = useQuery<{ time_off: TimeOff[] }>('appt-time-off', () => axios.get('/api/appointments/time-off', { params: { from: new Date().toISOString() } }).then(r => r.data))
  const [editing, setEditing] = useState<{ id: string | null; form: Form } | null>(null)
  const [toDelete, setToDelete] = useState<Staff | null>(null)
  const [addingOff, setAddingOff] = useState(false)
  const [allGoogle, setAllGoogle] = useState(false)
  // Services that nobody else offers: the server asks what becomes of them.
  const [alone, setAlone] = useState<{ staff: Staff; services: { id: string; name: string }[] } | null>(null)
  const [heir, setHeir] = useState('')

  useEffect(() => {
    const g = router.query.google
    if (typeof g !== 'string') return
    if (g === 'connected') toast.success(t('google_ok'))
    else if (g === 'denied') toast.error(t('google_denied'))
    else toast.error(t('google_failed'))
    router.replace('/dashboard/appointments/staff', undefined, { shallow: true })
  }, [router, t])

  const del = useMutation(({ id, ...params }: { id: string; replace_by?: string; switch_off?: 1 }) => axios.delete(`/api/appointments/staff/${id}`, { params }).then(r => r.data), {
    onSuccess: (d: { archived?: boolean }) => { ['appt-staff', 'appt-services', 'appt-time-off', 'appointments-overview'].forEach(k => qc.invalidateQueries(k)); setToDelete(null); setAlone(null); toast.success(d?.archived ? t('staff_archived') : t('staff_deleted')) },
    onError: (e: unknown, { id }) => {
      const d = (e as { response?: { data?: { code?: string; services?: { id: string; name: string }[] } } })?.response?.data
      const who = staff.find(s => s.id === id)
      if (d?.code === 'only_staff' && d.services && who) { setToDelete(null); setHeir(''); setAlone({ staff: who, services: d.services }) }
      else toast.error(errText(e, t('save_failed')))
    },
  })
  const connect = useMutation((id: string) => axios.post('/api/appointments/google/connect', { staff_id: id }).then(r => r.data), {
    onSuccess: (d: { url?: string }) => { if (d?.url) window.location.href = d.url },
    onError: (e: unknown) => void toast.error(errText(e, t('google_failed'))),
  })
  const disconnect = useMutation((id: string) => axios.post(`/api/appointments/staff/${id}`, { action: 'google_disconnect' }), {
    onSuccess: () => { qc.invalidateQueries('appt-staff'); qc.invalidateQueries('appt-time-off'); toast.success(t('google_off')) },
    onError: (e: unknown) => void toast.error(errText(e, t('save_failed'))),
  })
  const delOff = useMutation((id: string) => axios.delete(`/api/appointments/time-off/${id}`), {
    onSuccess: () => { qc.invalidateQueries('appt-time-off'); toast.success(t('to_deleted')) },
    onError: (e: unknown) => void toast.error(errText(e, t('save_failed'))),
  })

  const staff = q.data?.staff || []
  const limit = q.data?.limit ?? o.access.maxStaff
  const activeCount = staff.filter(s => s.is_active).length
  const manualOff = (off.data?.time_off || []).filter(x => x.source === 'manual')
  const googleOff = (off.data?.time_off || []).filter(x => x.source === 'google')
  const googleState = !o.access.google ? 'plan' : !o.google_available ? 'unavailable' : 'ok'

  return (
    <div className="flex flex-col gap-6">
      <PageHeader eyebrow={tcal('title')} title={t('staff_title')} description={t('staff_desc')}
        actions={<>
          {limit >= 0 && <Badge tone="neutral">{t('staff_limit', { n: tc('of_limit', { n: activeCount, max: limit }) })}</Badge>}
          {canEdit && <Button icon={PlusIcon} onClick={() => setEditing({ id: null, form: EMPTY })}>{t('new_staff')}</Button>}
        </>}>
        <AppointmentsTabs />
      </PageHeader>

      {q.isError && !q.data ? <Card><LoadError onRetry={() => q.refetch()} /></Card> : q.isLoading ? (
        <div className="grid gap-4 lg:grid-cols-2">{[0, 1].map(i => <Card key={i}><Skeleton lines={5} /></Card>)}</div>
      ) : staff.length === 0 ? (
        <EmptyState variant="card" icon={UserGroupIcon} title={t('staff_empty')} description={t('staff_empty_desc')}
          action={canEdit ? <Button icon={PlusIcon} onClick={() => setEditing({ id: null, form: EMPTY })}>{t('new_staff')}</Button> : undefined} />
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {staff.map(s => (
            <Card key={s.id} padding="none" className={cn('overflow-hidden', !s.is_active && 'opacity-70')}>
              <div className="flex items-start gap-3 p-5">
                <span className="rounded-full ring-2 ring-offset-2 ring-offset-surface" style={{ ['--tw-ring-color' as string]: s.color }}><Avatar name={s.name} size="md" /></span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="truncate text-base font-semibold text-ink" dir="auto">{s.name}</h3>
                    {!s.is_active && <Badge size="sm" tone="neutral">{t('inactive')}</Badge>}
                  </div>
                  {(s.email || s.phone) && <p className="truncate text-sm text-muted" dir="ltr">{[s.email, s.phone].filter(Boolean).join(' · ')}</p>}
                </div>
                {canEdit && (
                  <div className="flex shrink-0 gap-1">
                    <Tooltip content={tc('edit')}><Button size="icon-sm" variant="ghost" icon={PencilSquareIcon} aria-label={`${tc('edit')} ${s.name}`}
                      onClick={() => setEditing({ id: s.id, form: { name: s.name, email: s.email || '', phone: s.phone || '', color: s.color, is_active: s.is_active, working_hours: s.working_hours || {}, member_user_id: q.data?.members?.find(m => m.id === s.member_user_id)?.id || '' } })} /></Tooltip>
                    <Tooltip content={tc('delete')}><Button size="icon-sm" variant="ghost" icon={TrashIcon} className="hover:text-danger" aria-label={`${tc('delete')} ${s.name}`} onClick={() => setToDelete(s)} /></Tooltip>
                  </div>
                )}
              </div>
              <div className="grid grid-cols-7 gap-1 px-5 pb-4" aria-label={t('hours')}>
                {DAYS.map((d, n) => {
                  const list = s.working_hours?.[d] || []
                  return (
                    <div key={d} className={cn('flex flex-col items-center gap-0.5 rounded-lg px-0.5 py-1.5 text-center', list.length ? 'bg-chip/60' : 'bg-surface-2')}>
                      <span className="text-[10px] font-semibold uppercase text-muted">{fmt.dayShort(addDays('2026-01-05', n))}</span>
                      {list.length ? list.slice(0, 2).map((r, i) => <span key={i} className="tabular text-[10px] leading-tight text-ink" dir="ltr">{r.start}<br />{r.end}</span>).concat(list.length > 2 ? [<span key="more" className="text-[10px] text-muted">{t('more_ranges', { n: list.length - 2 })}</span>] : []) : <span className="text-[10px] text-muted">—</span>}
                    </div>
                  )
                })}
              </div>
              <div className="flex flex-wrap items-center gap-3 border-t border-line-soft bg-surface-2/60 px-5 py-3">
                <CalendarIcon className="h-5 w-5 shrink-0 text-muted" aria-hidden="true" />
                <div className="min-w-0 flex-1 text-xs">
                  <p className="font-semibold text-ink">{t('google')}</p>
                  {s.google_connected ? (
                    <p className={cn('truncate', s.google_sync_error ? 'text-danger' : 'text-muted')}>
                      {s.google_sync_error ? t('google_error', { error: s.google_sync_error }) : `${t('google_connected_as', { email: s.google_email || '' })} · ${s.google_synced_at ? t('google_synced', { when: fmtRelative(s.google_synced_at) }) : t('google_never')}`}
                    </p>
                  ) : <p className="text-muted">{googleState === 'plan' ? t('google_plan') : googleState === 'unavailable' ? t('google_unavailable') : t('google_desc')}</p>}
                  {!!s.google_pending_deletes?.length && <p className="text-warning">{t('google_deletes', { n: s.google_pending_deletes.length })}</p>}
                </div>
                {canEdit && (s.google_connected
                  ? <Button size="xs" variant="secondary" loading={disconnect.isLoading} onClick={() => disconnect.mutate(s.id)}>{t('google_disconnect')}</Button>
                  : googleState === 'ok' && <Button size="xs" variant="secondary" loading={connect.isLoading} onClick={() => connect.mutate(s.id)}>{t('google_connect')}</Button>)}
                {s.google_connected && !s.google_sync_error && <CheckCircleIcon className="h-5 w-5 text-success" aria-hidden="true" />}
                {s.google_sync_error && <ExclamationTriangleIcon className="h-5 w-5 text-danger" aria-hidden="true" />}
              </div>
            </Card>
          ))}
        </div>
      )}

      <Card padding="none">
        <CardHeader className="px-5 pt-5 sm:px-6" title={t('time_off')} subtitle={t('time_off_desc')} icon={SunIcon}
          action={canEdit && staff.length > 0 && <Button size="sm" variant="secondary" icon={PlusIcon} onClick={() => setAddingOff(true)}>{t('add_time_off')}</Button>} />
        {off.isError && !off.data ? <LoadError size="sm" onRetry={() => off.refetch()} /> : off.isLoading ? <div className="p-5"><Skeleton lines={3} /></div> : (
          manualOff.length === 0 && googleOff.length === 0 ? <p className="px-6 pb-6 pt-2 text-sm text-muted">{t('to_empty')}</p> : (
            <ul className="mt-3 divide-y divide-line-soft border-t border-line-soft">
              {[...manualOff, ...(allGoogle ? googleOff : googleOff.slice(0, 20))].map(x => (
                <li key={x.id} className="flex flex-wrap items-center gap-3 px-5 py-3 sm:px-6">
                  <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: staff.find(s => s.id === x.staff_id)?.color || 'rgb(var(--muted))' }} />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-ink">{x.staff_id ? staff.find(s => s.id === x.staff_id)?.name || '—' : t('to_everyone')}</p>
                    <p className="tabular text-xs text-muted">{fmt.full(x.starts_at)} → {fmt.full(x.ends_at)}{x.reason ? ` · ${x.reason}` : ''}</p>
                  </div>
                  {x.source === 'google' ? <Badge size="sm" tone="info">{t('to_google')}</Badge>
                    : canEdit && <Button size="icon-sm" variant="ghost" icon={TrashIcon} className="hover:text-danger" aria-label={tc('delete')} onClick={() => delOff.mutate(x.id)} />}
                </li>
              ))}
              {!allGoogle && googleOff.length > 20 && <li className="px-5 py-3 sm:px-6"><Button size="sm" variant="ghost" onClick={() => setAllGoogle(true)}>{t('show_all', { n: manualOff.length + googleOff.length })}</Button></li>}
            </ul>
          )
        )}
      </Card>

      {canEdit && <StaffModal open={!!editing} onClose={() => setEditing(null)} id={editing?.id || null} initial={editing?.form || EMPTY} members={q.data?.members || []} />}
      {canEdit && <TimeOffModal open={addingOff} onClose={() => setAddingOff(false)} staff={staff.filter(s => s.is_active)} tz={tz} />}
      <ConfirmDialog destructive open={!!toDelete} onClose={() => setToDelete(null)} onConfirm={() => { if (toDelete) del.mutate({ id: toDelete.id }) }}
        title={t('delete_staff')} description={t('delete_staff_desc')} confirmLabel={tc('delete')} cancelLabel={tc('cancel')} loading={del.isLoading} />
      <Modal open={!!alone} onClose={() => setAlone(null)} title={t('only_staff_title')} icon={ExclamationTriangleIcon} size="sm"
        description={alone ? t('only_staff_desc', { name: alone.staff.name, services: alone.services.map(s => s.name).join(', ') }) : undefined}
        footer={<div className="flex w-full justify-end gap-2">
          <Button variant="secondary" onClick={() => setAlone(null)}>{tc('cancel')}</Button>
          <Button variant="danger" loading={del.isLoading} onClick={() => alone && del.mutate(heir ? { id: alone.staff.id, replace_by: heir } : { id: alone.staff.id, switch_off: 1 })}>{tc('delete')}</Button>
        </div>}>
        <Field label={t('only_staff_who')}>
          <Select value={heir} onChange={e => setHeir(e.target.value)} options={[{ value: '', label: t('only_staff_off') }, ...staff.filter(s => s.is_active && s.id !== alone?.staff.id).map(s => ({ value: s.id, label: s.name }))]} />
        </Field>
      </Modal>
    </div>
  )
}

export default function AppointmentStaffPage() {
  const { t } = useT(messages)
  return (
    <DashboardLayout title={t('staff_title')}>
      <SchedulingGate feature="appointments">{o => <StaffPage o={o} />}</SchedulingGate>
    </DashboardLayout>
  )
}
