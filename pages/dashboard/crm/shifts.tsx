import React, { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { ClockIcon, LockClosedIcon, PencilIcon, UserGroupIcon, CheckCircleIcon, MoonIcon } from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { Avatar, Badge, Button, Card, EmptyState, Field, Input, Modal, PageHeader, Select, Skeleton, Switch, cn } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { Notice } from '@/components/settings/Shared'
import { useT } from '@/lib/i18n-local'
import dict from '@/locales/dashboard/crm-automation/shifts'
import { parseBusinessHours, type BusinessHours } from '@/lib/crm-automation/logic'
import {
  autoErrorText, autoRetry, defaultHours, HoursEditor, PlanLocked, SectionHead, useAutoCanEdit, useAutomationMeta, useAutoT, WeekStrip,
} from '@/components/crm-automation/shared'

interface Member {
  id: string; name: string; email: string; avatar_url: string | null; role: string
  shift: { timezone: string; days: unknown; is_active: boolean } | null; on_shift: boolean | null
  status: 'available' | 'away'; note: string | null; away_until: string | null; open_load: number
}

function MyStatus({ me, onSaved }: { me: Member | undefined; onSaved: () => void }) {
  const { t, fmtRelative, fmtDateTime } = useT(dict)
  const { t: tc } = useAutoT()
  const [status, setStatus] = useState<'available' | 'away'>('available')
  const [note, setNote] = useState('')
  const [until, setUntil] = useState('none')
  const [busy, setBusy] = useState(false)
  // The page asks again every minute: what is being typed stays, only another saved status fills the form.
  useEffect(() => { if (me) { setStatus(me.status); setNote(me.note || ''); setUntil(me.status === 'away' && me.away_until ? 'saved' : 'none') } }, [me?.id, me?.status, me?.note, me?.away_until]) // eslint-disable-line react-hooks/exhaustive-deps
  const untilIso = () => {
    const d = new Date()
    if (until === '1h') return new Date(d.getTime() + 3600_000).toISOString()
    if (until === '4h') return new Date(d.getTime() + 4 * 3600_000).toISOString()
    if (until === 'tomorrow') { d.setDate(d.getDate() + 1); d.setHours(9, 0, 0, 0); return d.toISOString() }
    return null
  }
  const save = async (next: 'available' | 'away') => {
    setBusy(true)
    try { await axios.put('/api/crm/automation/presence', next === 'away' ? { status: next, note, ...(until === 'saved' ? {} : { away_until: untilIso() }) } : { status: next }); setStatus(next); toast.success(t('status_saved')); onSaved() }
    catch (e) { toast.error(autoErrorText(e, tc)) } finally { setBusy(false) }
  }
  return (
    <Card padding="none">
      <SectionHead icon={status === 'away' ? MoonIcon : CheckCircleIcon} title={t('my_status')}
        desc={me?.status === 'away' && me.away_until ? t('back_at', { when: fmtRelative(me.away_until) }) : undefined} />
      <div className="flex flex-col gap-4 px-5 pb-5 pt-4 sm:px-6">
        <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label={t('my_status')}>
          {(['available', 'away'] as const).map(s => (
            <button key={s} type="button" role="radio" aria-checked={status === s} disabled={busy}
              onClick={() => (s === 'available' ? save('available') : setStatus('away'))}
              className={cn('flex items-center justify-center gap-2 rounded-card border px-3 py-2.5 text-sm font-medium transition',
                status === s ? (s === 'available' ? 'border-success bg-success-bg text-success' : 'border-warning bg-warning-bg text-warning') : 'border-line bg-surface text-body hover:border-line-strong')}>
              <span className={cn('h-2 w-2 rounded-full', s === 'available' ? 'bg-success' : 'bg-warning')} aria-hidden="true" />
              {t(s === 'available' ? 'set_available' : 'set_away')}
            </button>
          ))}
        </div>
        {status === 'away' && (
          <div className="grid gap-3 sm:grid-cols-[1fr_200px_auto] sm:items-end">
            <Field label={t('away_note')}><Input size="sm" dir="auto" maxLength={120} placeholder={t('away_note_ph')} value={note} onChange={e => setNote(e.target.value)} /></Field>
            <Field label={t('away_until')}>
              <Select size="sm" value={until} onChange={e => setUntil(e.target.value)} options={[
                ...(me?.status === 'away' && me.away_until ? [{ value: 'saved', label: fmtDateTime(me.away_until) }] : []),
                { value: 'none', label: t('away_until_none') }, { value: '1h', label: t('in_1h') }, { value: '4h', label: t('in_4h') }, { value: 'tomorrow', label: t('tomorrow') },
              ]} />
            </Field>
            <Button size="sm" loading={busy} onClick={() => save('away')}>{tc('save')}</Button>
          </div>
        )}
      </div>
    </Card>
  )
}

function ShiftModal({ member, onClose }: { member: Member | null; onClose: () => void }) {
  const { t } = useT(dict)
  const { t: tc } = useAutoT()
  const qc = useQueryClient()
  const [hours, setHours] = useState<BusinessHours>(defaultHours())
  const [active, setActive] = useState(true)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!member) return
    setHours(member.shift ? parseBusinessHours({ timezone: member.shift.timezone, days: member.shift.days }) || defaultHours() : defaultHours())
    setActive(member.shift ? member.shift.is_active : true)
  }, [member])
  const save = async (clear = false) => {
    if (!member) return
    setBusy(true)
    try {
      await axios.put('/api/crm/automation/shifts', clear ? { member_id: member.id, clear: true } : { member_id: member.id, timezone: hours.timezone, days: hours.days, is_active: active })
      toast.success(clear ? t('shift_cleared') : t('shift_saved')); qc.invalidateQueries(['crm-automation', 'shifts']); onClose()
    } catch (e) { toast.error(autoErrorText(e, tc)) } finally { setBusy(false) }
  }
  return (
    <Modal open={!!member} onClose={onClose} size="lg" icon={ClockIcon} title={member ? t('shift_title', { name: member.name }) : ''} description={member ? t('shift_desc', { name: member.name }) : ''}
      footer={<>
        {member?.shift && <Button variant="ghost" className="me-auto" disabled={busy} onClick={() => save(true)}>{t('clear_shift')}</Button>}
        <Button variant="secondary" onClick={onClose}>{tc('cancel')}</Button><Button loading={busy} onClick={() => save()}>{tc('save')}</Button>
      </>}>
      <div className="flex flex-col gap-4">
        <Switch checked={active} onChange={setActive} label={t('shift_active')} />
        <HoursEditor idPrefix="shift" value={hours} disabled={!active} onChange={setHours} />
      </div>
    </Modal>
  )
}

