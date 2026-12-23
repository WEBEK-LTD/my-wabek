// Warranty / maintenance rows + the create/edit/delete wiring shared by the
// dashboard page and the contact panel.
import { useState } from 'react'
import { useMutation, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import Link from 'next/link'
import { BellAlertIcon, CheckCircleIcon, ExclamationTriangleIcon, PaperAirplaneIcon, EllipsisVerticalIcon, PencilSquareIcon, ShieldCheckIcon, TrashIcon, WrenchScrewdriverIcon } from '@heroicons/react/24/outline'
import { Badge, Button, ConfirmDialog, Dropdown, cn } from '@/components/ui'
import { apiError } from '@/components/analytics/format'
import { useT } from '@/lib/i18n-local'
import { sendErrorText } from '@/lib/send-error-text'
import messages from '@/locales/dashboard/crm-support/warranties'
import {
  ContactLine, MaintenanceBadge, MaintenanceFormModal, WarrantyBadge, WarrantyFormModal, contactOf, dateOnly, maintenanceBody,
  useCoverageText, warrantyBody, type ContactRef, type MaintenancePlan, type Warranty,
} from './shared'

/** "Reminder sent" / "30 days before" / why it did not reach the customer. */
function ReminderStatus({ sent, days, error, retryAt }: { sent: boolean; days: number; error?: string | null; retryAt?: string | null }) {
  const { t, lang, fmtNumber } = useT(messages)
  const failed = !!error && !sent
  const Icon = failed ? ExclamationTriangleIcon : BellAlertIcon
  return (
    <span className={cn('inline-flex max-w-xs items-start gap-1 text-[11px]', failed ? 'text-danger' : 'text-muted')}>
      <Icon className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      {failed ? <span>{t(retryAt ? 'reminder_retrying' : 'reminder_failed')} <span className="text-muted">{sendErrorText(error, lang)}</span></span>
        : sent ? t('reminder_sent') : days ? t('reminder_days', { n: fmtNumber(days) }) : t('reminder_off')}
    </span>
  )
}

export function WarrantyRow({ w, today, canEdit, showContact, onEdit, onDelete, onRemind }: {
  w: Warranty; today: string; canEdit: boolean; showContact: boolean; onEdit: () => void; onDelete: () => void; onRemind: () => void
}) {
  const { t, fmtDate } = useT(messages)
  const coverage = useCoverageText()
  const c = contactOf(w)
  return (
    <li className="flex flex-wrap items-start gap-x-3 gap-y-2 px-5 py-3.5 transition hover:bg-surface-2/60 sm:flex-nowrap sm:px-6">
      <span className={cn('mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl',
        w.state === 'expired' ? 'bg-danger-bg text-danger' : w.state === 'expiring' ? 'bg-warning-bg text-warning' : w.state === 'void' ? 'bg-surface-3 text-muted' : 'bg-success-bg text-success')}>
        <ShieldCheckIcon className="h-5 w-5" aria-hidden="true" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <p className="truncate font-medium text-ink" dir="auto">{w.product_name}</p>
          <WarrantyBadge state={w.state} />
          {w.source !== 'dashboard' && <Badge size="sm" tone="info">{t(`src_${w.source}` as 'src_qr')}</Badge>}
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
          {showContact && c && (
            <Link href={`/dashboard/contacts/${c.id}`} className="hover:text-link"><ContactLine c={c} /></Link>
          )}
          {w.serial_number && <span>{t('serial_short')} <bdi dir="ltr" className="font-mono">{w.serial_number}</bdi></span>}
          <span className="tabular">{t('from_to', { from: fmtDate(dateOnly(w.starts_on)), to: fmtDate(dateOnly(w.expires_on)) })}</span>
        </div>
      </div>
      <div className="order-last flex w-full flex-wrap items-center gap-x-3 gap-y-1 ps-[52px] sm:order-none sm:w-auto sm:shrink-0 sm:flex-col sm:items-end sm:ps-0 sm:text-end">
        <span className={cn('text-xs font-medium tabular', w.state === 'expired' ? 'text-danger' : w.state === 'expiring' ? 'text-warning' : 'text-body')}>{coverage(w, today)}</span>
        <ReminderStatus sent={!!w.reminder_sent_at} days={w.remind_days_before} error={w.reminder_error} retryAt={w.reminder_retry_at} />
      </div>
      {canEdit && (
        <Dropdown label={t('edit')} align="end" width="w-44" triggerClassName="h-8 w-8 justify-center hover:bg-surface-3"
          trigger={<EllipsisVerticalIcon className="h-5 w-5 text-muted" aria-hidden="true" />}
          items={[
            { label: t('edit'), icon: PencilSquareIcon, onClick: onEdit },
            ...(w.state === 'active' || w.state === 'expiring' ? [{ label: t(w.reminder_sent_at || w.reminder_error ? 'reminder_again' : 'reminder_send'), icon: PaperAirplaneIcon, onClick: onRemind }] : []),
            { label: t('delete'), icon: TrashIcon, onClick: onDelete, danger: true, divider: true },
          ]} />
      )}
    </li>
  )
}

export function MaintenanceRow({ p, canEdit, showContact, onEdit, onDelete, onRemind, onDone, doneLoading }: {
  p: MaintenancePlan; canEdit: boolean; showContact: boolean; onEdit: () => void; onDelete: () => void; onRemind: () => void; onDone: () => void; doneLoading: boolean
}) {
  const { t, fmtDate, fmtNumber } = useT(messages)
  const c = contactOf(p)
  return (
    <li className="flex flex-wrap items-start gap-3 px-5 py-3.5 transition hover:bg-surface-2/60 sm:flex-nowrap sm:px-6">
      <span className={cn('mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl',
        p.state === 'overdue' ? 'bg-danger-bg text-danger' : p.state === 'due_soon' ? 'bg-warning-bg text-warning' : 'bg-chip text-brand-ink')}>
        <WrenchScrewdriverIcon className="h-5 w-5" aria-hidden="true" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <p className="truncate font-medium text-ink" dir="auto">{p.title}</p>
          <MaintenanceBadge state={p.state} />
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
          {showContact && c && <Link href={`/dashboard/contacts/${c.id}`} className="hover:text-link"><ContactLine c={c} /></Link>}
          <span>{p.interval_months === 1 ? t('every_month') : t('every_n_months', { n: fmtNumber(p.interval_months) })}</span>
          {p.last_done_on && <span>{t('last_done', { date: fmtDate(dateOnly(p.last_done_on)) })}</span>}
          {p.ends_on && <span>{t('contract_until', { date: fmtDate(dateOnly(p.ends_on)) })}</span>}
        </div>
      </div>
      <div className="flex w-full items-center gap-2 ps-[52px] sm:ms-auto sm:w-auto sm:shrink-0 sm:ps-0">
        <span className="me-auto flex flex-col gap-1 sm:me-0 sm:items-end sm:text-end">
          <span className={cn('text-xs font-medium tabular', p.state === 'overdue' ? 'text-danger' : p.state === 'due_soon' ? 'text-warning' : 'text-body')}>
            {t('next_due', { date: fmtDate(dateOnly(p.next_due_on)) })}
          </span>
          {p.is_active && p.state !== 'ended' && <ReminderStatus sent={p.reminder_sent_for === p.next_due_on} days={p.remind_days_before} error={p.reminder_error} retryAt={p.reminder_retry_at} />}
        </span>
        {canEdit && p.is_active && p.state !== 'ended' && (
          <Button size="xs" variant="secondary" icon={CheckCircleIcon} loading={doneLoading} onClick={onDone}>{t('mark_done')}</Button>
        )}
        {canEdit && (
          <Dropdown label={t('edit')} align="end" width="w-44" triggerClassName="h-8 w-8 justify-center hover:bg-surface-3"
            trigger={<EllipsisVerticalIcon className="h-5 w-5 text-muted" aria-hidden="true" />}
            items={[
              { label: t('edit'), icon: PencilSquareIcon, onClick: onEdit },
              ...(p.is_active && p.state !== 'ended' ? [{ label: t(p.reminder_sent_for === p.next_due_on || p.reminder_error ? 'reminder_again' : 'reminder_send'), icon: PaperAirplaneIcon, onClick: onRemind }] : []),
              { label: t('delete'), icon: TrashIcon, onClick: onDelete, danger: true, divider: true },
            ]} />
        )}
      </div>
    </li>
  )
}

/** Sends a reminder now and says what became of it. */
function useRemind(path: string, refresh: () => void) {
  const { t, lang } = useT(messages)
  const m = useMutation((id: string) => axios.post(`${path}/${id}`).then(r => r.data as { ok: boolean; error?: string }), {
    onSuccess: r => { refresh(); if (r.ok) toast.success(t('reminder_sent')); else toast.error(sendErrorText(r.error, lang), { duration: 8000 }) },
    onError: (e: unknown) => void toast.error(apiError(e, t('save_failed'))),
  })
  return (id: string) => { if (!m.isLoading) m.mutate(id) }
}

/** Modals + mutations for warranties (create / edit / delete). */
export function useWarrantyEditor(opts: { today: string; fixedContact?: ContactRef | null; invalidate: string[] }) {
  const { t } = useT(messages)
  const qc = useQueryClient()
  const [editing, setEditing] = useState<Warranty | null | 'new'>(null)
  const [deleting, setDeleting] = useState<Warranty | null>(null)
  const refresh = () => opts.invalidate.forEach(k => qc.invalidateQueries(k))
  const remind = useRemind('/api/crm/warranties', refresh)
  const save = useMutation((body: { id?: string; data: Record<string, unknown> }) =>
    body.id ? axios.patch(`/api/crm/warranties/${body.id}`, body.data) : axios.post('/api/crm/warranties', body.data), {
    onSuccess: (_r, vars) => { refresh(); setEditing(null); toast.success(vars.id ? t('saved') : t('created')) },
    onError: (e: unknown) => void toast.error(apiError(e, t('save_failed'))),
  })
  const del = useMutation((id: string) => axios.delete(`/api/crm/warranties/${id}`), {
    onSuccess: () => { refresh(); setDeleting(null); toast.success(t('deleted')) },
    onError: (e: unknown) => void toast.error(apiError(e, t('delete_failed'))),
  })
  const current = editing === 'new' ? null : editing
  const ui = (
    <>
      <WarrantyFormModal open={editing !== null} initial={current} editing={!!current} fixedContact={opts.fixedContact} today={opts.today}
        saving={save.isLoading} onClose={() => setEditing(null)}
        onSave={v => save.mutate({ id: current?.id, data: warrantyBody(v) })} />
      <ConfirmDialog destructive open={!!deleting} onClose={() => setDeleting(null)} onConfirm={() => { if (deleting) del.mutate(deleting.id) }}
        title={t('delete_w_title')} description={t('delete_desc')} confirmLabel={t('delete')} loading={del.isLoading} />
    </>
  )
  return { openNew: () => setEditing('new'), openEdit: (w: Warranty) => setEditing(w), openDelete: (w: Warranty) => setDeleting(w), remind: (w: Warranty) => remind(w.id), ui }
}

/** Modals + mutations for maintenance plans (create / edit / delete / mark done). */
export function useMaintenanceEditor(opts: { today: string; fixedContact?: ContactRef | null; warranties?: Warranty[]; invalidate: string[] }) {
  const { t, fmtDate } = useT(messages)
  const qc = useQueryClient()
  const [editing, setEditing] = useState<MaintenancePlan | null | 'new'>(null)
  const [deleting, setDeleting] = useState<MaintenancePlan | null>(null)
  const [doneId, setDoneId] = useState<string | null>(null)
  const refresh = () => opts.invalidate.forEach(k => qc.invalidateQueries(k))
  const remind = useRemind('/api/crm/warranties/maintenance', refresh)
  const save = useMutation((body: { id?: string; data: Record<string, unknown> }) =>
    body.id ? axios.patch(`/api/crm/warranties/maintenance/${body.id}`, body.data) : axios.post('/api/crm/warranties/maintenance', body.data), {
    onSuccess: (_r, vars) => { refresh(); setEditing(null); toast.success(vars.id ? t('saved') : t('created')) },
    onError: (e: unknown) => void toast.error(apiError(e, t('save_failed'))),
  })
  const done = useMutation((id: string) => axios.patch(`/api/crm/warranties/maintenance/${id}`, { done: true }).then(r => r.data as { plan: MaintenancePlan }), {
    onMutate: id => setDoneId(id),
    onSuccess: d => { refresh(); toast.success(t('marked_done', { date: fmtDate(dateOnly(d.plan.next_due_on)) })) },
    onError: (e: unknown) => void toast.error(apiError(e, t('save_failed'))),
    onSettled: () => setDoneId(null),
  })
  const del = useMutation((id: string) => axios.delete(`/api/crm/warranties/maintenance/${id}`), {
    onSuccess: () => { refresh(); setDeleting(null); toast.success(t('deleted')) },
    onError: (e: unknown) => void toast.error(apiError(e, t('delete_failed'))),
  })
  const current = editing === 'new' ? null : editing
  const ui = (
    <>
      <MaintenanceFormModal open={editing !== null} initial={current} fixedContact={opts.fixedContact} warranties={opts.warranties} today={opts.today}
        saving={save.isLoading} onClose={() => setEditing(null)}
        onSave={v => save.mutate({ id: current?.id, data: maintenanceBody(v) })} />
      <ConfirmDialog destructive open={!!deleting} onClose={() => setDeleting(null)} onConfirm={() => { if (deleting) del.mutate(deleting.id) }}
        title={t('delete_m_title')} description={t('delete_desc')} confirmLabel={t('delete')} loading={del.isLoading} />
    </>
  )
  return {
    openNew: () => setEditing('new'), openEdit: (p: MaintenancePlan) => setEditing(p), openDelete: (p: MaintenancePlan) => setDeleting(p),
    remind: (p: MaintenancePlan) => remind(p.id),
    markDone: (p: MaintenancePlan) => done.mutate(p.id), doneId, ui,
  }
}