export default function ShiftsPage() {
  const { t, fmtNumber } = useT(dict)
  const { t: tc } = useAutoT()
  const meta = useAutomationMeta()
  const canEdit = useAutoCanEdit(meta.data)
  const qc = useQueryClient()
  const q = useQuery<{ members: Member[] }>(['crm-automation', 'shifts'], () => axios.get('/api/crm/automation/shifts').then(r => r.data), { retry: autoRetry, refetchInterval: 60_000 })
  const [editing, setEditing] = useState<Member | null>(null)
  const plan = meta.data?.plan
  const shiftsOn = !!plan?.allow_shifts
  const presenceOn = !!plan && (plan.allow_lead_assignment || plan.allow_routing_rules || plan.allow_team_chat || plan.allow_shifts)
  const members = q.data?.members || []
  const me = members.find(m => m.id === meta.data?.me)
  const setFor = async (m: Member, status: 'available' | 'away') => {
    try { await axios.put('/api/crm/automation/presence', { member_id: m.id, status }); qc.invalidateQueries(['crm-automation', 'shifts']) } catch (e) { toast.error(autoErrorText(e, tc)) }
  }

  return (
    <DashboardLayout>
      <div className="space-y-6">
        <PageHeader eyebrow={tc('eyebrow')} title={t('title')} description={t('desc')} />
        {!canEdit && <Notice tone="info" icon={LockClosedIcon}>{tc('view_only')}</Notice>}
        {meta.isLoading || q.isLoading ? <div className="space-y-4" aria-busy="true" aria-label={tc('loading')}><Skeleton className="h-28" /><Skeleton className="h-64" /></div>
          : meta.isError || q.isError ? <Card><LoadError title={t('load_failed')} description={autoErrorText(meta.error || q.error, tc)} onRetry={() => { meta.refetch(); q.refetch() }} /></Card>
          : !presenceOn ? <PlanLocked plan="starter" />
          : (
            <>
              <MyStatus me={me} onSaved={() => qc.invalidateQueries(['crm-automation', 'shifts'])} />
              {!shiftsOn && <Notice tone="info" icon={LockClosedIcon} action={<Button size="sm" variant="secondary" href="/dashboard/billing">{tc('upgrade')}</Button>}>{t('shifts_locked')}</Notice>}
              <Card padding="none">
                <SectionHead icon={UserGroupIcon} title={t('team')} />
                {members.length <= 1 && <p className="px-5 pt-3 text-sm text-muted sm:px-6">{t('no_people')}</p>}
                {!members.length ? <EmptyState size="sm" icon={UserGroupIcon} title={t('no_people')} /> : (
                  <ul className="mt-4 divide-y divide-line-soft border-t border-line-soft">
                    {members.map(m => (
                      <li key={m.id} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 px-5 py-4 sm:px-6 lg:grid-cols-[40px_minmax(0,1.3fr)_160px_minmax(0,1.6fr)_90px_170px]">
                        <Avatar name={m.name} src={m.avatar_url} size="md" status={m.status === 'away' ? 'away' : 'online'} />
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-ink" dir="auto">{m.id === meta.data?.me ? `${m.name} · ${tc('you')}` : m.name}</p>
                          <p className="truncate text-xs text-muted">{tc(`role_${m.role}` as 'role_owner')}{m.note ? ` · ${m.note}` : ''}</p>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 justify-self-end lg:justify-self-start">
                          <Badge size="sm" dot tone={m.status === 'away' ? 'warning' : 'success'}>{tc(`status_${m.status}` as 'status_away')}</Badge>
                          {shiftsOn && m.on_shift !== null && <Badge size="sm" tone={m.on_shift ? 'info' : 'neutral'}>{m.on_shift ? tc('on_shift') : tc('off_shift')}</Badge>}
                        </div>
                        <div className="col-span-3 lg:col-span-1">
                          {shiftsOn ? <WeekStrip hours={m.shift && m.shift.is_active ? parseBusinessHours({ timezone: m.shift.timezone, days: m.shift.days }) : null} /> : <span className="text-xs text-muted">—</span>}
                          {m.shift && <p className="mt-1 text-[11px] text-muted" dir="ltr">{m.shift.timezone.replace(/_/g, ' ')}</p>}
                        </div>
                        <span className="col-span-2 text-xs text-muted tabular lg:col-span-1">{t('open_n', { n: fmtNumber(m.open_load) })}</span>
                        <div className="flex items-center justify-end gap-1">
                          {canEdit && m.id !== meta.data?.me && (
                            <Button size="xs" variant="ghost" onClick={() => setFor(m, m.status === 'away' ? 'available' : 'away')}>{t(m.status === 'away' ? 'mark_available' : 'mark_away')}</Button>
                          )}
                          {canEdit && shiftsOn && <Button size="icon" variant="ghost" icon={PencilIcon} aria-label={t('edit_shift')} onClick={() => setEditing(m)} />}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            </>
          )}
      </div>
      <ShiftModal member={editing} onClose={() => setEditing(null)} />
    </DashboardLayout>
  )
}
